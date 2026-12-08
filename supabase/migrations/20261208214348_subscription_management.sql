create function private.write_subscription(
  target_org uuid, subscription uuid, customer uuid, service_group uuid, plan uuid,
  quantity integer, unit public.duration_unit, activation date, custom_expiration date,
  discount bigint, quoted_price bigint, manual_status text, remarks text, expected_updated_at timestamptz
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  saved public.subscriptions%rowtype;
  period public.subscription_periods%rowtype;
  expiry date;
  sale_price bigint;
begin
  if private.member_role(target_org) is null then
    raise exception 'Accès non autorisé' using errcode = '42501';
  end if;
  if quantity is null or quantity not between 1 and 36500 or unit is null or activation is null
      or activation not between date '1900-01-01' and date '9999-12-31'
      or discount is null or discount < 0 or manual_status is null
      or manual_status not in ('open', 'suspended', 'cancelled') then
    raise exception 'Données d’abonnement invalides' using errcode = '22023';
  end if;
  expiry := coalesce(custom_expiration, (activation + case unit
    when 'day' then make_interval(days => quantity)
    when 'week' then make_interval(weeks => quantity)
    when 'month' then make_interval(months => quantity)
    when 'year' then make_interval(years => quantity)
  end)::date);
  if expiry < activation or expiry > date '9999-12-31' then
    raise exception 'Date d’expiration invalide' using errcode = '22023';
  end if;

  if subscription is null then
    perform 1 from public.clients c where c.organization_id = target_org
      and c.id = customer and c.archived_at is null and c.deleted_at is null for update;
    if not found then
      raise exception 'Client actif introuvable' using errcode = '22023';
    end if;
    select least(p.price_xaf, coalesce((
      select min(promo.price_xaf) from public.promotions promo
      where promo.organization_id = target_org and promo.group_id = service_group
        and promo.plan_id = p.id and promo.enabled and now() >= promo.starts_at and now() < promo.ends_at
    ), p.price_xaf))
    into sale_price
    from public.service_plans p
    join public.service_groups g on (g.organization_id, g.id) = (p.organization_id, p.group_id)
    join public.services s on (s.organization_id, s.id) = (g.organization_id, g.service_id)
    where p.organization_id = target_org and p.group_id = service_group and p.id = plan
      and p.available and g.available and g.distribution_authorized
      and g.license_type = 'commercial' and s.available;
    if sale_price is null then
      raise exception 'Formule commerciale indisponible' using errcode = '22023';
    end if;
    if sale_price is distinct from quoted_price then
      raise exception 'Le tarif a changé. Actualisez puis confirmez le prix.' using errcode = '40001';
    end if;
    if discount > sale_price then
      raise exception 'La remise dépasse le prix de vente' using errcode = '22023';
    end if;

    insert into public.subscriptions (organization_id, client_id, group_id, administrative_status, notes)
    values (target_org, customer, service_group, manual_status, remarks)
    returning * into saved;

    insert into public.subscription_periods
      (organization_id, group_id, subscription_id, plan_id, duration_quantity, duration_unit,
       activation_date, expiration_date, normal_price_xaf, discount_xaf)
    values (target_org, service_group, saved.id, plan, quantity, unit, activation, expiry, sale_price, discount);
  else
    select * into saved from public.subscriptions
    where organization_id = target_org and id = subscription and archived_at is null for update;
    if not found or saved.updated_at is distinct from expected_updated_at then
      raise exception 'Abonnement introuvable ou modifié entre-temps' using errcode = '40001';
    end if;
    if saved.client_id is distinct from customer or saved.group_id is distinct from service_group then
      raise exception 'Le client et le sous-groupe d’un abonnement sont fixes' using errcode = '22023';
    end if;
    select * into period from public.subscription_periods p
    where p.organization_id = target_org and p.subscription_id = saved.id
    order by p.activation_date desc, p.created_at desc, p.id desc limit 1 for update;
    if not found or period.plan_id is distinct from plan or discount is distinct from period.discount_xaf then
      raise exception 'La formule et la remise historiques sont conservées' using errcode = '22023';
    end if;
    if exists(select 1 from public.subscription_periods p where p.organization_id = target_org
        and p.subscription_id = saved.id and p.id <> period.id and p.expiration_date > activation) then
      raise exception 'Les dates chevauchent une période historique' using errcode = '22023';
    end if;
    update public.subscriptions set administrative_status = manual_status, notes = remarks where id = saved.id;
    update public.subscription_periods set duration_quantity = quantity, duration_unit = unit,
      activation_date = activation, expiration_date = expiry where id = period.id;
    if period.expiration_date <> expiry or manual_status <> 'open' then
      update public.reminders set cancelled_at = now()
      where organization_id = target_org and period_id = period.id and cancelled_at is null;
    end if;
  end if;
  return saved.id;
end;
$$;

revoke all on function private.write_subscription(uuid, uuid, uuid, uuid, uuid, integer, public.duration_unit, date, date, bigint, bigint, text, text, timestamptz)
from public, anon;
grant execute on function private.write_subscription(uuid, uuid, uuid, uuid, uuid, integer, public.duration_unit, date, date, bigint, bigint, text, text, timestamptz)
to authenticated;

create function public.save_subscription(
  target_org uuid, subscription uuid, customer uuid, service_group uuid, plan uuid,
  quantity integer, unit public.duration_unit, activation date, custom_expiration date,
  discount bigint, quoted_price bigint, manual_status text, remarks text, expected_updated_at timestamptz
) returns uuid language sql security invoker set search_path = '' as $$
  select private.write_subscription(target_org, subscription, customer, service_group, plan,
    quantity, unit, activation, custom_expiration, discount, quoted_price, manual_status, remarks, expected_updated_at)
$$;
revoke all on function public.save_subscription(uuid, uuid, uuid, uuid, uuid, integer, public.duration_unit, date, date, bigint, bigint, text, text, timestamptz)
from public, anon;
grant execute on function public.save_subscription(uuid, uuid, uuid, uuid, uuid, integer, public.duration_unit, date, date, bigint, bigint, text, text, timestamptz)
to authenticated;

create view public.current_subscription_periods with (security_invoker = true) as
select distinct on (p.organization_id, p.subscription_id) p.*
from public.subscription_periods p
order by p.organization_id, p.subscription_id, p.activation_date desc, p.created_at desc, p.id desc;
revoke all on public.current_subscription_periods from public, anon, authenticated;
grant select on public.current_subscription_periods to authenticated;

drop policy member_read on public.clients;
create policy member_read on public.clients for select to authenticated
using (private.member_role(organization_id) is not null and
  (deleted_at is null or private.member_role(organization_id) = 'super_admin'));

create function private.set_client_trash(target_org uuid, customer uuid, move_to_trash boolean, expected_updated_at timestamptz)
returns void language plpgsql security definer set search_path = '' as $$
declare
  saved public.clients%rowtype;
begin
  if private.member_role(target_org) is distinct from 'super_admin'::public.member_role then
    raise exception 'Accès non autorisé' using errcode = '42501';
  end if;
  select * into saved from public.clients where organization_id = target_org and id = customer for update;
  if not found or saved.updated_at is distinct from expected_updated_at then
    raise exception 'Fiche introuvable ou modifiée entre-temps' using errcode = '40001';
  end if;
  if move_to_trash is null or (move_to_trash and saved.archived_at is null) then
    raise exception 'Archivez la fiche avant de la placer dans la corbeille' using errcode = '22023';
  end if;
  if move_to_trash and exists (
    select 1 from public.subscriptions s
    join public.current_subscription_periods p on (p.organization_id, p.subscription_id) = (s.organization_id, s.id)
    join public.settings settings on settings.organization_id = s.organization_id
    where s.organization_id = target_org and s.client_id = customer and s.administrative_status <> 'cancelled'
      and s.archived_at is null and p.expiration_date >= (now() at time zone settings.time_zone)::date
  ) then
    raise exception 'Un abonnement non expiré est associé à ce client' using errcode = '22023';
  end if;
  update public.clients set deleted_at = case when move_to_trash then now() else null end where id = saved.id;
end;
$$;
revoke all on function private.set_client_trash(uuid, uuid, boolean, timestamptz) from public, anon;
grant execute on function private.set_client_trash(uuid, uuid, boolean, timestamptz) to authenticated;

create function public.set_client_trash(target_org uuid, customer uuid, move_to_trash boolean, expected_updated_at timestamptz)
returns void language sql security invoker set search_path = '' as $$
  select private.set_client_trash(target_org, customer, move_to_trash, expected_updated_at)
$$;
revoke all on function public.set_client_trash(uuid, uuid, boolean, timestamptz) from public, anon;
grant execute on function public.set_client_trash(uuid, uuid, boolean, timestamptz) to authenticated;
