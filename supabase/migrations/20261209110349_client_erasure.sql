-- Historical accounting can retain an anonymous client key. A client with no
-- subscription has no foreign keys to retain and is physically deleted.
alter table public.clients alter column phone drop not null;
alter table public.clients add column erased_at timestamptz;
alter table public.clients add constraint clients_personal_data_state check (
  (erased_at is null and phone is not null) or
  (erased_at is not null and deleted_at is not null and archived_at is not null
    and full_name = 'Client anonymisé' and country = 'CM'
    and phone is null and whatsapp is null and email is null and notes is null)
);

create table private.client_erasures (
  organization_id uuid not null references public.organizations(id),
  client_fingerprint text not null,
  signup_month date not null,
  physically_deleted boolean not null,
  primary key (organization_id, client_fingerprint)
);
alter table private.client_erasures enable row level security;
revoke all on private.client_erasures from public, anon, authenticated;

create function private.prevent_client_reidentification() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.erased_at is null and exists (
    select 1 from private.client_erasures e where e.organization_id = new.organization_id and e.client_fingerprint = md5(new.id::text)
  ) then
    raise exception 'Une ancienne sauvegarde contient une fiche définitivement effacée' using errcode = '22023';
  end if;
  return new;
end
$$;
revoke all on function private.prevent_client_reidentification() from public, anon, authenticated;
create trigger prevent_client_reidentification before insert or update on public.clients
for each row execute function private.prevent_client_reidentification();

-- Update the visible client policy so anonymous accounting references resolve for all members.
alter policy member_read on public.clients
using (private.member_role(organization_id) is not null and
  (deleted_at is null or erased_at is not null or private.member_role(organization_id) = 'super_admin'));

create function private.client_has_open_period(org uuid, customer uuid)
returns boolean language sql volatile set search_path = '' as $$
  select exists (
    select 1 from public.subscriptions s
    join public.subscription_periods p on (p.organization_id, p.subscription_id) = (s.organization_id, s.id)
    where s.organization_id = org and s.client_id = customer and s.administrative_status <> 'cancelled'
      and p.expires_at > statement_timestamp()
  )
$$;

create function private.stop_client_reminders(org uuid, customer uuid)
returns void language plpgsql set search_path = '' as $$
begin
  update public.reminders r set cancelled_at = statement_timestamp(), skip_reason = 'obsolete'
  from public.subscriptions s
  where (s.organization_id,s.id) = (r.organization_id,r.subscription_id)
    and s.organization_id = org and s.client_id = customer and r.cancelled_at is null
    and (r.published_at is null or r.scheduled_at > statement_timestamp());
  update private.notification_deliveries d set status = 'cancelled', error_code = 'client_removed',
    lease_until = null, claim_token = null, updated_at = statement_timestamp()
  from public.reminders r join public.subscriptions s on (s.organization_id,s.id) = (r.organization_id,r.subscription_id)
  where (d.organization_id,d.reminder_id) = (r.organization_id,r.id)
    and s.organization_id = org and s.client_id = customer and d.status in ('pending','processing');
end
$$;
revoke all on function private.client_has_open_period(uuid,uuid), private.stop_client_reminders(uuid,uuid) from public, anon, authenticated;

create or replace function private.set_client_trash(target_org uuid, customer uuid, move_to_trash boolean, expected_updated_at timestamptz)
returns void language plpgsql security definer set search_path = '' as $$
declare saved public.clients%rowtype;
begin
  if private.member_role(target_org) is distinct from 'super_admin'::public.member_role then
    raise exception 'Accès non autorisé' using errcode = '42501';
  end if;
  select * into saved from public.clients where organization_id = target_org and id = customer and erased_at is null for update;
  if not found or saved.updated_at is distinct from expected_updated_at then
    raise exception 'Fiche introuvable ou modifiée entre-temps' using errcode = '40001';
  end if;
  if move_to_trash is null or move_to_trash = (saved.deleted_at is not null) then
    raise exception 'Action incompatible avec l’état de cette fiche' using errcode = '22023';
  end if;
  perform 1 from public.subscriptions where organization_id = target_org and client_id = customer order by id for update;
  if move_to_trash and private.client_has_open_period(target_org,customer) then
    raise exception 'Un abonnement non expiré est associé à ce client' using errcode = '22023';
  end if;
  update public.clients set deleted_at = case when move_to_trash then statement_timestamp() end where id = saved.id;
  if move_to_trash then
    perform private.stop_client_reminders(target_org,customer);
  else
    insert into private.reminder_sync_queue (organization_id,subscription_id)
      select organization_id,id from public.subscriptions where organization_id = target_org and client_id = customer
    on conflict (organization_id,subscription_id) do update set pending = true, queued_at = excluded.queued_at;
  end if;
