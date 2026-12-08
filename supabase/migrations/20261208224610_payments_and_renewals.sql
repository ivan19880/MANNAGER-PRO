create type public.payment_method as enum ('orange_money', 'mtn_money', 'cash', 'bank_transfer', 'other');
create type public.payment_status as enum ('paid', 'pending', 'partially_paid', 'cancelled', 'refunded');

create sequence private.payment_reference;
create sequence private.expense_reference;

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  subscription_id uuid not null,
  period_id uuid not null,
  reference text not null unique default private.format_reference('PAY', nextval('private.payment_reference')),
  status public.payment_status not null,
  amount_xaf bigint not null check (amount_xaf between 1 and 999999999999),
  method public.payment_method not null,
  transaction_reference text check (length(transaction_reference) <= 120 and transaction_reference = btrim(transaction_reference)),
  occurred_at timestamptz not null check (isfinite(occurred_at)),
  refunded_payment_id uuid,
  recorded_by uuid not null,
  actor_label text not null,
  updated_by uuid not null,
  notes text check (length(notes) <= 4000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((status = 'refunded') = (refunded_payment_id is not null)),
  unique (organization_id, subscription_id, period_id, id),
  foreign key (organization_id, subscription_id, period_id)
    references public.subscription_periods(organization_id, subscription_id, id),
  foreign key (organization_id, subscription_id, period_id, refunded_payment_id)
    references public.payments(organization_id, subscription_id, period_id, id)
);
create index payments_occurred_idx on public.payments (organization_id, occurred_at);
create index payments_refund_idx on public.payments (organization_id, refunded_payment_id) where refunded_payment_id is not null;
create unique index payments_transaction_ref_idx on public.payments (organization_id, method, lower(transaction_reference))
  where transaction_reference is not null and status in ('paid', 'partially_paid', 'refunded');
create trigger touch_updated_at before update on public.payments
for each row execute function private.touch_updated_at();

create table public.renewals (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  subscription_id uuid not null,
  previous_period_id uuid not null,
  period_id uuid not null unique,
  renewed_at timestamptz not null check (isfinite(renewed_at)),
  recorded_by uuid not null,
  created_at timestamptz not null default now(),
  unique (organization_id, previous_period_id),
  check (previous_period_id <> period_id),
  foreign key (organization_id, subscription_id, previous_period_id)
    references public.subscription_periods(organization_id, subscription_id, id),
  foreign key (organization_id, subscription_id, period_id)
    references public.subscription_periods(organization_id, subscription_id, id)
);
create index renewals_organization_date_idx on public.renewals (organization_id, renewed_at);

create table public.expenses (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  period_id uuid,
  reference text not null unique default private.format_reference('EXP', nextval('private.expense_reference')),
  description text not null check (length(btrim(description)) between 1 and 240),
  amount_xaf bigint not null check (amount_xaf between 1 and 999999999999),
  occurred_at timestamptz not null check (isfinite(occurred_at)),
  recorded_by uuid not null,
  created_at timestamptz not null default now(),
  unique (organization_id, period_id),
  foreign key (organization_id, period_id) references public.subscription_periods(organization_id, id)
);
create index expenses_organization_date_idx on public.expenses (organization_id, occurred_at);

create table private.financial_requests (
  organization_id uuid not null references public.organizations(id),
  request_id uuid not null,
  operation text not null,
  actor uuid not null,
  payload_hash bytea not null,
  result_id uuid,
  created_at timestamptz not null default now(),
  primary key (organization_id, request_id)
);

alter table public.payments enable row level security;
alter table public.renewals enable row level security;
alter table public.expenses enable row level security;
alter table private.financial_requests enable row level security;
revoke all on public.payments, public.renewals, public.expenses from public, anon, authenticated;
grant select on public.payments, public.renewals, public.expenses to authenticated;

create policy member_read on public.payments for select to authenticated
  using (private.member_role(organization_id) is not null);
create policy member_read on public.renewals for select to authenticated
  using (private.member_role(organization_id) is not null);
