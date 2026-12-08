alter table public.reminders
  add column published_at timestamptz,
  add column skip_reason text check (skip_reason in ('obsolete', 'missed', 'superseded'));
create index reminders_pending_idx on public.reminders (organization_id, subscription_id, scheduled_at desc)
  where cancelled_at is null and published_at is null;
create index reminders_pending_due_idx on public.reminders (scheduled_at)
  where cancelled_at is null and published_at is null;

create table public.reminder_overrides (
  organization_id uuid not null,
  subscription_id uuid not null,
  period_id uuid not null,
  rule_id uuid not null,
  scheduled_at timestamptz not null check (isfinite(scheduled_at)),
  updated_at timestamptz not null default now(),
  primary key (organization_id, period_id, rule_id),
  foreign key (organization_id, subscription_id, period_id)
    references public.subscription_periods (organization_id, subscription_id, id),
  foreign key (organization_id, rule_id) references public.reminder_rules (organization_id, id)
);
create trigger touch_updated_at before update on public.reminder_overrides
for each row execute function private.touch_updated_at();

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  kind text not null default 'reminder' check (kind in ('reminder', 'payment', 'refund', 'renewal')),
  reminder_id uuid unique,
  payment_id uuid unique,
  renewal_id uuid unique,
  subscription_id uuid not null,
  expiration_date date not null,
  days_before integer check (days_before >= 0),
  scheduled_at timestamptz,
  created_at timestamptz not null,
  unique (organization_id, id),
  check (
    (kind = 'reminder' and reminder_id is not null and days_before is not null and scheduled_at is not null and payment_id is null and renewal_id is null)
    or (kind in ('payment', 'refund') and payment_id is not null and reminder_id is null and renewal_id is null)
    or (kind = 'renewal' and renewal_id is not null and reminder_id is null and payment_id is null)
  ),
  foreign key (payment_id) references public.payments (id),
  foreign key (renewal_id) references public.renewals (id),
  foreign key (organization_id, reminder_id) references public.reminders (organization_id, id),
  foreign key (organization_id, subscription_id) references public.subscriptions (organization_id, id)
);
create index notifications_inbox_idx on public.notifications (organization_id, created_at desc);

create table public.notification_receipts (
  organization_id uuid not null,
  notification_id uuid not null,
  user_id uuid not null default auth.uid(),
  read_at timestamptz,
  archived_at timestamptz,
  primary key (organization_id, notification_id, user_id),
  foreign key (organization_id, notification_id) references public.notifications (organization_id, id),
  foreign key (organization_id, user_id) references public.memberships (organization_id, user_id)
    on delete cascade
);
create index notification_receipts_user_idx on public.notification_receipts (user_id, organization_id);

create table public.job_runs (
  id uuid primary key default gen_random_uuid(),
  started_at timestamptz not null default clock_timestamp(),
  finished_at timestamptz,
  status text not null default 'running' check (status in ('running', 'succeeded', 'failed')),
  reconciled integer not null default 0,
  published integer not null default 0,
  skipped integer not null default 0,
  error_code text check (error_code ~ '^[A-Z0-9]{5}$')
);

create table private.reminder_sync_queue (
  organization_id uuid not null,
  subscription_id uuid not null,
  queued_at timestamptz not null default clock_timestamp(),
  pending boolean not null default true,
  primary key (organization_id, subscription_id),
  foreign key (organization_id, subscription_id) references public.subscriptions (organization_id, id)
);
create index reminder_sync_pending_idx on private.reminder_sync_queue (queued_at)
  where pending;

alter table private.reminder_sync_queue enable row level security;
alter table public.reminder_overrides enable row level security;
alter table public.notifications enable row level security;
alter table public.notification_receipts enable row level security;
alter table public.job_runs enable row level security;
revoke all on public.reminder_overrides, public.notifications, public.notification_receipts, public.job_runs from public, anon, authenticated;

grant select on public.reminder_overrides, public.notifications, public.notification_receipts to authenticated;
grant insert (organization_id, subscription_id, period_id, rule_id, scheduled_at),
  update (scheduled_at), delete on public.reminder_overrides to authenticated;
grant insert (organization_id, notification_id, read_at, archived_at),
  update (read_at, archived_at) on public.notification_receipts to authenticated;

create policy member_read on public.notifications for select to authenticated
using (private.member_role(organization_id) is not null);
create policy member_read on public.reminder_overrides for select to authenticated
using (private.member_role(organization_id) is not null);
create policy admin_manage on public.reminder_overrides for all to authenticated
using (private.member_role(organization_id) = 'super_admin')
with check (private.member_role(organization_id) = 'super_admin');
create policy own_receipts on public.notification_receipts for all to authenticated
using (user_id = (select auth.uid()) and private.member_role(organization_id) is not null)
with check (user_id = (select auth.uid()) and private.member_role(organization_id) is not null);

create function private.enqueue_reminders() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  org uuid;
  sub_id uuid;