end
$$;

create function private.erase_trashed_clients(target_org uuid, targets uuid[], confirmed boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  customer public.clients%rowtype;
  retained boolean;
  removed int := 0;
  anonymized int := 0;
begin
  if private.member_role(target_org) is distinct from 'super_admin'::public.member_role then
    raise exception 'Suppression réservée au super administrateur' using errcode = '42501';
  end if;
  if confirmed is distinct from true or coalesce(cardinality(targets),0) = 0 then
    raise exception 'Confirmation explicite requise' using errcode = '22023';
  end if;
  for customer in
    select * from public.clients where organization_id = target_org and id = any(targets)
      and deleted_at is not null and erased_at is null order by id for update
  loop
    perform 1 from public.subscriptions where organization_id = target_org and client_id = customer.id order by id for update;
    if private.client_has_open_period(target_org,customer.id) then continue; end if;
    select exists(select 1 from public.subscriptions where organization_id = target_org and client_id = customer.id) into retained;
    insert into private.client_erasures(organization_id,client_fingerprint,signup_month,physically_deleted)
      values(target_org,md5(customer.id::text),date_trunc('month',customer.created_at at time zone 'Africa/Douala')::date,not retained);
    if retained then
      update public.subscriptions set administrative_status = 'cancelled', archived_at = coalesce(archived_at,statement_timestamp()), notes = null
        where organization_id = target_org and client_id = customer.id;
      perform private.stop_client_reminders(target_org,customer.id);
      delete from public.contact_logs c using public.subscriptions s
        where (c.organization_id,c.subscription_id) = (s.organization_id,s.id) and s.organization_id = target_org and s.client_id = customer.id;
      update public.payments p set notes = null, transaction_reference = null from public.subscriptions s
        where (p.organization_id,p.subscription_id) = (s.organization_id,s.id) and s.organization_id = target_org and s.client_id = customer.id
          and (p.notes is not null or p.transaction_reference is not null);
      update public.expenses e set description = 'Coût lié à un abonnement'
        from public.subscription_periods p join public.subscriptions s on (s.organization_id,s.id) = (p.organization_id,p.subscription_id)
        where (e.organization_id,e.period_id) = (p.organization_id,p.id) and s.organization_id = target_org and s.client_id = customer.id;
      update public.clients set full_name = 'Client anonymisé', country = 'CM', phone = null, whatsapp = null,
        email = null, notes = null, archived_at = coalesce(archived_at,statement_timestamp()), erased_at = statement_timestamp()
      where organization_id = target_org and id = customer.id;
      anonymized := anonymized + 1;
    else
      delete from public.clients where organization_id = target_org and id = customer.id;
      removed := removed + 1;
    end if;
    insert into public.audit_logs(organization_id,actor,entity,reference,action)
      values(target_org,auth.uid(),'clients',customer.reference,case when retained then 'anonymized' else 'permanently_deleted' end);
  end loop;
  return jsonb_build_object('removed',removed,'anonymized',anonymized,
    'skipped',(select count(distinct id) from unnest(targets) ids(id)) - removed - anonymized);
end
$$;

create function public.erase_trashed_clients(target_org uuid, targets uuid[], confirmed boolean)
returns jsonb language sql security invoker set search_path = '' as $$
  select private.erase_trashed_clients(target_org,targets,confirmed)
$$;
revoke all on function private.erase_trashed_clients(uuid,uuid[],boolean), public.erase_trashed_clients(uuid,uuid[],boolean) from public, anon;
grant execute on function private.erase_trashed_clients(uuid,uuid[],boolean), public.erase_trashed_clients(uuid,uuid[],boolean) to authenticated;

create function private.client_signup_months(target_org uuid)
returns table(month text,total bigint) language plpgsql stable security definer set search_path = '' as $$
begin
  if private.member_role(target_org) is null then
    raise exception 'Accès non autorisé' using errcode = '42501';
  end if;
  return query select to_char(m.signup_month,'YYYY-MM'), count(*) from (
    select date_trunc('month',c.created_at at time zone 'Africa/Douala')::date as signup_month
      from public.clients c where c.organization_id = target_org and c.created_at <= statement_timestamp()
    union all select e.signup_month from private.client_erasures e where e.organization_id = target_org and e.physically_deleted
  ) m group by m.signup_month;
end
$$;
create function public.client_signup_months(target_org uuid)
returns table(month text,total bigint) language sql stable security invoker set search_path = '' as $$
  select * from private.client_signup_months(target_org)
$$;
revoke all on function private.client_signup_months(uuid),public.client_signup_months(uuid) from public, anon;
grant execute on function private.client_signup_months(uuid),public.client_signup_months(uuid) to authenticated;

create or replace function private.reconcile_reminders(org uuid, sub_id uuid, tick timestamptz)
returns void language sql security invoker set search_path = '' as $$
  with schedules as (
    select s.organization_id, s.id as subscription_id, p.id as period_id, rule.id as rule_id, p.expiration_date,
      private.reminder_due_at(p.expires_at,p.expiration_date,rule.days_before,rule.local_time,override.scheduled_at) as scheduled_at,
      p.activation_at as starts_at,
      override.scheduled_at is not null as overridden
    from public.subscriptions s
    join public.clients c on (c.organization_id,c.id) = (s.organization_id,s.client_id) and c.deleted_at is null
    join public.current_subscription_periods p on (p.organization_id, p.subscription_id) = (s.organization_id, s.id)
    join public.settings cfg on cfg.organization_id = s.organization_id
    join public.reminder_rules rule on rule.organization_id = s.organization_id and rule.enabled
    left join public.reminder_overrides override
      on (override.organization_id, override.period_id, override.rule_id) = (s.organization_id, p.id, rule.id)
    where s.organization_id = org and s.id = sub_id and s.administrative_status = 'open' and s.archived_at is null
      and (rule.days_before <> 0 or override.scheduled_at is not null
        or p.expiration_date = (p.expires_at at time zone 'Africa/Douala')::date
        or not exists (select 1 from public.reminders previous
          where previous.organization_id = s.organization_id and previous.period_id = p.id and previous.rule_id = rule.id
            and previous.expiration_date = p.expiration_date and previous.published_at is not null))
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

create or replace function private.push_reminder_is_current(reminder public.reminders)
returns boolean language sql stable set search_path = '' as $$
  select exists (
    select 1 from public.current_subscription_periods p
    join public.subscriptions s on (s.organization_id,s.id) = (p.organization_id,p.subscription_id)
    join public.clients c on (c.organization_id,c.id) = (s.organization_id,s.client_id) and c.deleted_at is null
    join public.reminder_rules rule on (rule.organization_id, rule.id) = (reminder.organization_id, reminder.rule_id)
    join public.settings cfg on cfg.organization_id = p.organization_id
    left join public.reminder_overrides o
      on (o.organization_id, o.period_id, o.rule_id) = (p.organization_id, p.id, rule.id)
    where (p.organization_id, p.subscription_id, p.id) =
      (reminder.organization_id, reminder.subscription_id, reminder.period_id)
      and reminder.cancelled_at is null and rule.enabled and p.expiration_date = reminder.expiration_date
      and reminder.scheduled_at = private.reminder_due_at(p.expires_at,p.expiration_date,rule.days_before,rule.local_time,o.scheduled_at)
  )
$$;

-- A closed historical subscription cannot be reopened from its detail page.
create function private.guard_removed_client_subscription() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists(select 1 from public.clients c
      where (c.organization_id,c.id) = (new.organization_id,new.client_id) and c.deleted_at is not null)
    and not (tg_op = 'UPDATE' and new.administrative_status = 'cancelled'
      and new.archived_at is not null and new.notes is null) then
    raise exception 'La fiche client doit être restaurée avant toute modification de l’abonnement' using errcode = '22023';
  end if;
  return new;
end
$$;
revoke all on function private.guard_removed_client_subscription() from public, anon, authenticated;
create trigger guard_removed_client_subscription before insert or update on public.subscriptions
for each row execute function private.guard_removed_client_subscription();
