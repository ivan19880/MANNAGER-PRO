-- Run only against the confirmed, dedicated Supabase project.
-- All synthetic rows are rolled back, including Auth users and sessions.
begin;

do $$
declare
  org uuid := (select id from public.organizations where slug = 'streaming-by-ivanovich');
  admin_id uuid := gen_random_uuid();
  manager_id uuid := gen_random_uuid();
  outsider_id uuid := gen_random_uuid();
  other_org uuid := gen_random_uuid();
  other_id uuid := gen_random_uuid();
  fixture_service uuid := gen_random_uuid();
  affected integer;
begin
  if org is null or (
    select count(*) from pg_tables where schemaname = 'public' and not rowsecurity
  ) <> 0 then
    raise exception 'Organisation ou couverture RLS inattendue';
  end if;

  insert into auth.users (id) values (admin_id), (manager_id), (outsider_id), (other_id);
  insert into auth.sessions (id, user_id) values
    (admin_id, admin_id), (manager_id, manager_id), (outsider_id, outsider_id), (other_id, other_id);
  insert into public.organizations (id, slug, name) values
    (other_org, 'rls-check-' || other_org::text, 'Vérification RLS');
  insert into public.memberships (organization_id, user_id, role) values
    (org, admin_id, 'super_admin'), (org, manager_id, 'manager'), (other_org, other_id, 'super_admin');

  insert into public.services (id, organization_id, slug, name)
    values (fixture_service, org, 'rls-check-' || fixture_service::text, 'Vérification RLS');

  execute 'set local role anon';
  begin
    perform 1 from public.services;
    raise exception 'Accès anonyme au catalogue';
  exception when insufficient_privilege then
    null;
  end;
  execute 'reset role';

  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', jsonb_build_object('sub', outsider_id, 'session_id', outsider_id, 'aal', 'aal1')::text, true);
  if exists (select 1 from public.services) or exists (select 1 from public.memberships) then
    raise exception 'Lecture autorisée sans appartenance';
  end if;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', manager_id, 'session_id', manager_id, 'aal', 'aal1')::text, true);
  if (select count(*) from public.services where organization_id = org) < 6 then
    raise exception 'Catalogue invisible au gestionnaire';
  end if;
  update public.services set name = name where organization_id = org and id = fixture_service;
  get diagnostics affected = row_count;
  if affected <> 0 then raise exception 'Le gestionnaire peut modifier le catalogue'; end if;
  begin
    update public.memberships set role = 'super_admin' where user_id = manager_id and organization_id = org;
    raise exception 'Le gestionnaire peut élever ses droits';
  exception when insufficient_privilege then
    null;
  end;
  begin
    perform 1 from private.push_subscriptions;
    raise exception 'Les appareils sont lisibles depuis le rôle authentifié';
  exception when insufficient_privilege then
    null;
  end;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', other_id, 'session_id', other_id, 'aal', 'aal1')::text, true);
  if exists (select 1 from public.services where organization_id = org) then
    raise exception 'Fuite entre organisations';
  end if;
  execute 'reset role';

  insert into auth.mfa_factors (id, user_id, factor_type, status, created_at, updated_at)
    values (gen_random_uuid(), admin_id, 'totp', 'verified', now(), now());
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', jsonb_build_object('sub', admin_id, 'session_id', admin_id, 'aal', 'aal1')::text, true);
  if exists (select 1 from public.services) then raise exception 'Accès sans second facteur'; end if;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', admin_id, 'session_id', admin_id, 'aal', 'aal2')::text, true);
  update public.services set name = name where organization_id = org and id = fixture_service;
  get diagnostics affected = row_count;
  if affected <> 1 then raise exception 'Administration refusée après TOTP'; end if;
  execute 'reset role';

  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', jsonb_build_object('sub', admin_id, 'session_id', gen_random_uuid(), 'aal', 'aal2')::text, true);
  if exists (select 1 from public.services) then raise exception 'Accès sans session Auth valide'; end if;
  execute 'reset role';
end
$$;

rollback;
select 'ok' as remote_rls;
