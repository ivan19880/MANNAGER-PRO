-- Phase 11 : projet de migration. À tester avant toute application distante.
-- Un propriétaire global distinct des super-administrateurs locaux.
create table private.platform_owner (
  singleton boolean primary key default true check (singleton),
  user_id uuid not null unique references auth.users(id),
  organization_id uuid not null references public.organizations(id)
);
alter table private.platform_owner enable row level security;
revoke all on private.platform_owner from public, anon, authenticated;
do $$
declare owner_count integer;
begin
  select count(*) into owner_count from public.memberships m join public.organizations o on o.id=m.organization_id
    where o.slug='streaming-by-ivanovich' and m.active and m.role='super_admin';
  if owner_count <> 1 then raise exception 'Initialisation du propriétaire : un seul administrateur actif est requis'; end if;
  insert into private.platform_owner(user_id,organization_id)
    select m.user_id,m.organization_id from public.memberships m join public.organizations o on o.id=m.organization_id
    where o.slug='streaming-by-ivanovich' and m.active and m.role='super_admin';
end $$;

create table private.independent_admins (
  id uuid primary key default gen_random_uuid(),
  serial bigint generated always as identity unique,
  display_name text not null check (length(trim(display_name)) between 1 and 150),
  email text not null check (email=lower(trim(email)) and length(email) between 3 and 254),
  phone text check (length(phone)<=40),
  auth_user_id uuid unique references auth.users(id),
  organization_id uuid unique references public.organizations(id),
  status text not null default 'pending' check (status in ('pending','active','suspended','revoked','archived')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now()+interval '1 hour'),
  accepted_at timestamptz,
  session_not_before timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((status in ('active','suspended','archived'))=(organization_id is not null)),
  check (organization_id is null or auth_user_id is not null)
);
create unique index independent_admin_email_open on private.independent_admins(email)
  where status in ('pending','active','suspended','archived');
alter table private.independent_admins enable row level security;
revoke all on private.independent_admins from public, anon, authenticated;

create table private.platform_admin_events (
  id uuid primary key default gen_random_uuid(),
  invitation_id uuid not null references private.independent_admins(id),
  actor uuid not null references auth.users(id),
  action text not null,
  created_at timestamptz not null default now()
);
alter table private.platform_admin_events enable row level security;
revoke all on private.platform_admin_events from public, anon, authenticated;

create function private.is_platform_owner() returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select 1 from private.platform_owner p where p.user_id=auth.uid()
    and private.member_role(p.organization_id)='super_admin')
$$;
create function public.is_platform_owner() returns boolean
language sql stable security invoker set search_path='' as $$ select private.is_platform_owner() $$;

create function private.platform_admin_list() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not private.is_platform_owner() then raise exception 'Accès réservé au propriétaire' using errcode='42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'reference',private.format_reference('ADM',a.serial+1),
    'name',a.display_name,'email',a.email,'phone',a.phone,'status',
      case when a.status='pending' and a.expires_at<=now() then 'expired' else a.status end,
    'created_at',a.created_at,'expires_at',a.expires_at,'accepted_at',a.accepted_at,'last_sign_in_at',u.last_sign_in_at,'can_reissue',a.auth_user_id is not null and a.organization_id is null)
    order by a.serial desc) from private.independent_admins a left join auth.users u on u.id=a.auth_user_id),'[]'::jsonb);
end $$;
create function public.platform_admin_list() returns jsonb language sql stable security invoker set search_path='' as $$
  select private.platform_admin_list()
$$;

create function private.reserve_admin_invitation(name text, address text, telephone text) returns uuid
language plpgsql security definer set search_path='' as $$
declare key uuid; normalized text := lower(trim(address));
begin
  if not private.is_platform_owner() then raise exception 'Accès réservé au propriétaire' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('independent-admin-invitations',0));
  if normalized is null or normalized !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
     or length(normalized)>254 or name is null or length(trim(name)) not between 1 and 150 then
    raise exception 'Nom ou adresse e-mail invalide' using errcode='22023';
  end if;
  -- Never attach an existing Auth account (including the owner) to a new invitation.
  if exists(select 1 from auth.users u where lower(u.email)=normalized) then
    raise exception 'Un compte existe déjà pour cette adresse' using errcode='23505';
  end if;
  if (select count(*) from private.platform_admin_events where action in ('created','reissued') and created_at>now()-interval '1 hour')>=10 then
    raise exception 'Trop d’invitations récentes' using errcode='22023';
  end if;
  update private.independent_admins set status='revoked',updated_at=now()
    where email=normalized and status='pending' and expires_at<=now() and auth_user_id is null;
  insert into private.independent_admins(display_name,email,phone)
    values(trim(name),normalized,nullif(trim(telephone),'')) returning id into key;
  insert into private.platform_admin_events(invitation_id,actor,action) values(key,auth.uid(),'created');
  return key;
