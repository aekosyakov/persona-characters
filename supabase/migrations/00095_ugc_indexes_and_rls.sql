-- 00095_ugc_indexes_and_rls.sql
-- Indexes, RLS policies, RPCs, and convenience view for UGC characters.

-- ============================================================
-- 1. Partial indexes for efficient UGC queries
-- ============================================================

-- Community feed: public + approved UGC, sorted by popularity
CREATE INDEX IF NOT EXISTS idx_characters_community_feed
  ON public.characters (popularity_score DESC)
  WHERE source = 'ugc' AND is_public = true AND moderation_status = 'approved';

-- Creator's own characters
CREATE INDEX IF NOT EXISTS idx_characters_creator
  ON public.characters (creator_id)
  WHERE source = 'ugc';

-- Trending across all public characters
CREATE INDEX IF NOT EXISTS idx_characters_trending
  ON public.characters (popularity_score DESC)
  WHERE is_public = true AND moderation_status = 'approved';

-- ============================================================
-- 2. Replace characters RLS: curated visible to all,
--    UGC visible if (public+approved) OR creator = current user.
--    Includes source IS NULL fallback for safety.
-- ============================================================

-- Drop the original open policy from 00002
DROP POLICY IF EXISTS "Characters are publicly readable" ON public.characters;

-- New SELECT policy covering both curated and UGC
CREATE POLICY "characters_select" ON public.characters FOR SELECT USING (
  source = 'curated'
  OR source IS NULL  -- fallback for any rows not yet backfilled
  OR (source = 'ugc' AND is_public = true AND moderation_status = 'approved')
  OR (source = 'ugc' AND creator_id = auth.uid())
);

-- UGC creators can insert their own characters
CREATE POLICY "characters_insert_ugc" ON public.characters FOR INSERT
  WITH CHECK (
    source = 'ugc' AND creator_id = auth.uid()
  );

-- UGC creators can update their own characters (limited fields enforced at app level)
CREATE POLICY "characters_update_ugc" ON public.characters FOR UPDATE
  USING (source = 'ugc' AND creator_id = auth.uid())
  WITH CHECK (source = 'ugc' AND creator_id = auth.uid());

-- ============================================================
-- 3. RPCs for UGC operations
-- ============================================================

-- Count user's UGC characters (for tier limit checks)
CREATE OR REPLACE FUNCTION public.count_user_ugc_characters(p_user_id UUID)
RETURNS INT
LANGUAGE sql
SECURITY DEFINER
STABLE
AS $$
  SELECT COUNT(*)::INT
  FROM public.characters
  WHERE creator_id = p_user_id AND source = 'ugc';
$$;

-- Check avatar generation rate limit (max 5 jobs per user per day)
CREATE OR REPLACE FUNCTION public.check_avatar_gen_rate(p_user_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
STABLE
AS $$
  SELECT COUNT(*) < 5
  FROM public.character_generation_jobs
  WHERE user_id = p_user_id
    AND created_at > NOW() - INTERVAL '1 day';
$$;

-- Check if user is eligible to publish (account age >= 7 days OR >= 50 messages)
CREATE OR REPLACE FUNCTION public.check_publish_eligible(p_user_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
AS $$
DECLARE
  v_age_eligible BOOLEAN;
  v_activity_eligible BOOLEAN;
BEGIN
  -- Check account age
  SELECT (created_at + INTERVAL '7 days') <= NOW()
  INTO v_age_eligible
  FROM auth.users
  WHERE id = p_user_id;

  IF v_age_eligible THEN
    RETURN true;
  END IF;

  -- Check message count
  SELECT COUNT(*) >= 50
  INTO v_activity_eligible
  FROM public.messages m
  JOIN public.conversations c ON c.id = m.conversation_id
  WHERE c.user_id = p_user_id AND m.role = 'user';

  RETURN COALESCE(v_activity_eligible, false);
END;
$$;

-- ============================================================
-- 4. Convenience view for public characters
-- ============================================================

CREATE OR REPLACE VIEW public.public_characters AS
  SELECT *
  FROM public.characters
  WHERE source = 'curated'
     OR (source = 'ugc' AND is_public = true AND moderation_status = 'approved');
