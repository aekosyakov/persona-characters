-- 00082_reenable_deliver_cron.sql
-- Re-enable deliver-photos cron (disabled in 00061).
-- Photos are still unlocked in-gallery (no pending rows), but the cron
-- is needed for:
--   1. Secret deliveries (were broken since 00061)
--   2. Random messages (new — "character has own life" feel)

SELECT cron.schedule(
  'invoke-deliver-photos',
  '*/15 * * * *',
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