end $$;
create function public.reserve_admin_invitation(name text,address text,telephone text) returns uuid
language sql security invoker set search_path='' as $$ select private.reserve_admin_invitation(name,address,telephone) $$;

-- Only the server-side Auth admin service may bind the freshly created Auth user.
create function private.bind_admin_invitation(invitation uuid, account uuid) returns void
language plpgsql security definer set search_path='' as $$
declare a private.independent_admins%rowtype;
begin
  select * into a from private.independent_admins where id=invitation for update;
  if not found or a.status<>'pending' or a.expires_at<=now() or a.auth_user_id is not null then
    raise exception 'Invitation indisponible' using errcode='22023';
  end if;
  if not exists(select 1 from auth.users u where u.id=account and lower(u.email)=a.email)
    or exists(select 1 from public.memberships m where m.user_id=account)
    or exists(select 1 from private.platform_owner p where p.user_id=account) then
    raise exception 'Compte incompatible' using errcode='42501';
  end if;
  update private.independent_admins set auth_user_id=account,updated_at=now() where id=invitation;
end $$;
create function public.bind_admin_invitation(invitation uuid,account uuid) returns void
language sql security invoker set search_path='' as $$ select private.bind_admin_invitation(invitation,account) $$;

create function private.my_pending_invitation() returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select 1 from private.independent_admins a join auth.users u on u.id=a.auth_user_id
    where a.auth_user_id=auth.uid() and a.status='pending' and a.expires_at>now()
      and lower(u.email)=a.email and u.email_confirmed_at is not null
      and exists(select 1 from auth.sessions s where s.id=(auth.jwt()->>'session_id')::uuid and s.user_id=u.id and s.created_at>=a.session_not_before))
$$;
create function public.my_pending_invitation() returns boolean language sql stable security invoker set search_path='' as $$
  select private.my_pending_invitation()
$$;

create function private.accept_admin_invitation() returns uuid
language plpgsql security definer set search_path='' as $$
declare a private.independent_admins%rowtype; org uuid;
begin
  if (auth.jwt()->>'aal') is distinct from 'aal2' or not exists(select 1 from auth.mfa_factors f where f.user_id=auth.uid() and f.status='verified') then
    raise exception 'Double authentification requise' using errcode='42501';
  end if;
  if not exists(select 1 from auth.users u where u.id=auth.uid() and nullif(u.encrypted_password,'') is not null) then
    raise exception 'Mot de passe personnel requis' using errcode='42501';
  end if;
  if not private.my_pending_invitation() then raise exception 'Invitation invalide ou expirée' using errcode='42501'; end if;
  select * into a from private.independent_admins where auth_user_id=auth.uid() for update;
  if not found or not private.my_pending_invitation() or a.status<>'pending' or a.expires_at<=now() or a.organization_id is not null
    or exists(select 1 from public.memberships m where m.user_id=auth.uid()) then
    raise exception 'Invitation déjà traitée' using errcode='22023';
  end if;
  insert into public.organizations(slug,name)
    values('independent-'||a.id::text,a.display_name) returning id into org;
  insert into public.profiles(user_id,display_name) values(auth.uid(),a.display_name) on conflict(user_id) do nothing;
  insert into public.memberships(organization_id,user_id,role) values(org,auth.uid(),'super_admin');
  insert into public.settings(organization_id) values(org);
  -- Offer an independent catalogue, without copying anyone's authorizations or customer data.
  insert into public.services(organization_id,slug,name,category) values
    (org,'netflix','Netflix Premium','Streaming'),(org,'prime-video','Amazon Prime Video','Streaming'),
    (org,'spotify','Spotify Premium','Musique'),(org,'apple-music','Apple Music','Musique'),
    (org,'crunchyroll','Crunchyroll Mega Fan','Streaming'),(org,'canva','Canva Pro','Création');
  insert into public.service_groups(organization_id,service_id,slug,name)
    select org,s.id,g.slug,g.name from public.services s
      cross join lateral (select 'standard'::text as slug,s.name as name where s.slug<>'netflix'
        union all select 'partage','Netflix Partagé' where s.slug='netflix'
        union all select 'prive','Netflix Privé' where s.slug='netflix') g
    where s.organization_id=org;
  insert into public.reminder_rules(organization_id,days_before,local_time)
    values(org,7,'09:00'),(org,2,'09:00'),(org,0,'09:00');
  insert into public.message_templates(organization_id,kind,body) values
    (org,'reminder','Bonjour [Nom du client], votre abonnement [Service] expire le [Date d’expiration].'),
    (org,'expired','Bonjour [Nom du client], votre abonnement [Service] a expiré le [Date d’expiration].'),
    (org,'activation','Bonjour [Nom du client], votre abonnement [Service] est activé jusqu’au [Date d’expiration].'),
    (org,'renewal','Bonjour [Nom du client], votre abonnement [Service] est renouvelé jusqu’au [Date d’expiration].');
  update private.independent_admins set organization_id=org,status='active',accepted_at=now(),updated_at=now() where id=a.id;
  insert into private.platform_admin_events(invitation_id,actor,action) values(a.id,auth.uid(),'accepted');
  return org;
