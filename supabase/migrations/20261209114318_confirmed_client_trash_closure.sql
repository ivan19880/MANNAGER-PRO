create function private.trash_client_with_closure(target_org uuid, customer uuid, expected_updated_at timestamptz, confirmed boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare saved public.clients%rowtype;
begin
  if private.member_role(target_org) is distinct from 'super_admin'::public.member_role then
    raise exception 'Accès non autorisé' using errcode = '42501';
  end if;
  if confirmed is distinct from true then
    raise exception 'Confirmation explicite de la clôture requise' using errcode = '22023';
  end if;
  select * into saved from public.clients
    where organization_id = target_org and id = customer and erased_at is null
    for update;
  if not found or saved.updated_at is distinct from expected_updated_at then
    raise exception 'Fiche introuvable ou modifiée entre-temps' using errcode = '40001';
  end if;
  if saved.deleted_at is not null then
    raise exception 'Cette fiche est déjà dans la corbeille' using errcode = '22023';
  end if;
  perform 1 from public.subscriptions
    where organization_id = target_org and client_id = customer order by id for update;
  update public.subscriptions s set administrative_status = 'cancelled'
    where s.organization_id = target_org and s.client_id = customer
      and s.administrative_status <> 'cancelled'
      and exists (select 1 from public.subscription_periods p
        where (p.organization_id,p.subscription_id) = (s.organization_id,s.id)
          and p.expires_at > statement_timestamp());
  perform private.set_client_trash(target_org, customer, true, expected_updated_at);
end
$$;
create function public.trash_client_with_closure(target_org uuid, customer uuid, expected_updated_at timestamptz, confirmed boolean)
returns void language sql security invoker set search_path = '' as $$
  select private.trash_client_with_closure(target_org, customer, expected_updated_at, confirmed)
$$;
revoke all on function private.trash_client_with_closure(uuid,uuid,timestamptz,boolean), public.trash_client_with_closure(uuid,uuid,timestamptz,boolean) from public, anon;
grant execute on function private.trash_client_with_closure(uuid,uuid,timestamptz,boolean), public.trash_client_with_closure(uuid,uuid,timestamptz,boolean) to authenticated;
