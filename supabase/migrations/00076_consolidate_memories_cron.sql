-- 00076_consolidate_memories_cron.sql
-- Schedule daily memory consolidation at 04:00 UTC.
-- Merges near-duplicate memories, removes stale ephemeral emotions,
-- and enforces tier-based capacity limits.

SELECT cron.schedule(
  'invoke-consolidate-memories',        -- unique job name
  '0 4 * * *',                          -- daily at 04:00 UTC
  $$
  SELECT net.http_post(
    url    := 'https://pgzailvadrtccrtnlspm.supabase.co/functions/v1/consolidate-memories',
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
