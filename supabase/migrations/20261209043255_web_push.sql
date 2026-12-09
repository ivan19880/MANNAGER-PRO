alter table private.push_subscriptions
  alter column endpoint drop not null,
  alter column p256dh drop not null,
  alter column auth_key drop not null,
  add column label text not null default 'Appareil' check (length(btrim(label)) between 1 and 60),
  add column enabled boolean not null default true,
  add column disabled_days integer[] not null default '{}',
  add column other_days boolean not null default true,
  add column retired_at timestamptz,
  add constraint push_device_keys_present check (
    (retired_at is null and num_nonnulls(endpoint, p256dh, auth_key) = 3)
    or (retired_at is not null and num_nonnulls(endpoint, p256dh, auth_key) = 0 and not enabled)
  );

create table private.push_tests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  user_id uuid not null,
  device_id uuid not null,
  created_at timestamptz not null default now(),
  unique (organization_id, id),
  foreign key (organization_id, device_id) references private.push_subscriptions (organization_id, id) on delete cascade
);
create index push_tests_rate_idx on private.push_tests (organization_id, user_id, created_at desc);
alter table private.push_tests enable row level security;

alter table private.notification_deliveries
  alter column reminder_id drop not null,
  add column test_id uuid unique,
  add column claim_token uuid,
  add constraint push_delivery_source check (num_nonnulls(reminder_id, test_id) = 1),
  add foreign key (organization_id, test_id) references private.push_tests (organization_id, id) on delete cascade;
create index push_devices_owner_idx on private.push_subscriptions (organization_id, user_id) where retired_at is null;
create index push_deliveries_device_idx on private.notification_deliveries (organization_id, device_id, created_at desc);

create function private.push_endpoint_allowed(target text)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(target ~ '^https://(web[.]push[.]apple[.]com|fcm[.]googleapis[.]com|updates[.]push[.]services[.]mozilla[.]com|[a-z0-9-]+[.]notify[.]windows[.]com)/[^[:space:]#]+$'
    and position(chr(92) in target) = 0 and length(target) <= 4096, false)
$$;
revoke all on function private.push_endpoint_allowed(text) from public, anon, authenticated;

create function private.retire_push_device(org uuid, device uuid, reason text) returns void
language sql security invoker set search_path = '' as $$
  update private.push_subscriptions set retired_at = now(), enabled = false, endpoint = null,
    p256dh = null, auth_key = null, updated_at = now()
  where organization_id = org and id = device and retired_at is null;
  update private.notification_deliveries set status = 'cancelled', error_code = reason,
    lease_until = null, claim_token = null, updated_at = now()
  where organization_id = org and device_id = device and status in ('pending', 'processing');
$$;
revoke all on function private.retire_push_device(uuid, uuid, text) from public, anon, authenticated;

