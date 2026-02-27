-- 00017_content_tier_and_photo_config.sql
-- Content tier kill switch, photo frequency config, and messages metadata column

-- =============================================================================
-- Step 1: content_tier_config — remote kill switch per platform
-- Controls the maximum content tier allowed on each platform (e.g. App Store).
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.content_tier_config (
  platform    text PRIMARY KEY CHECK (platform IN ('ios', 'android', 'web')),
  max_tier    text NOT NULL DEFAULT 'intimate' CHECK (max_tier IN ('sfw', 'flirty', 'intimate', 'explicit')),
  updated_at  timestamptz DEFAULT now()
);

-- Seed default rows
INSERT INTO public.content_tier_config (platform, max_tier)
VALUES
  ('ios',     'intimate'),
  ('android', 'intimate'),
  ('web',     'intimate')
ON CONFLICT (platform) DO NOTHING;

-- RLS
ALTER TABLE public.content_tier_config ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Authenticated users can read content tier config"
  ON public.content_tier_config
  FOR SELECT
  USING (auth.role() = 'authenticated');

-- Admin-only update (service_role bypasses RLS, so no explicit UPDATE policy needed).
-- No INSERT/UPDATE/DELETE policies for authenticated users — only service_role can modify.

-- =============================================================================
-- Step 2: photo_frequency_config — spontaneous photo rates per subscription tier
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.photo_frequency_config (
  subscription_tier  text PRIMARY KEY CHECK (subscription_tier IN ('free', 'plus', 'unlimited')),
  photos_per_week    integer NOT NULL DEFAULT 3
);

-- Seed default rows
INSERT INTO public.photo_frequency_config (subscription_tier, photos_per_week)
VALUES
  ('free',      3),
  ('plus',      7),
  ('unlimited', 7)
ON CONFLICT (subscription_tier) DO NOTHING;

-- RLS
ALTER TABLE public.photo_frequency_config ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Authenticated users can read photo frequency config"
  ON public.photo_frequency_config
  FOR SELECT
  USING (auth.role() = 'authenticated');

-- No INSERT/UPDATE/DELETE policies for authenticated users — only service_role can modify.

-- =============================================================================
-- Step 3: Add metadata jsonb column to messages
-- Stores structured data like {"type": "photo", "image_id": "sofia_romance_tier2_01"}
-- =============================================================================

DO $$ BEGIN
  ALTER TABLE public.messages ADD COLUMN metadata jsonb;
EXCEPTION
  WHEN duplicate_column THEN NULL;
END $$;
