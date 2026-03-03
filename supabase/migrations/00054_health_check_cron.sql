-- 00054_health_check_cron.sql
-- Schedule pg_cron job to invoke health-check Edge Function every hour.
-- Sends Telegram status report and alerts on cron job failures.

SELECT cron.schedule(
  'invoke-health-check',                -- unique job name
  '0 * * * *',                          -- every hour at :00
  $$
  SELECT net.http_post(
    url    := 'https://pgzailvadrtccrtnlspm.supabase.co/functions/v1/health-check',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (
        SELECT decrypted_secret
        FROM vault.decrypted_secrets
        WHERE name = 'service_role_key'
        LIMIT 1
      )
    ),
    body   := '{}'::jsonb
  );
  $$
);
