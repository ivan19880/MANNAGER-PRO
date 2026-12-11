-- Legacy bootstrap only. For existing production jobs use activate-immediate-push.sql instead.
-- Only on the verified dedicated Supabase project after explicit approval.
-- Vault must already contain uniquely named ivanovich_push_function_url and ivanovich_push_cron_secret.
-- Do not paste the secret into this file, GitHub or a SQL command history.
do $$
begin
  if (select count(*) from vault.decrypted_secrets where name = 'ivanovich_push_function_url'
    and decrypted_secret = 'https://cqwlrlzhcphtygoctvvx.supabase.co/functions/v1/send-push') <> 1
    or (select count(*) from vault.decrypted_secrets where name = 'ivanovich_push_cron_secret'
      and length(decrypted_secret) >= 32) <> 1 then
    raise exception 'Vérifiez la destination dédiée et le secret Cron dans Vault';
  end if;
end
$$;

create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.schedule('ivanovich-subscription-web-push', '1-59/5 * * * *', $job$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'ivanovich_push_function_url'
      and decrypted_secret = 'https://cqwlrlzhcphtygoctvvx.supabase.co/functions/v1/send-push'),
    headers := jsonb_build_object('Content-Type', 'application/json', 'X-Ivanovich-Cron',
      (select decrypted_secret from vault.decrypted_secrets where name = 'ivanovich_push_cron_secret')),
    body := '{}'::jsonb, timeout_milliseconds := 20000
  );
$job$);
