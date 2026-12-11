-- Dedicated Manager Pro project only; run with the database owner after approval.
-- Reuse the existing Vault credentials and delivery queue; no new service or key.
do $guard$
begin
  if (select count(*) from vault.decrypted_secrets where name = 'ivanovich_push_function_url'
      and decrypted_secret = 'https://cqwlrlzhcphtygoctvvx.supabase.co/functions/v1/send-push') <> 1
    or (select count(*) from vault.decrypted_secrets where name = 'ivanovich_push_cron_secret'
      and length(decrypted_secret) >= 32) <> 1 then
    raise exception 'Vérifiez la destination dédiée et le secret Cron dans Vault';
  end if;
  if (select count(*) from cron.job where jobname in
      ('ivanovich-subscription-reminders','ivanovich-subscription-web-push') and username = 'postgres') <> 2 then
    raise exception 'Les deux tâches dédiées existantes sont requises';
  end if;
end
$guard$;

-- Invoker-only helpers; the existing authenticated device RPC already runs as
-- postgres after authorization and rate limiting. No new public RPC or secret exposure.
create or replace function private.request_push_dispatch() returns bigint
language plpgsql security invoker set search_path = '' as $function$
declare request_id bigint;
begin
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'ivanovich_push_function_url'
      and decrypted_secret = 'https://cqwlrlzhcphtygoctvvx.supabase.co/functions/v1/send-push'),
    headers := jsonb_build_object('Content-Type','application/json','X-Ivanovich-Cron',
      (select decrypted_secret from vault.decrypted_secrets where name = 'ivanovich_push_cron_secret')),
    body := '{}'::jsonb, timeout_milliseconds := 50000
  ) into request_id;
  return request_id;
exception when others then
  -- Do not roll back reminder publication or a user's test on a transient wakeup failure.
  -- The minute-based sweep retries pending deliveries using the existing claim leases.
  raise warning 'Réveil Push indisponible; reprise par le prochain cycle.';
  return null;
end
$function$;
revoke all on function private.request_push_dispatch() from public, anon, authenticated, service_role;

create or replace function private.wake_push_test() returns trigger
language plpgsql security invoker set search_path = '' as $function$
begin
  perform private.request_push_dispatch();
  return new;
end
$function$;
revoke all on function private.wake_push_test() from public, anon, authenticated, service_role;
drop trigger if exists wake_push_test on private.notification_deliveries;
create trigger wake_push_test after insert on private.notification_deliveries
for each row when (new.test_id is not null and new.status = 'pending')
execute function private.wake_push_test();

create or replace function private.run_realtime_reminders() returns uuid
language plpgsql security invoker set search_path = '' as $function$
declare run_id uuid;
begin
  run_id := private.run_reminder_job();
  if exists (
    select 1 from private.notification_deliveries
    where status in ('pending','processing') and next_attempt_at <= now()
      and (lease_until is null or lease_until <= now())
  ) then
    perform private.request_push_dispatch();
  end if;
  return run_id;
end
$function$;
revoke all on function private.run_realtime_reminders() from public, anon, authenticated, service_role;

-- pg_net starts HTTP requests only after COMMIT, so published reminders are
-- visible to claim_push before the Edge Function is invoked. Preserve old jobs
-- and their logs; disable the obsolete staggered schedule.
select cron.alter_job(jobid, schedule := '* * * * *',
  command := 'select private.run_realtime_reminders();', active := true)
from cron.job where jobname = 'ivanovich-subscription-reminders';
select cron.alter_job(jobid, active := false)
from cron.job where jobname = 'ivanovich-subscription-web-push';