create function private.manage_push_device(org uuid, action text, details jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  device uuid;
  address text := details->>'endpoint';
  device_name text := coalesce(nullif(btrim(details->>'label'), ''), 'Appareil');
  test_key uuid;
  offsets integer[];
  active boolean;
begin
  if private.member_role(org) is null then raise exception 'Accès non autorisé' using errcode = '42501'; end if;
  if jsonb_typeof(details) is distinct from 'object' or octet_length(details::text) > 8000 then
    raise exception 'Demande de notification invalide' using errcode = '22023';
  end if;

  if action = 'list' then
    return coalesce((
      select jsonb_agg(jsonb_build_object('id', d.id, 'label', d.label, 'enabled', d.enabled, 'hide_details', d.hide_details,
        'disabled_days', d.disabled_days, 'other_days', d.other_days, 'current', coalesce(d.endpoint = address, false),
        'last_status', last.status, 'last_error', last.error_code, 'updated_at', d.updated_at) order by d.created_at desc)
      from private.push_subscriptions d
      left join lateral (
        select p.status, p.error_code from private.notification_deliveries p
        where p.organization_id = d.organization_id and p.device_id = d.id
        order by p.created_at desc limit 1
      ) last on true
      where d.organization_id = org and d.user_id = actor and d.retired_at is null
    ), '[]'::jsonb);
  end if;

  if action in ('register', 'test') then
    perform pg_advisory_xact_lock(hashtextextended(org::text || ':' || actor::text || ':devices', 0));
  end if;
  if action = 'register' then
    if not private.push_endpoint_allowed(address) or
      coalesce(details->>'p256dh', '') !~ '^[A-Za-z0-9_-]{87}$' or
      coalesce(details->>'auth', '') !~ '^[A-Za-z0-9_-]{22}$' then
      raise exception 'Abonnement Push invalide ou service non reconnu' using errcode = '22023';
    end if;
    if not exists(select 1 from private.push_subscriptions where endpoint = address and organization_id = org and user_id = actor)
      and (select count(*) from private.push_subscriptions where organization_id = org and user_id = actor and retired_at is null) >= 12 then
      raise exception 'Limite de 12 appareils atteinte' using errcode = '22023';
    end if;
    insert into private.push_subscriptions (organization_id, user_id, endpoint, p256dh, auth_key, label)
    values (org, actor, address, details->>'p256dh', details->>'auth', device_name)
    on conflict (endpoint) do update set p256dh = excluded.p256dh, auth_key = excluded.auth_key,
      label = excluded.label, enabled = true, updated_at = now()
    where push_subscriptions.organization_id = org and push_subscriptions.user_id = actor
    returning id into device;
    if device is null then raise exception 'Cet appareil est enregistré auprès d’un autre compte' using errcode = '42501'; end if;
    return jsonb_build_object('id', device);
  end if;

  select d.id, d.enabled into device, active from private.push_subscriptions d
  where d.organization_id = org and d.user_id = actor and d.retired_at is null
    and ((action = 'retire_current' and d.endpoint = address)
      or (action <> 'retire_current' and d.id = (details->>'id')::uuid))
  for update;
  if device is null then
    if action = 'retire_current' then return '{}'::jsonb; end if;
    raise exception 'Appareil introuvable' using errcode = '42501';
  end if;

  case action
    when 'preferences' then
      select coalesce(array_agg(value::integer), '{}') into offsets
      from jsonb_array_elements_text(coalesce(details->'disabled_days','[]'::jsonb)) t(value);
      if cardinality(offsets) > 50 or exists(select 1 from unnest(offsets) d where d is null or d not between 0 and 3660) then
        raise exception 'Préférences de rappel invalides' using errcode = '22023';
      end if;
      update private.push_subscriptions set label = device_name,
        enabled = coalesce((details->>'enabled')::boolean, false),
        hide_details = coalesce((details->>'hide_details')::boolean, true),
        other_days = coalesce((details->>'other_days')::boolean, true),
        disabled_days = offsets, updated_at = now()
      where id = device;
      if not coalesce((details->>'enabled')::boolean, false) then
        update private.notification_deliveries set status = 'cancelled', error_code = 'device_disabled',
          claim_token = null, lease_until = null, updated_at = now()
        where organization_id = org and device_id = device and status in ('pending', 'processing');
      end if;
    when 'test' then
      if not active then raise exception 'Cet appareil est désactivé' using errcode = '22023'; end if;
      if exists (select 1 from private.push_tests where organization_id = org and user_id = actor
        and created_at >= now() - interval '1 minute') then
        raise exception 'Attendez une minute entre deux tests Push' using errcode = '22023';
      end if;
      insert into private.push_tests (organization_id, user_id, device_id) values (org, actor, device) returning id into test_key;
      insert into private.notification_deliveries (organization_id, device_id, test_id) values (org, device, test_key);
    when 'remove' then perform private.retire_push_device(org, device, 'device_removed');
    when 'retire_current' then perform private.retire_push_device(org, device, 'signed_out');
    else raise exception 'Action appareil invalide' using errcode = '22023';
  end case;
  return jsonb_build_object('id', device);
end;
$$;
revoke all on function private.manage_push_device(uuid, text, jsonb) from public, anon;
grant execute on function private.manage_push_device(uuid, text, jsonb) to authenticated;

create function public.manage_push_device(target_org uuid, action text, details jsonb)
returns jsonb language sql security invoker set search_path = '' as $$
  select private.manage_push_device(target_org, action, details)
$$;
revoke all on function public.manage_push_device(uuid, text, jsonb) from public, anon;
grant execute on function public.manage_push_device(uuid, text, jsonb) to authenticated;

create function private.push_day_enabled(device private.push_subscriptions, days integer)
returns boolean language sql stable set search_path = '' as $$
  select not (days = any(device.disabled_days)) and (days in (0, 2, 7) or device.other_days)
$$;
revoke all on function private.push_day_enabled(private.push_subscriptions, integer) from public, anon, authenticated;

create function private.enqueue_push() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.kind <> 'reminder' then return null; end if;
  insert into private.notification_deliveries (organization_id, reminder_id, device_id)
  select d.organization_id, new.reminder_id, d.id from private.push_subscriptions d
  join public.memberships m on (m.organization_id, m.user_id) = (d.organization_id, d.user_id)
  where d.organization_id = new.organization_id and d.enabled and d.retired_at is null and m.active
    and private.push_day_enabled(d, new.days_before)
  on conflict (organization_id, reminder_id, device_id) do nothing;
  return null;
end;
$$;
revoke all on function private.enqueue_push() from public, anon, authenticated;
create trigger enqueue_push_delivery after insert on public.notifications
  for each row execute function private.enqueue_push();

create function private.push_reminder_is_current(reminder public.reminders)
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
      and reminder.scheduled_at = coalesce(o.scheduled_at,
        ((p.expiration_date - rule.days_before) + rule.local_time) at time zone cfg.time_zone)
  )