end $$;
create function public.accept_admin_invitation() returns uuid language sql security invoker set search_path='' as $$
  select private.accept_admin_invitation()
$$;

create function private.set_independent_admin_status(invitation uuid, requested text) returns void
language plpgsql security definer set search_path='' as $$
declare a private.independent_admins%rowtype; device uuid;
begin
  if not private.is_platform_owner() then raise exception 'Accès réservé au propriétaire' using errcode='42501'; end if;
  select * into a from private.independent_admins where id=invitation for update;
  if not found then raise exception 'Compte introuvable' using errcode='22023'; end if;
  if requested is null or not ((a.status='pending' and requested='revoked') or
     (a.status='active' and requested in ('suspended','archived')) or
     (a.status='suspended' and requested in ('active','archived')) or
     (a.status='archived' and requested='active')) then
    raise exception 'Transition non autorisée' using errcode='22023';
  end if;
  if a.organization_id is not null then
    update public.memberships set active=(requested='active')
      where organization_id=a.organization_id and user_id=a.auth_user_id;
    if requested<>'active' then
      for device in select id from private.push_subscriptions where organization_id=a.organization_id and retired_at is null
      loop
        perform private.retire_push_device(a.organization_id,device,'administrator_suspended');
      end loop;
    end if;
  end if;
  update private.independent_admins set status=requested,updated_at=now(),session_not_before=clock_timestamp() where id=a.id;
  insert into private.platform_admin_events(invitation_id,actor,action) values(a.id,auth.uid(),requested);
end $$;
create function public.set_independent_admin_status(invitation uuid,requested text) returns void
language sql security invoker set search_path='' as $$ select private.set_independent_admin_status(invitation,requested) $$;

revoke all on function private.is_platform_owner(), public.is_platform_owner(),
 private.platform_admin_list(), public.platform_admin_list(),
 private.reserve_admin_invitation(text,text,text),public.reserve_admin_invitation(text,text,text),
 private.my_pending_invitation(),public.my_pending_invitation(),
 private.accept_admin_invitation(),public.accept_admin_invitation(),
 private.set_independent_admin_status(uuid,text),public.set_independent_admin_status(uuid,text)
 from public,anon;
grant execute on function private.is_platform_owner(),public.is_platform_owner(),
 private.platform_admin_list(),public.platform_admin_list(),
 private.reserve_admin_invitation(text,text,text),public.reserve_admin_invitation(text,text,text),
 private.my_pending_invitation(),public.my_pending_invitation(),
 private.accept_admin_invitation(),public.accept_admin_invitation(),
 private.set_independent_admin_status(uuid,text),public.set_independent_admin_status(uuid,text)
 to authenticated;
