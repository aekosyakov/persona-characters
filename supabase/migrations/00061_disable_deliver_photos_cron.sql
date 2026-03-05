-- 00061_disable_deliver_photos_cron.sql
-- Disable the deliver-photos cron job. Gallery photos are now only unlocked
-- in the gallery (blur/tap-to-unlock). On-demand selfies replace cron delivery.

DO $$
DECLARE
  v_jobid bigint;
BEGIN
  SELECT jobid INTO v_jobid
  FROM cron.job
  WHERE command LIKE '%deliver-photos%'
  LIMIT 1;

  IF v_jobid IS NOT NULL THEN
    PERFORM cron.unschedule(v_jobid);
    RAISE NOTICE 'Unscheduled deliver-photos cron job %', v_jobid;
  ELSE
    RAISE NOTICE 'deliver-photos cron job not found (already removed)';
  END IF;
END $$;
