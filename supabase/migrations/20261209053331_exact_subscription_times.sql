alter table public.subscription_periods add column activation_at timestamptz, add column expires_at timestamptz;

-- Preserve the old inclusive civil expiry at the first instant of the following local day.
update public.subscription_periods p
set activation_at = p.activation_date::timestamp at time zone s.time_zone,
    expires_at = (p.expiration_date + 1)::timestamp at time zone s.time_zone
from public.settings s where s.organization_id = p.organization_id;

create function private.sync_legacy_period_times() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.activation_at is null or (tg_op = 'UPDATE'
      and new.activation_date <> old.activation_date and new.activation_at is not distinct from old.activation_at) then
    new.activation_at := new.activation_date::timestamp at time zone 'Africa/Douala';
  end if;
  if new.expires_at is null or (tg_op = 'UPDATE'
      and new.expiration_date <> old.expiration_date and new.expires_at is not distinct from old.expires_at) then
    new.expires_at := (new.expiration_date + 1)::timestamp at time zone 'Africa/Douala';
  end if;
  return new;
end
$$;
create trigger sync_legacy_period_times before insert or update of activation_date,expiration_date on public.subscription_periods
  for each row execute function private.sync_legacy_period_times();
alter table public.subscription_periods alter column activation_at set not null, alter column expires_at set not null,
  add constraint subscription_exact_order check (isfinite(activation_at) and isfinite(expires_at) and expires_at > activation_at);

create or replace view public.current_subscription_periods with (security_invoker = true) as
select distinct on (p.organization_id, p.subscription_id) p.*
from public.subscription_periods p
order by p.organization_id, p.subscription_id, p.activation_date desc, p.created_at desc, p.id desc;

alter table public.notifications add column deadline_at timestamptz;
create function private.snapshot_notification_deadline() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.reminder_id is not null then
    select p.expires_at into new.deadline_at
    from public.reminders r join public.subscription_periods p on p.id = r.period_id
    where r.id = new.reminder_id and r.organization_id = new.organization_id;
  end if;
  return new;
end
$$;
create trigger snapshot_notification_deadline before insert on public.notifications
  for each row execute function private.snapshot_notification_deadline();

create function private.period_interval(quantity integer, unit public.duration_unit)
returns interval language sql immutable set search_path = '' as $$
  select case unit when 'day' then make_interval(days=>quantity)
    when 'week' then make_interval(weeks=>quantity) when 'month' then make_interval(months=>quantity)
    when 'year' then make_interval(years=>quantity) end
$$;

