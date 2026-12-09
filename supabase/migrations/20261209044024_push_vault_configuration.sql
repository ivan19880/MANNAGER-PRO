create extension if not exists pg_cron;
create extension if not exists pg_net;

create function private.push_runtime_config() returns jsonb
language sql security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(name, decrypted_secret), '{}'::jsonb)
  from vault.decrypted_secrets
  where name in ('ivanovich_push_cron_secret', 'ivanovich_push_vapid')
$$;
create function public.push_runtime_config() returns jsonb
language sql security invoker set search_path = '' as $$
  select private.push_runtime_config()
$$;

create function private.initialize_push_vapid(keys jsonb) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(keys->>'publicKey','') !~ '^B[A-Za-z0-9_-]{86}$'
     or coalesce(keys->>'privateKey','') !~ '^[A-Za-z0-9_-]{43}$' then
    raise exception 'Invalid VAPID key material';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('ivanovich:vapid',0));
  if exists(select 1 from vault.secrets where name='ivanovich_push_vapid') then return false; end if;
  perform vault.create_secret(jsonb_build_object('publicKey',keys->>'publicKey',
    'privateKey',keys->>'privateKey')::text, 'ivanovich_push_vapid');
  return true;
end
$$;
create function public.initialize_push_vapid(keys jsonb) returns boolean
language sql security invoker set search_path = '' as $$
  select private.initialize_push_vapid(keys)
$$;
revoke all on function public.push_runtime_config(), private.push_runtime_config(),
  public.initialize_push_vapid(jsonb), private.initialize_push_vapid(jsonb) from public, anon, authenticated;
grant execute on function public.push_runtime_config(), private.push_runtime_config(),
  public.initialize_push_vapid(jsonb), private.initialize_push_vapid(jsonb) to service_role;

do $$
begin
  if not exists(select 1 from vault.secrets where name='ivanovich_push_cron_secret') then
    perform vault.create_secret(gen_random_uuid()::text || gen_random_uuid()::text, 'ivanovich_push_cron_secret');
  end if;
  if not exists(select 1 from vault.secrets where name='ivanovich_push_function_url') then
    perform vault.create_secret('https://cqwlrlzhcphtygoctvvx.supabase.co/functions/v1/send-push', 'ivanovich_push_function_url');
  end if;
end
$$;