$$;
revoke all on function private.push_reminder_is_current(public.reminders) from public, anon, authenticated;

create function private.claim_push() returns jsonb language plpgsql security definer set search_path = '' as $$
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
      n.days_before, n.expiration_date, coalesce(r.scheduled_at + interval '24 hours', t.created_at + interval '15 minutes') as expires_at
    from private.notification_deliveries p
    join private.push_subscriptions d on (d.organization_id, d.id) = (p.organization_id, p.device_id)
    join public.memberships m on (m.organization_id, m.user_id) = (d.organization_id, d.user_id)
    left join public.reminders r on (r.organization_id, r.id) = (p.organization_id, p.reminder_id)
    left join public.notifications n on n.reminder_id = p.reminder_id
    left join public.subscriptions s on (s.organization_id, s.id) = (r.organization_id, r.subscription_id)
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
      e.test_id, e.days_before, e.expiration_date, e.expires_at
  )
  select coalesce(jsonb_agg(to_jsonb(leased)), '[]'::jsonb) into result from leased;
  return result;
end;
$$;

create function private.finish_push(delivery uuid, token uuid, http_status integer, retry_after integer)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  row private.notification_deliveries%rowtype;
  device_key uuid;
begin
  -- Use the same device-before-delivery lock order as preference changes.
  select device_id into device_key from private.notification_deliveries where id = delivery;
  perform 1 from private.push_subscriptions where id = device_key for update;
  select * into row from private.notification_deliveries
  where id = delivery and claim_token = token and status = 'processing' for update;
  if not found then return false; end if;

  if http_status in (404,410) then
    update private.notification_deliveries set status = 'failed', error_code = http_status::text,
      claim_token = null, lease_until = null, updated_at = now() where id = row.id;
    perform private.retire_push_device(row.organization_id, row.device_id, 'push_endpoint_expired');
  else
    update private.notification_deliveries set
      status = case when http_status between 200 and 299 then 'accepted'
        when row.attempts < 4 and (http_status is null or http_status in (408,429) or http_status between 500 and 599) then 'pending'
        else 'failed' end,
      accepted_at = case when http_status between 200 and 299 then now() end,
      error_code = case when http_status between 200 and 299 then null else coalesce(http_status::text, 'network') end,
      next_attempt_at = now() + make_interval(secs => least(1800, greatest(coalesce(retry_after, 0), 30 * (2 ^ row.attempts)::integer))),
      claim_token = null, lease_until = null, updated_at = now()
    where id = row.id;
  end if;
  return true;
end;
$$;

create function public.claim_push() returns jsonb language sql security invoker set search_path = '' as $$
  select private.claim_push()
$$;
create function public.finish_push(delivery uuid, token uuid, http_status integer, retry_after integer)
returns boolean language sql security invoker set search_path = '' as $$
  select private.finish_push(delivery, token, http_status, retry_after)
$$;
revoke all on function private.claim_push(), private.finish_push(uuid,uuid,integer,integer),
  public.claim_push(), public.finish_push(uuid,uuid,integer,integer) from public, anon, authenticated;
grant usage on schema private to service_role;
grant execute on function private.claim_push(), private.finish_push(uuid,uuid,integer,integer),
  public.claim_push(), public.finish_push(uuid,uuid,integer,integer) to service_role;
