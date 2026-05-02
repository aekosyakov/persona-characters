-- 00139_profiles_avatar_url.sql
--
-- Fixes pre-existing 400 errors in home-feed and community-feed edge
-- functions that select profiles.avatar_url for the "trending creators"
-- enrichment block (home-feed/index.ts:268, community-feed/index.ts:188).
-- The column was referenced by edge function code but never defined on
-- the profiles table.
--
-- Nullable; existing rows get NULL. UGC creators may populate it later
-- via a future profile-edit path; until then the edge functions render
-- "Anonymous" for the avatar slot, which is the existing fallback.

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS avatar_url text NULL;
