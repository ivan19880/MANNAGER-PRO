-- Independent administrators choose whether to enroll MFA.
-- Existing verified MFA factors still require AAL2. Keep invitation, password,
-- live session, organization isolation, role and suspension checks intact.
CREATE OR REPLACE FUNCTION private.accept_admin_invitation()
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a private.independent_admins%rowtype; org uuid;
begin
  if (auth.jwt()->>'aal') is distinct from 'aal2' and exists(select 1 from auth.mfa_factors f where f.user_id=auth.uid() and f.status='verified') then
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
end $function$;

CREATE OR REPLACE FUNCTION private.member_role(target_organization uuid)
 RETURNS member_role
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select m.role from public.memberships m
  where m.organization_id=target_organization and m.user_id=(select auth.uid()) and m.active
    and exists(select 1 from auth.sessions s where s.id=(select (auth.jwt()->>'session_id')::uuid) and s.user_id=m.user_id)
    and (
      (select auth.jwt()->>'aal')='aal2'
      or not exists(select 1 from auth.mfa_factors f where f.user_id=m.user_id and f.status='verified')
    )
    and not exists(select 1 from private.independent_admins a
      where a.auth_user_id=m.user_id and a.organization_id=m.organization_id
        and (a.status<>'active'
          or not exists(select 1 from auth.sessions s where s.id=(auth.jwt()->>'session_id')::uuid
            and s.user_id=m.user_id and s.created_at>=a.session_not_before)))
$function$;
