-- Legacy bootstrap only. For existing production jobs use activate-immediate-push.sql instead.
-- Execute only after explicit approval on the verified dedicated project.
-- Check the existing job before creating/updating the same application-specific name.
create extension if not exists pg_cron;
select cron.schedule('ivanovich-subscription-reminders', '*/5 * * * *',
  'select private.run_reminder_job();');
