-- DRAFT ONLY — do NOT apply without Carlos approval (Fix-all C, Dec 22, 2026).
-- Drains public.partner_notification_outbox via the partner-notify edge function.
-- partner-notify is deployed ACTIVE with verify_jwt=true, so the call needs a
-- service-role (or anon, if function accepts it) bearer. Existing cron jobs
-- 5/6 embed a bearer token directly in cron.job.command — do NOT copy that
-- pattern with the service-role key. Preferred: store the key in Vault and
-- read it at call time (replace <VAULT_SECRET_NAME>), or have Carlos create
-- the job in the Supabase dashboard Cron UI with the header set there.
-- Rollback: select cron.unschedule('partner-notify-drain');
select cron.schedule(
  'partner-notify-drain',
  '*/15 * * * *',
  $$
  select net.http_post(
    url := 'https://mwvcbedvnimabfwubazz.supabase.co/functions/v1/partner-notify',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = '<VAULT_SECRET_NAME>')
    ),
    body := '{"source":"cron","run":"partner-notify-drain"}'::jsonb
  );
  $$
);
