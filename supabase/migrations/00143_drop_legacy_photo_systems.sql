-- 00143_drop_legacy_photo_systems.sql
--
-- Drop the obsolete monthly image cap + booster systems. Replaced by
-- photo_credits_ledger (00141) + data migration (00142). Run AFTER
-- chat-stream and generate-photo have been redeployed and verified
-- on the new credit-based path.
--
-- The four RPCs and two tables below have no callers in the codebase
-- after 00141/00142 + the photo_pipeline / quota_service / photo_gen_job
-- edits in commit 1dd7a28. Drop functions BEFORE tables (functions
-- reference the tables).

DROP FUNCTION IF EXISTS public.claim_monthly_image(uuid, int);
DROP FUNCTION IF EXISTS public.get_monthly_image_usage(uuid);
DROP FUNCTION IF EXISTS public.claim_pack_photo(uuid);
DROP FUNCTION IF EXISTS public.claim_booster_image(uuid);

DROP TABLE IF EXISTS public.monthly_image_usage;
DROP TABLE IF EXISTS public.image_boosters;
