-- 00090_ugc_character_columns.sql
-- Add UGC (User-Generated Content) support columns to the characters table.
-- All columns are nullable or have DEFAULT values — safe for existing curated rows.

ALTER TABLE public.characters
  ADD COLUMN IF NOT EXISTS source TEXT DEFAULT 'curated'
    CHECK (source IN ('curated', 'ugc')),
  ADD COLUMN IF NOT EXISTS creator_id UUID
    REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS is_public BOOLEAN DEFAULT false,
  ADD COLUMN IF NOT EXISTS is_orphaned BOOLEAN DEFAULT false,
  ADD COLUMN IF NOT EXISTS moderation_status TEXT DEFAULT 'approved'
    CHECK (moderation_status IN ('pending', 'approved', 'rejected', 'flagged')),
  ADD COLUMN IF NOT EXISTS popularity_score FLOAT DEFAULT 0,
  ADD COLUMN IF NOT EXISTS followers_count INT DEFAULT 0,
  ADD COLUMN IF NOT EXISTS publish_eligible_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS generation_style TEXT,
  ADD COLUMN IF NOT EXISTS ugc_params JSONB;

-- Backfill existing curated characters to ensure source is never NULL
UPDATE public.characters SET source = 'curated' WHERE source IS NULL;