begin
  if tg_op = 'DELETE' then
    org := old.organization_id;
    sub_id := old.subscription_id;
  else
    org := new.organization_id;
    if tg_table_name = 'subscriptions' then
      sub_id := new.id;
    elsif tg_table_name not in ('reminder_rules', 'settings') then
      sub_id := new.subscription_id;
    end if;
  end if;
  insert into private.reminder_sync_queue (organization_id, subscription_id)
  select s.organization_id, s.id from public.subscriptions s
  where s.organization_id = org and (sub_id is null or s.id = sub_id)
  order by s.id
  on conflict (organization_id, subscription_id)
    do update set pending = true, queued_at = excluded.queued_at;
  return null;
end;
$$;
revoke all on function private.enqueue_reminders() from public, anon, authenticated;

create trigger queue_reminders after insert or update of administrative_status, archived_at on public.subscriptions
  for each row execute function private.enqueue_reminders();
create trigger queue_reminders after insert or update of activation_date, expiration_date on public.subscription_periods
  for each row execute function private.enqueue_reminders();
create trigger queue_reminders after insert or update of days_before, local_time, enabled on public.reminder_rules
  for each row execute function private.enqueue_reminders();
create trigger queue_reminders after update of time_zone on public.settings
  for each row execute function private.enqueue_reminders();
create trigger queue_reminders after insert or update of scheduled_at or delete on public.reminder_overrides
  for each row execute function private.enqueue_reminders();

insert into private.reminder_sync_queue (organization_id, subscription_id)
select organization_id, id from public.subscriptions;

create function private.reconcile_reminders(org uuid, sub_id uuid, tick timestamptz)
returns void language sql security invoker set search_path = '' as $$
  with schedules as (
    select s.organization_id, s.id as subscription_id, p.id as period_id, rule.id as rule_id, p.expiration_date,
      coalesce(override.scheduled_at,
        ((p.expiration_date - rule.days_before) + rule.local_time) at time zone cfg.time_zone) as scheduled_at,
      p.activation_date::timestamp at time zone cfg.time_zone as starts_at,
      override.scheduled_at is not null as overridden
    from public.subscriptions s
    join public.current_subscription_periods p on (p.organization_id, p.subscription_id) = (s.organization_id, s.id)
    join public.settings cfg on cfg.organization_id = s.organization_id
    join public.reminder_rules rule on rule.organization_id = s.organization_id and rule.enabled
    left join public.reminder_overrides override
      on (override.organization_id, override.period_id, override.rule_id) = (s.organization_id, p.id, rule.id)
    where s.organization_id = org and s.id = sub_id and s.administrative_status = 'open' and s.archived_at is null
  ), desired as materialized (
    select * from schedules where (overridden or scheduled_at >= starts_at)
      and scheduled_at >= tick - interval '24 hours'
  ), obsolete as (
    update public.reminders r set cancelled_at = tick, skip_reason = 'obsolete'
    where r.organization_id = org and r.subscription_id = sub_id and r.cancelled_at is null and r.published_at is null
      and not exists (select 1 from desired d where
        (d.period_id, d.rule_id, d.expiration_date, d.scheduled_at) =
        (r.period_id, r.rule_id, r.expiration_date, r.scheduled_at))
  )
  insert into public.reminders (organization_id, subscription_id, period_id, rule_id, expiration_date, scheduled_at)
  select organization_id, subscription_id, period_id, rule_id, expiration_date, scheduled_at from desired
  on conflict (organization_id, period_id, rule_id, expiration_date, scheduled_at)
  do update set cancelled_at = null, skip_reason = null
  where reminders.published_at is null and reminders.cancelled_at is not null
    and (reminders.skip_reason is null or reminders.skip_reason = 'obsolete')
$$;
revoke all on function private.reconcile_reminders(uuid, uuid, timestamptz) from public, anon, authenticated;

create function private.run_reminder_job_at(tick timestamptz)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  run_id uuid;
  target record;
  queued_count integer := 0;
  sent_count integer := 0;
  skipped_count integer := 0;
  affected integer;
  failure text;
