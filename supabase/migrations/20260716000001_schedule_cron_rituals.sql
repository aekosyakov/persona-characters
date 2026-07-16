-- 20260716000001_schedule_cron_rituals.sql
--
-- HI-2: cron-rituals was deployed but never scheduled, so the only shipped
-- ritual (daily_look) never fired. Schedule it every 15 minutes, mirroring
-- the existing cron wiring (00027 / 00039 / 00076). The function itself now
-- enforces the service-role guard (see _shared/is_service_role.ts), and this
-- job authenticates with the service_role_key from vault.
--
-- Idempotent: unschedule any pre-existing job of the same name first so a
-- re-apply doesn't error on the UNIQUE(jobname) constraint.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'invoke-cron-rituals') THEN
    PERFORM cron.unschedule('invoke-cron-rituals');
  END IF;
END
$$;

SELECT cron.schedule(
  'invoke-cron-rituals',                -- unique job name
  '*/15 * * * *',                       -- every 15 minutes
  $$
  SELECT net.http_post(
    url    := 'https://pgzailvadrtccrtnlspm.supabase.co/functions/v1/cron-rituals',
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