create policy administrator_read on public.expenses for select to authenticated
  using (private.member_role(organization_id) = 'super_admin');

create function private.start_financial_request(org uuid, request uuid, action text, details jsonb)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  saved private.financial_requests%rowtype;
begin
  if private.member_role(org) is null then
    raise exception 'Accès non autorisé' using errcode = '42501';
  end if;
  if request is null or jsonb_typeof(details) is distinct from 'object' or octet_length(details::text) > 12000 then
    raise exception 'Demande financière invalide' using errcode = '22023';
  end if;

  insert into private.financial_requests (organization_id, request_id, operation, actor, payload_hash)
  values (org, request, action, auth.uid(), sha256(convert_to(details::text, 'UTF8'))) on conflict do nothing;
  select * into strict saved from private.financial_requests
    where organization_id = org and request_id = request for update;
  if saved.actor is distinct from auth.uid() or saved.operation <> action or saved.payload_hash <> sha256(convert_to(details::text, 'UTF8')) then
    raise exception 'Cette référence de demande a déjà été utilisée' using errcode = '23505';
  end if;
  return saved.result_id;
end;
$$;
revoke all on function private.start_financial_request(uuid, uuid, text, jsonb) from public, anon, authenticated;

create function private.write_payment(org uuid, details jsonb)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  sub_id uuid := (details->>'subscription_id')::uuid;
  period_key uuid := (details->>'period_id')::uuid;
  followup uuid := (details->>'payment_id')::uuid;
  amount bigint := (details->>'amount_xaf')::bigint;
  method_value public.payment_method := (details->>'method')::public.payment_method;
  status_value public.payment_status := (details->>'status')::public.payment_status;
  paid_at timestamptz := (details->>'occurred_at')::timestamptz;
  txn text := nullif(btrim(details->>'transaction_reference'), '');
  actor uuid := auth.uid();
  label text;
  due bigint;
  net_received bigint;
  reversed bigint;
  previous public.payments%rowtype;
  result uuid;
begin
  if amount is null or amount not between 1 and 999999999999
    or method_value is null or status_value is null or paid_at is null or not isfinite(paid_at) then
    raise exception 'Montant, mode, statut ou date de paiement invalide' using errcode = '22023';
  end if;

  -- Subscription-first locking serializes payments, renewals and period edits.
  perform 1 from public.subscriptions where organization_id = org and id = sub_id for update;
  if not found then raise exception 'Abonnement introuvable' using errcode = '22023'; end if;
  select final_price_xaf into due from public.subscription_periods
    where organization_id = org and subscription_id = sub_id and id = period_key for update;
  if not found then raise exception 'Période introuvable' using errcode = '22023'; end if;

  select coalesce(sum(case when status = 'refunded' then -amount_xaf else amount_xaf end), 0)
  into net_received from public.payments where organization_id = org and subscription_id = sub_id
    and period_id = period_key and status in ('paid', 'partially_paid', 'refunded');

  if followup is not null then
    select * into previous from public.payments where organization_id = org and subscription_id = sub_id
      and period_id = period_key and id = followup for update;
    if not found then raise exception 'Paiement source introuvable' using errcode = '22023'; end if;
  end if;
  if status_value = 'refunded' then
    if followup is null or previous.status not in ('paid', 'partially_paid') or previous.method <> method_value then
      raise exception 'Choisissez un encaissement du même mode à rembourser' using errcode = '22023';
    end if;
    if paid_at < previous.occurred_at then
      raise exception 'Le remboursement précède le paiement' using errcode = '22023';
    end if;
    select coalesce(sum(amount_xaf), 0) into reversed from public.payments
      where organization_id = org and refunded_payment_id = previous.id;
    if amount > previous.amount_xaf - reversed then
      raise exception 'Le montant dépasse le solde remboursable' using errcode = '22023';
    end if;
  elsif followup is not null and (previous.status <> 'pending' or status_value = 'pending') then
    raise exception 'Seul un paiement en attente peut être validé ou annulé' using errcode = '22023';
  elsif status_value = 'paid' and amount <> due - net_received then
    raise exception 'Un paiement intégral doit correspondre au solde dû' using errcode = '22023';
  elsif status_value = 'partially_paid' and amount >= due - net_received then
    raise exception 'Un paiement partiel doit être inférieur au solde dû' using errcode = '22023';
  end if;

  if status_value <> 'refunded' and followup is not null then
    update public.payments set status = status_value, amount_xaf = amount, method = method_value,
      transaction_reference = txn, occurred_at = paid_at, updated_by = actor, notes = details->>'notes'
    where id = previous.id returning id into result;
  else
    select display_name into label from public.profiles where user_id = actor;
    insert into public.payments (organization_id, subscription_id, period_id, status, amount_xaf, method,
      transaction_reference, occurred_at, refunded_payment_id, recorded_by, actor_label, updated_by, notes)
    values (org, sub_id, period_key, status_value, amount, method_value, txn, paid_at,
      case when status_value = 'refunded' then followup end, actor, coalesce(label, left(actor::text, 8)),
      actor, details->>'notes') returning id into result;
  end if;
  return result;