begin
  if not pg_try_advisory_xact_lock(hashtextextended('ivanovich:reminders', 0)) then return null; end if;
  insert into public.job_runs default values returning id into run_id;
  begin
    for target in
      select s.organization_id, s.id
      from private.reminder_sync_queue q
      join public.subscriptions s on (s.organization_id, s.id) = (q.organization_id, q.subscription_id)
      where q.pending order by q.queued_at, q.subscription_id
      limit 100 for update of s skip locked
    loop
      update private.reminder_sync_queue set pending = false
      where organization_id = target.organization_id and subscription_id = target.id;
      perform private.reconcile_reminders(target.organization_id, target.id, tick);
      queued_count := queued_count + 1;
    end loop;

    with missed as (
      select id from public.reminders
      where cancelled_at is null and published_at is null and scheduled_at < tick - interval '24 hours'
      order by scheduled_at, id limit 500 for update skip locked
    )
    update public.reminders r set cancelled_at = tick, skip_reason = 'missed' from missed where r.id = missed.id;
    get diagnostics skipped_count = row_count;

    for target in
      select s.organization_id, s.id
      from public.subscriptions s
      join lateral (
        select max(r.scheduled_at) as due from public.reminders r
        where r.organization_id = s.organization_id and r.subscription_id = s.id
          and r.cancelled_at is null and r.published_at is null
          and r.scheduled_at between tick - interval '24 hours' and tick
      ) due on due.due is not null
      where s.administrative_status = 'open' and s.archived_at is null
        and not exists (select 1 from private.reminder_sync_queue q
          where q.organization_id = s.organization_id and q.subscription_id = s.id and q.pending)
      order by due.due, s.id limit 100 for update of s skip locked
    loop
      -- Recheck the queue and period after taking the subscription lock.
      with newest as (
        select r.id, r.organization_id, r.subscription_id, r.expiration_date, rule.days_before, r.scheduled_at
        from public.reminders r
        join public.current_subscription_periods p
          on (p.organization_id, p.subscription_id, p.id) = (r.organization_id, r.subscription_id, r.period_id)
        join public.reminder_rules rule on (rule.organization_id, rule.id) = (r.organization_id, r.rule_id)
        where r.organization_id = target.organization_id and r.subscription_id = target.id
          and r.expiration_date = p.expiration_date and rule.enabled and r.cancelled_at is null and r.published_at is null
          and r.scheduled_at between tick - interval '24 hours' and tick
          and not exists (select 1 from private.reminder_sync_queue q
            where q.organization_id = r.organization_id and q.subscription_id = r.subscription_id and q.pending)
        order by r.scheduled_at desc, r.id limit 1
      ), published as (
        insert into public.notifications (organization_id, reminder_id, subscription_id, expiration_date, days_before, scheduled_at, created_at)
        select organization_id, id, subscription_id, expiration_date, days_before, scheduled_at, tick from newest
        on conflict (reminder_id) do nothing
        returning reminder_id, scheduled_at
      )
      update public.reminders r set published_at = tick from published where r.id = published.reminder_id;
      get diagnostics affected = row_count;
      sent_count := sent_count + affected;

      if affected > 0 then
        update public.reminders r set cancelled_at = tick, skip_reason = 'superseded'
        where r.organization_id = target.organization_id and r.subscription_id = target.id
          and r.cancelled_at is null and r.published_at is null and r.scheduled_at <= tick;
        get diagnostics affected = row_count;
        skipped_count := skipped_count + affected;
      end if;
    end loop;

    update public.job_runs set status = 'succeeded', finished_at = clock_timestamp(),
      reconciled = queued_count, published = sent_count, skipped = skipped_count where id = run_id;
  exception when others then
    get stacked diagnostics failure = returned_sqlstate;
    update public.job_runs set status = 'failed', finished_at = clock_timestamp(), error_code = failure where id = run_id;
  end;
  return run_id;
end;
$$;
revoke all on function private.run_reminder_job_at(timestamptz) from public, anon, authenticated;

create function private.run_reminder_job() returns uuid language sql security invoker set search_path = '' as $$
  select private.run_reminder_job_at(statement_timestamp())
$$;
revoke all on function private.run_reminder_job() from public, anon, authenticated;

create function public.update_notification_receipts(target_org uuid, target_notification uuid, archive boolean default false)
returns void language sql security invoker set search_path = '' as $$
  insert into public.notification_receipts (organization_id, notification_id, read_at, archived_at)
  select n.organization_id, n.id, statement_timestamp(),
    case when archive then statement_timestamp() end
  from public.notifications n
  where n.organization_id = target_org and (target_notification is null or n.id = target_notification)
    and (not archive or target_notification is not null)
  on conflict (organization_id, notification_id, user_id) do update set
    read_at = coalesce(notification_receipts.read_at, excluded.read_at),
    archived_at = coalesce(notification_receipts.archived_at, excluded.archived_at)
  where notification_receipts.read_at is null
    or (excluded.archived_at is not null and notification_receipts.archived_at is null)
$$;
revoke all on function public.update_notification_receipts(uuid, uuid, boolean) from public, anon;
grant execute on function public.update_notification_receipts(uuid, uuid, boolean) to authenticated;

create function private.notify_business_event() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  expires date;
begin
  select expiration_date into strict expires from public.subscription_periods
  where organization_id = new.organization_id and subscription_id = new.subscription_id and id = new.period_id;
  if tg_table_name = 'payments' then
    if new.status not in ('paid', 'partially_paid', 'refunded') then return null; end if;
    insert into public.notifications (organization_id, kind, payment_id, subscription_id, expiration_date, created_at)
    values (new.organization_id, case when new.status = 'refunded' then 'refund' else 'payment' end,
      new.id, new.subscription_id, expires, statement_timestamp())
    on conflict (payment_id) do nothing;
  else
    insert into public.notifications (organization_id, kind, renewal_id, subscription_id, expiration_date, created_at)
    values (new.organization_id, 'renewal', new.id, new.subscription_id, expires, statement_timestamp())
    on conflict (renewal_id) do nothing;
  end if;
  return null;
end;
$$;
revoke all on function private.notify_business_event() from public, anon, authenticated;
create trigger notify_business_event after insert or update of status on public.payments
  for each row execute function private.notify_business_event();
create trigger notify_business_event after insert on public.renewals
  for each row execute function private.notify_business_event();
