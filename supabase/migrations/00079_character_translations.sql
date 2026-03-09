-- Add translations JSONB column to characters and character_secrets.
-- Structure: { "ru": { "tagline": "...", "occupation": "...", ... }, "es": { ... } }
-- The app reads translations[locale] and falls back to the English column if missing.

ALTER TABLE public.characters
  ADD COLUMN IF NOT EXISTS translations jsonb DEFAULT '{}'::jsonb;

ALTER TABLE public.character_secrets
  ADD COLUMN IF NOT EXISTS translations jsonb DEFAULT '{}'::jsonb;

COMMENT ON COLUMN public.characters.translations IS
  'Per-language translations of user-facing content. Keys are ISO 639-1 codes (ru, es, etc.). Values mirror column structure.';

COMMENT ON COLUMN public.character_secrets.translations IS
  'Per-language translations of depth_label and content. Keys are ISO 639-1 codes.';
