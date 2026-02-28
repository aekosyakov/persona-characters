-- Add level_hints JSONB column to characters table
-- Stores per-path level hints for non-milestone levels 1-25
-- Structure: {"romance": {"2": "hint", "4": "hint", ...}, "friendship": {...}, "mentor": {...}}

ALTER TABLE public.characters ADD COLUMN IF NOT EXISTS level_hints jsonb DEFAULT '{}';

COMMENT ON COLUMN public.characters.level_hints IS
  'Per-path level hints for non-milestone levels 1-25. Structure: {"romance": {"2": "hint", ...}, "friendship": {...}, "mentor": {...}}';