end;
$$;
revoke all on function private.write_payment(uuid, jsonb) from public, anon, authenticated;

create function private.record_payment(org uuid, request uuid, details jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  result uuid := private.start_financial_request(org, request, 'payment', details);
begin
  if result is not null then return result; end if;
  result := private.write_payment(org, details);
  update private.financial_requests set result_id = result where organization_id = org and request_id = request;
  return result;
end;
$$;
revoke all on function private.record_payment(uuid, uuid, jsonb) from public, anon;
grant execute on function private.record_payment(uuid, uuid, jsonb) to authenticated;

create function private.write_expense(org uuid, details jsonb)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare result uuid;
begin
  if private.member_role(org) is distinct from 'super_admin'::public.member_role then
    raise exception 'Accès financier non autorisé' using errcode = '42501';
  end if;
  insert into public.expenses (organization_id, period_id, description, amount_xaf, occurred_at, recorded_by)
  values (org, (details->>'period_id')::uuid, btrim(details->>'description'),
    (details->>'amount_xaf')::bigint, (details->>'occurred_at')::timestamptz, auth.uid())
  returning id into result;
  return result;
end;
$$;
revoke all on function private.write_expense(uuid, jsonb) from public, anon, authenticated;

create function private.record_expense(org uuid, request uuid, details jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  result uuid;
begin
  if private.member_role(org) is distinct from 'super_admin'::public.member_role then
    raise exception 'Accès financier non autorisé' using errcode = '42501';
  end if;
  result := private.start_financial_request(org, request, 'expense', details);
  if result is not null then return result; end if;
  result := private.write_expense(org, details);
  update private.financial_requests set result_id = result where organization_id = org and request_id = request;
  return result;
end;
$$;
revoke all on function private.record_expense(uuid, uuid, jsonb) from public, anon;
grant execute on function private.record_expense(uuid, uuid, jsonb) to authenticated;

create function private.renew_subscription(org uuid, request uuid, details jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  result uuid := private.start_financial_request(org, request, 'renewal', details);
  sub_id uuid := (details->>'subscription_id')::uuid;
  previous_key uuid := (details->>'previous_period_id')::uuid;
  plan_key uuid := (details->>'plan_id')::uuid;
  quantity integer := (details->>'duration_quantity')::integer;
  unit_value public.duration_unit := (details->>'duration_unit')::public.duration_unit;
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
    duration_quantity, duration_unit, activation_date, expiration_date, normal_price_xaf)
  values (org, saved.group_id, sub_id, plan_key, quantity, unit_value, begins, expires, price)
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
revoke all on function private.renew_subscription(uuid, uuid, jsonb) from public, anon;
grant execute on function private.renew_subscription(uuid, uuid, jsonb) to authenticated;

create function public.record_payment(target_org uuid, request_id uuid, details jsonb)
returns uuid language sql security invoker set search_path = '' as $$
  select private.record_payment(target_org, request_id, details)
$$;
create function public.record_expense(target_org uuid, request_id uuid, details jsonb)
returns uuid language sql security invoker set search_path = '' as $$
  select private.record_expense(target_org, request_id, details)
$$;
create function public.renew_subscription(target_org uuid, request_id uuid, details jsonb)
returns uuid language sql security invoker set search_path = '' as $$
  select private.renew_subscription(target_org, request_id, details)
$$;
revoke all on function public.record_payment(uuid, uuid, jsonb), public.record_expense(uuid, uuid, jsonb),
  public.renew_subscription(uuid, uuid, jsonb) from public, anon;
grant execute on function public.record_payment(uuid, uuid, jsonb), public.record_expense(uuid, uuid, jsonb),
  public.renew_subscription(uuid, uuid, jsonb) to authenticated;

create table private.financial_date_changes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  operation text not null check (operation in ('payment', 'renewal')),
  event_id uuid not null,
  previous_at timestamptz not null,
  corrected_at timestamptz not null,
  actor uuid not null,
  recorded_at timestamptz not null default now()
);
alter table private.financial_date_changes enable row level security;

create function private.correct_financial_date(org uuid, request uuid, details jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  event_key uuid := (details->>'id')::uuid;
  event_type text := details->>'kind';
  before_date timestamptz := (details->>'previous_at')::timestamptz;
  revised timestamptz := (details->>'occurred_at')::timestamptz;
  sub_key uuid;
  payment public.payments%rowtype;
  stored_date timestamptz;
  result uuid;
begin
  if private.member_role(org) is distinct from 'super_admin'::public.member_role then
    raise exception 'Accès financier non autorisé' using errcode = '42501';
  end if;
  result := private.start_financial_request(org, request, 'date_correction', details);
  if result is not null then return result; end if;
  if event_type is null or event_type not in ('payment', 'renewal')
    or revised is null or not isfinite(revised) or revised is not distinct from before_date then
    raise exception 'Saisissez une nouvelle date valide' using errcode = '22023';
  end if;
  if event_type = 'payment' then
    select subscription_id into sub_key from public.payments where organization_id = org and id = event_key;
  else
    select subscription_id into sub_key from public.renewals where organization_id = org and id = event_key;
  end if;
  perform 1 from public.subscriptions where organization_id = org and id = sub_key for update;
  if not found then raise exception 'Opération introuvable' using errcode = '22023'; end if;

  if event_type = 'payment' then
    select * into strict payment from public.payments where organization_id = org and id = event_key;
    stored_date := payment.occurred_at;
    if exists(select 1 from public.payments p where p.organization_id = org
      and ((p.refunded_payment_id = payment.id and p.occurred_at < revised)
        or (p.id = payment.refunded_payment_id and p.occurred_at > revised))) then
      raise exception 'Le remboursement ne peut pas précéder le paiement d’origine' using errcode = '22023';
    end if;
  else
    select renewed_at into strict stored_date from public.renewals where organization_id = org and id = event_key;
  end if;
  if stored_date is distinct from before_date then
    raise exception 'La date a été modifiée. Actualisez la fiche' using errcode = '40001';
  end if;

  if event_type = 'payment' then
    update public.payments set occurred_at = revised, updated_by = auth.uid() where id = event_key;
  else
    update public.renewals set renewed_at = revised where id = event_key;
  end if;
  insert into private.financial_date_changes (organization_id, operation, event_id, previous_at, corrected_at, actor)
    values (org, event_type, event_key, stored_date, revised, auth.uid());
  update private.financial_requests set result_id = event_key where organization_id = org and request_id = request;
  return event_key;
end;
$$;
revoke all on function private.correct_financial_date(uuid, uuid, jsonb) from public, anon;
grant execute on function private.correct_financial_date(uuid, uuid, jsonb) to authenticated;

create function public.correct_financial_date(target_org uuid, request_id uuid, details jsonb)
returns uuid language sql security invoker set search_path = '' as $$
  select private.correct_financial_date(target_org, request_id, details)
$$;
revoke all on function public.correct_financial_date(uuid, uuid, jsonb) from public, anon;
grant execute on function public.correct_financial_date(uuid, uuid, jsonb) to authenticated;