revoke all on function private.bind_admin_invitation(uuid,uuid),public.bind_admin_invitation(uuid,uuid) from public,anon,authenticated;
grant usage on schema private to service_role;
grant execute on function private.bind_admin_invitation(uuid,uuid),public.bind_admin_invitation(uuid,uuid) to service_role;

-- A pending invitation is visible only to its own authenticated, confirmed account.
create function private.my_independent_admin_state() returns text
language sql stable security definer set search_path='' as $$
  select case when a.status='pending' and not private.my_pending_invitation() then 'expired' else a.status end
  from private.independent_admins a
  where a.auth_user_id=auth.uid()
    and exists(select 1 from auth.sessions s where s.id=(auth.jwt()->>'session_id')::uuid and s.user_id=auth.uid())
$$;
create function public.my_independent_admin_state() returns text
language sql stable security invoker set search_path='' as $$ select private.my_independent_admin_state() $$;
revoke all on function private.my_independent_admin_state(),public.my_independent_admin_state() from public,anon;
grant execute on function private.my_independent_admin_state(),public.my_independent_admin_state() to authenticated;

-- Existing accounts retain their existing security policy; invited admins always require AAL2.
create or replace function private.member_role(target_organization uuid)
returns public.member_role language sql stable security definer set search_path='' as $$
  select m.role from public.memberships m
  where m.organization_id=target_organization and m.user_id=(select auth.uid()) and m.active
    and exists(select 1 from auth.sessions s where s.id=(select (auth.jwt()->>'session_id')::uuid) and s.user_id=m.user_id)
    and (
      (select auth.jwt()->>'aal')='aal2'
      or not exists(select 1 from auth.mfa_factors f where f.user_id=m.user_id and f.status='verified')
    )
    and not exists(select 1 from private.independent_admins a
      where a.auth_user_id=m.user_id and a.organization_id=m.organization_id
        and (a.status<>'active' or (select auth.jwt()->>'aal') is distinct from 'aal2'
          or not exists(select 1 from auth.mfa_factors f where f.user_id=m.user_id and f.status='verified')
          or not exists(select 1 from auth.sessions s where s.id=(auth.jwt()->>'session_id')::uuid
            and s.user_id=m.user_id and s.created_at>=a.session_not_before)))
$$;

-- Resend only to a user previously bound by our Auth admin service; never claim an unrelated account.
create function private.reopen_admin_invitation(invitation uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare a private.independent_admins%rowtype;
begin
  if not private.is_platform_owner() then raise exception 'Accès réservé au propriétaire' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('independent-admin-invitations',0));
  select * into a from private.independent_admins where id=invitation for update;
  if not found or a.status not in ('pending','revoked') or a.auth_user_id is null
    or a.organization_id is not null or exists(select 1 from public.memberships m where m.user_id=a.auth_user_id)
    or not exists(select 1 from auth.users u where u.id=a.auth_user_id and lower(u.email)=a.email) then
    raise exception 'Invitation non renouvelable' using errcode='22023';
  end if;
  if (select count(*) from private.platform_admin_events where action in ('created','reissued') and created_at>now()-interval '1 hour')>=10 then
    raise exception 'Trop d’invitations récentes' using errcode='22023';
  end if;
  update private.independent_admins set status='pending',expires_at=now()+interval '1 hour',session_not_before=clock_timestamp(),updated_at=now() where id=invitation;
  insert into private.platform_admin_events(invitation_id,actor,action) values(a.id,auth.uid(),'reissued');
  return jsonb_build_object('email',a.email,'account',a.auth_user_id,'confirmed',exists(select 1 from auth.users u where u.id=a.auth_user_id and u.email_confirmed_at is not null));
end $$;
create function public.reopen_admin_invitation(invitation uuid) returns jsonb
language sql security invoker set search_path='' as $$ select private.reopen_admin_invitation(invitation) $$;
revoke all on function private.reopen_admin_invitation(uuid),public.reopen_admin_invitation(uuid) from public,anon;
grant execute on function private.reopen_admin_invitation(uuid),public.reopen_admin_invitation(uuid) to authenticated;