create function private.save_subscription_at(
  target_org uuid, subscription uuid, customer uuid, service_group uuid, plan uuid,
  quantity integer, unit public.duration_unit, activation_instant timestamptz, expiration_instant timestamptz,
  discount bigint, quoted_price bigint, manual_status text, remarks text, expected_updated_at timestamptz
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  local_start timestamp := activation_instant at time zone 'Africa/Douala';
  exact_end timestamptz;
  local_end date;
  previous public.subscription_periods%rowtype;
  saved uuid;
begin
  if private.member_role(target_org) is null then raise exception 'Accès non autorisé' using errcode='42501'; end if;
  if local_start is null or local_start::date not between date '1900-01-01' and date '9999-12-31'
    or quantity is null or quantity not between 1 and 36500 or unit is null then
    raise exception 'Dates ou durée invalides' using errcode='22023';
  end if;
  exact_end := coalesce(expiration_instant, (local_start + private.period_interval(quantity,unit)) at time zone 'Africa/Douala');
  local_end := (exact_end at time zone 'Africa/Douala')::date;
  if exact_end <= activation_instant or local_end > date '9999-12-31' then
    raise exception 'L’expiration doit suivre l’activation' using errcode='22023';
  end if;
  if subscription is not null then
    select * into previous from public.current_subscription_periods
      where organization_id=target_org and subscription_id=subscription;
    if previous.activation_at is distinct from activation_instant and exists (
      select 1 from public.subscription_periods p where p.organization_id = target_org
        and p.subscription_id = subscription and p.id <> previous.id and p.expires_at > activation_instant
    ) then raise exception 'La période chevauche un renouvellement antérieur' using errcode='22023'; end if;
    if previous.expires_at = exact_end then local_end := previous.expiration_date; end if;
  end if;
  saved := private.write_subscription(target_org,subscription,customer,service_group,plan,quantity,unit,
    local_start::date,local_end,discount,quoted_price,manual_status,remarks,expected_updated_at);
  update public.subscription_periods set activation_at=activation_instant,expires_at=exact_end
  where organization_id=target_org and id=(select id from public.current_subscription_periods
    where organization_id=target_org and subscription_id=saved);
  return saved;
end
$$;

create function public.save_subscription_at(
  target_org uuid, subscription uuid, customer uuid, service_group uuid, plan uuid,
  quantity integer, unit public.duration_unit, activation_instant timestamptz, expiration_instant timestamptz,
  discount bigint, quoted_price bigint, manual_status text, remarks text, expected_updated_at timestamptz
) returns uuid language sql security invoker set search_path = '' as $$
  select private.save_subscription_at(target_org,subscription,customer,service_group,plan,quantity,unit,
    activation_instant,expiration_instant,discount,quoted_price,manual_status,remarks,expected_updated_at)
$$;
revoke all on function private.save_subscription_at(uuid,uuid,uuid,uuid,uuid,integer,public.duration_unit,timestamptz,timestamptz,bigint,bigint,text,text,timestamptz),
  public.save_subscription_at(uuid,uuid,uuid,uuid,uuid,integer,public.duration_unit,timestamptz,timestamptz,bigint,bigint,text,text,timestamptz)
from public,anon;
grant execute on function private.save_subscription_at(uuid,uuid,uuid,uuid,uuid,integer,public.duration_unit,timestamptz,timestamptz,bigint,bigint,text,text,timestamptz),
  public.save_subscription_at(uuid,uuid,uuid,uuid,uuid,integer,public.duration_unit,timestamptz,timestamptz,bigint,bigint,text,text,timestamptz)
to authenticated;

create trigger queue_exact_reminders after update of activation_at, expires_at on public.subscription_periods
  for each row when (old.activation_at is distinct from new.activation_at or old.expires_at is distinct from new.expires_at)
  execute function private.enqueue_reminders();

create function private.reminder_due_at(deadline timestamptz, civil_expiry date, days integer, local_hour time, manual timestamptz)
returns timestamptz language sql stable set search_path = '' as $$
  select coalesce(manual,case when days=0 then deadline else
    ((civil_expiry-days)+local_hour) at time zone 'Africa/Douala' end)
$$;

create or replace function private.renew_subscription(org uuid, request uuid, details jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  result uuid := private.start_financial_request(org, request, 'renewal', details);
  sub_id uuid := (details->>'subscription_id')::uuid;
  previous_key uuid := (details->>'previous_period_id')::uuid;
  plan_key uuid := (details->>'plan_id')::uuid;
  quantity integer := (details->>'duration_quantity')::integer;
  unit_value public.duration_unit := (details->>'duration_unit')::public.duration_unit;
  precise_start timestamptz := (details->>'reactivation_at')::timestamptz;
  precise_end timestamptz := (details->>'expiration_at')::timestamptz;
  starts_exact timestamptz;
  ends_exact timestamptz;
  reactivation date := (details->>'reactivation_date')::date;
  custom_expiry date := (details->>'custom_expiration')::date;
  renewed_when timestamptz := (details->>'renewed_at')::timestamptz;
  quoted bigint := (details->>'quoted_price')::bigint;
  purchase_cost bigint := (details->>'cost_xaf')::bigint;
  saved public.subscriptions%rowtype;
  previous public.subscription_periods%rowtype;
  period_key uuid;
  begins date;
  expires date;
  price bigint;
begin
  if result is not null then return result; end if;
  if quantity is null or quantity not between 1 and 36500 or unit_value is null
    or reactivation is null or reactivation not between date '1900-01-01' and date '9999-12-31'
    or renewed_when is null or not isfinite(renewed_when) or purchase_cost < 0 then
    raise exception 'Dates, durée ou coût de renouvellement invalides' using errcode = '22023';
  end if;

  select * into saved from public.subscriptions where organization_id = org and id = sub_id
    and archived_at is null and administrative_status <> 'cancelled' for update;
  if not found then raise exception 'Abonnement renouvelable introuvable' using errcode = '22023'; end if;
  if not exists(select 1 from public.clients c where c.organization_id = org and c.id = saved.client_id
    and c.archived_at is null and c.deleted_at is null) then
    raise exception 'Client actif introuvable' using errcode = '22023';
  end if;
  select * into previous from public.subscription_periods where organization_id = org and subscription_id = sub_id
    order by activation_date desc, created_at desc, id desc limit 1 for update;
  if not found or previous.id is distinct from previous_key then
    raise exception 'Cet abonnement a déjà été renouvelé ou sa période a changé' using errcode = '40001';
  end if;
  if previous.updated_at is distinct from (details->>'previous_updated_at')::timestamptz then
    raise exception 'La période a été modifiée. Actualisez avant de renouveler' using errcode = '40001';
  end if;
  if precise_start is not null then
    starts_exact := greatest(previous.expires_at, precise_start);
    ends_exact := coalesce(precise_end, ((starts_exact at time zone 'Africa/Douala')
      + private.period_interval(quantity,unit_value)) at time zone 'Africa/Douala');
    begins := (starts_exact at time zone 'Africa/Douala')::date;
    expires := (ends_exact at time zone 'Africa/Douala')::date;
    if not isfinite(starts_exact) or not isfinite(ends_exact) or ends_exact <= starts_exact
      or begins < date '1900-01-01' or expires > date '9999-12-31' then
      raise exception 'La nouvelle expiration doit suivre le début de période' using errcode = '22023';
    end if;
  else
  begins := greatest(previous.expiration_date, reactivation);
  expires := coalesce(custom_expiry, (begins + case unit_value
    when 'day' then make_interval(days => quantity)
    when 'week' then make_interval(weeks => quantity)
    when 'month' then make_interval(months => quantity)
    when 'year' then make_interval(years => quantity)
  end)::date);
  if expires <= begins or expires > date '9999-12-31' then
    raise exception 'La nouvelle expiration doit suivre le début de période' using errcode = '22023';
  end if;

  end if;

  select least(p.price_xaf, coalesce((
    select min(pr.price_xaf) from public.promotions pr where pr.organization_id = org
      and pr.group_id = p.group_id and pr.plan_id = p.id and pr.enabled and now() >= pr.starts_at and now() < pr.ends_at
  ), p.price_xaf)) into price
  from public.service_plans p
  join public.service_groups g on (g.organization_id, g.id) = (p.organization_id, p.group_id)
  join public.services s on (s.organization_id, s.id) = (g.organization_id, g.service_id)
  where p.organization_id = org and p.group_id = saved.group_id and p.id = plan_key
    and p.available and g.available and g.distribution_authorized and g.license_type = 'commercial' and s.available;
  if price is null then raise exception 'Formule commerciale indisponible' using errcode = '22023'; end if;
  if price is distinct from quoted then
    raise exception 'Le tarif a changé. Actualisez puis confirmez le prix' using errcode = '40001';
  end if;

  insert into public.subscription_periods (organization_id, group_id, subscription_id, plan_id,
    duration_quantity, duration_unit, activation_date, expiration_date, normal_price_xaf, activation_at, expires_at)
  values (org, saved.group_id, sub_id, plan_key, quantity, unit_value, begins, expires, price, starts_exact, ends_exact)
  returning id into period_key;
  insert into public.renewals (organization_id, subscription_id, previous_period_id, period_id, renewed_at, recorded_by)
  values (org, sub_id, previous.id, period_key, renewed_when, auth.uid()) returning id into result;

  if details ? 'payment' and details->'payment' <> 'null'::jsonb then
    if jsonb_typeof(details->'payment') <> 'object' or details->'payment'->>'payment_id' is not null
      or (details->'payment'->>'status') not in ('paid', 'partially_paid', 'pending') then
      raise exception 'Paiement de renouvellement invalide' using errcode = '22023';
    end if;
    perform private.write_payment(org, (details->'payment') || jsonb_build_object('subscription_id', sub_id, 'period_id', period_key));
  end if;
  if purchase_cost > 0 then
    perform private.write_expense(org, jsonb_build_object('period_id', period_key, 'description', 'Coût de revient du renouvellement',
      'amount_xaf', purchase_cost, 'occurred_at', renewed_when));
  end if;

  update public.subscriptions set administrative_status = 'open' where id = saved.id;
  update public.reminders set cancelled_at = now()
    where organization_id = org and period_id = previous.id and cancelled_at is null;
  update private.financial_requests set result_id = result where organization_id = org and request_id = request;
  return result;
end;
$$;

create or replace function private.reconcile_reminders(org uuid, sub_id uuid, tick timestamptz)
returns void language sql security invoker set search_path = '' as $$
  with schedules as (
    select s.organization_id, s.id as subscription_id, p.id as period_id, rule.id as rule_id, p.expiration_date,
      private.reminder_due_at(p.expires_at,p.expiration_date,rule.days_before,rule.local_time,override.scheduled_at) as scheduled_at,
      p.activation_at as starts_at,
      override.scheduled_at is not null as overridden
    from public.subscriptions s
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

create or replace function private.claim_push() returns jsonb language plpgsql security definer set search_path = '' as $$
declare result jsonb;
begin
  with inert as (
    select p.id, case when p.attempts >= 4 then 'retry_limit' else 'obsolete' end as reason
    from private.notification_deliveries p
    join private.push_subscriptions d on (d.organization_id, d.id) = (p.organization_id, p.device_id)
    left join public.memberships m on (m.organization_id, m.user_id) = (d.organization_id, d.user_id)
    left join public.reminders r on (r.organization_id, r.id) = (p.organization_id, p.reminder_id)
    left join public.notifications n on n.reminder_id = p.reminder_id
    left join private.push_tests t on t.id = p.test_id
    where p.status in ('pending', 'processing') and (p.lease_until is null or p.lease_until <= now())
      and (p.attempts >= 4 or not d.enabled or d.retired_at is not null or not coalesce(m.active, false)
        or (p.reminder_id is not null and not private.push_reminder_is_current(r))
        or (n.id is not null and not private.push_day_enabled(d, n.days_before))
        or coalesce(r.scheduled_at + interval '24 hours', t.created_at + interval '15 minutes') <= now())
    order by p.next_attempt_at limit 100 for update of p skip locked
  )
  update private.notification_deliveries p set status = case when inert.reason = 'retry_limit' then 'failed' else 'cancelled' end,
    error_code = inert.reason, claim_token = null, lease_until = null, updated_at = now()
  from inert where p.id = inert.id;

  with eligible as (
    select p.id, d.endpoint, d.p256dh, d.auth_key, d.hide_details, s.reference, p.test_id,
      n.days_before, n.expiration_date, period.expires_at as deadline_at,
      case when not d.hide_details then c.full_name end as customer_name,
      case when not d.hide_details then svc.name end as service_name,
      case when not d.hide_details then g.name end as group_name,
      case when not d.hide_details then plan.name end as plan_name,
      coalesce(r.scheduled_at + interval '24 hours', t.created_at + interval '15 minutes') as expires_at
    from private.notification_deliveries p
    join private.push_subscriptions d on (d.organization_id, d.id) = (p.organization_id, p.device_id)
    join public.memberships m on (m.organization_id, m.user_id) = (d.organization_id, d.user_id)
    left join public.reminders r on (r.organization_id, r.id) = (p.organization_id, p.reminder_id)
    left join public.notifications n on n.reminder_id = p.reminder_id
    left join public.subscriptions s on (s.organization_id, s.id) = (r.organization_id, r.subscription_id)
    left join public.subscription_periods period on (period.organization_id,period.id)=(r.organization_id,r.period_id)
    left join public.clients c on (c.organization_id,c.id)=(s.organization_id,s.client_id)
    left join public.service_groups g on (g.organization_id,g.id)=(s.organization_id,s.group_id)
    left join public.services svc on (svc.organization_id,svc.id)=(g.organization_id,g.service_id)
    left join public.service_plans plan on (plan.organization_id,plan.group_id,plan.id)=(period.organization_id,period.group_id,period.plan_id)
    left join private.push_tests t on t.id = p.test_id
    where p.status in ('pending','processing') and p.attempts < 4 and p.next_attempt_at <= now()
      and (p.lease_until is null or p.lease_until <= now()) and m.active and d.enabled and d.retired_at is null
      and (p.test_id is not null or (n.id is not null and private.push_reminder_is_current(r) and s.archived_at is null
        and s.administrative_status = 'open' and private.push_day_enabled(d, n.days_before)
        and not exists(select 1 from private.reminder_sync_queue q
                       where (q.organization_id,q.subscription_id) = (s.organization_id,s.id) and q.pending)))
      and coalesce(r.scheduled_at + interval '24 hours', t.created_at + interval '15 minutes') > now()
    order by p.next_attempt_at, p.id limit 8 for update of p skip locked
  ), leased as (
    update private.notification_deliveries p set status = 'processing', lease_until = now() + interval '2 minutes',
      claim_token = gen_random_uuid(), attempts = p.attempts + 1, updated_at = now()
    from eligible e where p.id = e.id
    returning p.id, p.claim_token, e.endpoint, e.p256dh, e.auth_key, e.hide_details, e.reference,
      e.test_id, e.days_before, e.expiration_date, e.expires_at, e.deadline_at, e.customer_name, e.service_name, e.group_name, e.plan_name
  )
  select coalesce(jsonb_agg(to_jsonb(leased)), '[]'::jsonb) into result from leased;
  return result;
end;
$$;

insert into private.reminder_sync_queue (organization_id,subscription_id) select organization_id,id from public.subscriptions
on conflict (organization_id,subscription_id) do update set pending=true,queued_at=excluded.queued_at;

create function private.restore_business_backup(org uuid, snapshot jsonb, preview boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  entity text;
  payload jsonb;
  columns_sql text;
  conflict_key text;
  existing_sql text;
  quantity integer;
  counts jsonb := '{}'::jsonb;
begin
  if private.member_role(org) is distinct from 'super_admin'::public.member_role then
    raise exception 'Restauration réservée au super administrateur' using errcode='42501';
  end if;
  if snapshot->>'version' is distinct from '2' or jsonb_typeof(snapshot->'data') is distinct from 'object'
    or octet_length(snapshot::text) > 8000000 or preview is null then
    raise exception 'Sauvegarde métier V2 invalide ou trop volumineuse' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('ivanovich:restore:' || org::text,0));
  foreach entity in array array['settings','services','service_groups','service_plans','service_reference_prices',
    'promotions','clients','subscriptions','subscription_periods','payments','expenses','renewals','message_templates',
    'contact_logs','reminder_rules','reminder_overrides']
  loop
    payload := snapshot->'data'->entity;
    if jsonb_typeof(payload) is distinct from 'array' then
      raise exception 'Table absente dans la sauvegarde : %', entity using errcode='22023';
    end if;
    if exists(select 1 from jsonb_array_elements(payload) x(item)
      where item->>'organization_id' is distinct from org::text) then
      raise exception 'La sauvegarde appartient à un autre espace' using errcode='42501';
    end if;
    select string_agg(format('%I',a.attname), ', ' order by a.attnum)
      into columns_sql from pg_attribute a where a.attrelid=to_regclass(format('public.%I',entity))
        and a.attnum>0 and not a.attisdropped and a.attgenerated=''
        and not (entity='subscription_periods' and a.attname in ('activation_at','expires_at')
          and not exists(select 1 from jsonb_array_elements(payload) x(item) where item ? a.attname));
    conflict_key := case entity when 'settings' then 'organization_id'
      when 'service_reference_prices' then 'organization_id,service_id,duration_quantity,duration_unit'
      when 'reminder_overrides' then 'organization_id,period_id,rule_id' else 'id' end;
    existing_sql := case entity when 'settings' then 't.organization_id=r.organization_id'
        when 'service_reference_prices' then '(t.organization_id,t.service_id,t.duration_quantity,t.duration_unit)=(r.organization_id,r.service_id,r.duration_quantity,r.duration_unit)'
        when 'reminder_overrides' then '(t.organization_id,t.period_id,t.rule_id)=(r.organization_id,r.period_id,r.rule_id)' else 't.id=r.id' end;
    if preview then
      execute format('select count(*) from jsonb_populate_recordset(null::public.%1$I,$1) r where not exists
        (select 1 from public.%1$I t where t.organization_id=$2 and %2$s)',entity,existing_sql)
        into quantity using payload,org;
    else
      -- Incoming records retain their UUIDs. Colliding primary keys are left untouched. Any other
      -- constraint failure rolls back the complete import, including its journal entries.
      execute format('insert into public.%1$I (%2$s) select %2$s from jsonb_populate_recordset(null::public.%1$I,$1) r
        where not exists (select 1 from public.%1$I t where t.organization_id=$2 and %4$s)
        on conflict (%3$s) do nothing', entity, columns_sql, conflict_key, existing_sql) using payload,org;
      get diagnostics quantity=row_count;
    end if;
    counts := counts || jsonb_build_object(entity,quantity);
  end loop;
  if not preview then
    insert into public.audit_logs(organization_id,actor,entity,reference,action)
      values(org,auth.uid(),'backup',org::text,'restore_additive');
  end if;
  return counts;
end
$$;
create function public.restore_business_backup(org uuid,snapshot jsonb,preview boolean)
returns jsonb language sql security invoker set search_path = '' as $$
  select private.restore_business_backup(org,snapshot,preview)
$$;
revoke all on function private.restore_business_backup(uuid,jsonb,boolean),public.restore_business_backup(uuid,jsonb,boolean) from public,anon;
grant execute on function private.restore_business_backup(uuid,jsonb,boolean),public.restore_business_backup(uuid,jsonb,boolean) to authenticated;
