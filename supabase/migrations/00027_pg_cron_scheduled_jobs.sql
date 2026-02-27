-- 00027_pg_cron_scheduled_jobs.sql
-- Set up pg_cron + pg_net to automatically invoke Edge Functions on a schedule.
--
-- Two scheduled jobs:
--   1. scheduled-messages  — every 15 minutes (proactive character messages)
--   2. generate-diary-entry — daily at 03:00 UTC (batch diary generation for premium users)
--
-- Both use service-role auth to invoke Edge Functions in batch mode.
-- The service_role_key is read from vault.secrets at runtime.

-- =============================================================================
-- 1. Enable required extensions
-- =============================================================================

-- pg_cron: allows scheduling recurring SQL statements (cron jobs) inside Postgres.
-- On Supabase hosted, pg_cron runs in the postgres database automatically.
CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;

-- pg_net: allows making async HTTP requests from within Postgres (used by cron
-- jobs to call Edge Functions via net.http_post).
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

-- =============================================================================
-- 2. Store the service role key in Vault
--    Run this ONCE manually via Supabase Dashboard > SQL Editor (or via CLI):
--
--    SELECT vault.create_secret(
--      'YOUR_SERVICE_ROLE_KEY_HERE',
--      'service_role_key',
--      'Service role key for pg_cron Edge Function calls'
--    );
--
--    The migration below references this secret by name. If the secret does
--    not exist yet, the cron jobs will fail silently until it is created.
-- =============================================================================

-- =============================================================================
-- 3. Cron job: scheduled-messages (every 15 minutes)
--    Calls the scheduled-messages Edge Function which sends proactive
--    spontaneous messages to eligible user+character pairs.
-- =============================================================================

SELECT cron.schedule(
  'invoke-scheduled-messages',        -- unique job name
  '*/15 * * * *',                     -- every 15 minutes
  $$
  SELECT net.http_post(
    url    := 'https://pgzailvadrtccrtnlspm.supabase.co/functions/v1/scheduled-messages',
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

-- =============================================================================
-- 4. Cron job: generate-diary-entry (daily at 03:00 UTC)
--    Calls the generate-diary-entry Edge Function in batch mode, which finds
--    all eligible premium user+character pairs and generates diary entries.
--    03:00 UTC is chosen to run during low-traffic hours.
-- =============================================================================

SELECT cron.schedule(
  'invoke-generate-diary-entry',      -- unique job name
  '0 3 * * *',                        -- daily at 03:00 UTC
  $$
  SELECT net.http_post(
    url    := 'https://pgzailvadrtccrtnlspm.supabase.co/functions/v1/generate-diary-entry',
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

-- =============================================================================
-- 5. Verify: list all scheduled cron jobs
--    After applying this migration, run the following to confirm:
--
--    SELECT jobid, jobname, schedule, command FROM cron.job;
--
--    Expected output:
--      invoke-scheduled-messages    | */15 * * * * | SELECT net.http_post(...)
--      invoke-generate-diary-entry  | 0 3 * * *    | SELECT net.http_post(...)
-- =============================================================================
