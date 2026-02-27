-- 00038_photo_delivery_system.sql
-- Between-session photo delivery: queued deliveries, photo lookup table,
-- and profile columns for timezone + activity tracking.

-- =============================================================================
-- 1. pending_photo_deliveries: photos queued on level-up, delivered between sessions
-- =============================================================================

CREATE TABLE public.pending_photo_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  character_id text NOT NULL,
  image_id text NOT NULL,
  relationship_type text NOT NULL,
  unlocked_at timestamptz NOT NULL DEFAULT now(),
  delivered boolean NOT NULL DEFAULT false,
  delivered_at timestamptz,
  delivery_message_id uuid REFERENCES public.messages(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_pending_photo_undelivered
  ON public.pending_photo_deliveries (user_id, delivered)
  WHERE delivered = false;

ALTER TABLE public.pending_photo_deliveries ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users read own deliveries"
  ON public.pending_photo_deliveries FOR SELECT
  USING (auth.uid() = user_id);

-- =============================================================================
-- 2. gallery_photo_levels: flat lookup table for which images unlock at which level.
--    Seeded from gallery_manifest.json files. Queried by chat-stream on level-up.
-- =============================================================================

CREATE TABLE public.gallery_photo_levels (
  character_id text NOT NULL,
  image_id text NOT NULL,
  relationship_type text NOT NULL,
  unlock_level int NOT NULL,
  delivery_message text, -- pre-generated caption for between-session delivery
  PRIMARY KEY (character_id, image_id)
);

-- Index for efficient lookup by character + level (used on every level-up)
CREATE INDEX idx_gallery_photo_levels_unlock
  ON public.gallery_photo_levels (character_id, unlock_level);

-- No RLS needed — this is reference data, read by service role from edge functions

-- =============================================================================
-- 3. Profile columns for delivery timing
-- =============================================================================

-- User's IANA timezone (e.g. 'America/New_York') for quiet hours calculation
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS timezone text DEFAULT 'UTC';

-- Last activity timestamp, updated on each chat message (for inactivity detection)
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS last_active_at timestamptz DEFAULT now();
