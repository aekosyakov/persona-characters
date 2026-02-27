-- 00039_deliver_photos_cron.sql
-- Schedule pg_cron job to invoke deliver-photos Edge Function every 15 minutes.
-- Delivers queued gallery photos as between-session chat messages.

SELECT cron.schedule(
  'invoke-deliver-photos',              -- unique job name
  '*/15 * * * *',                       -- every 15 minutes
  $$
  SELECT net.http_post(
    url    := 'https://pgzailvadrtccrtnlspm.supabase.co/functions/v1/deliver-photos',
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
