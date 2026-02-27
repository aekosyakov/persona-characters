-- 00028_character_photos.sql
-- Character photo manifest: metadata index for pre-generated character photos
-- stored in Supabase Storage. Referenced by scheduled-messages (photo_tag),
-- spontaneous photo sends, and Flutter gallery display.

-- =============================================================================
-- 1. character_photos — photo inventory per character
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.character_photos (
  id                uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  character_id      text NOT NULL REFERENCES public.characters(id),
  storage_path      text NOT NULL,
  content_tier      text DEFAULT 'sfw' CHECK (content_tier IN ('sfw', 'flirty', 'intimate')),
  tags              jsonb DEFAULT '{}'::jsonb,
  relationship_type text,
  min_level         integer DEFAULT 1,
  is_active         boolean DEFAULT true,
  created_at        timestamptz DEFAULT now()
);

-- =============================================================================
-- 2. Indexes for efficient lookups
-- =============================================================================

-- Primary query path: Edge Functions selecting eligible photos for a character
CREATE INDEX idx_cp_char_tier_active
  ON public.character_photos(character_id, content_tier, is_active);

-- Level-based filtering: unlock gallery photos as relationship progresses
CREATE INDEX idx_cp_char_level
  ON public.character_photos(character_id, min_level);

-- =============================================================================
-- 3. RLS — public read (service_role bypasses for writes)
-- =============================================================================

ALTER TABLE public.character_photos ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Character photos are publicly readable"
  ON public.character_photos
  FOR SELECT
  USING (true);
