-- 00040_character_secrets.sql
-- Secrets system: pre-written lore/confession texts that unlock at relationship levels

-- Reference data table (like gallery_photo_levels)
CREATE TABLE public.character_secrets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  character_id text NOT NULL,
  secret_number int NOT NULL CHECK (secret_number BETWEEN 1 AND 8),
  unlock_level int NOT NULL,
  depth_label text NOT NULL,
  content text NOT NULL,
  UNIQUE(character_id, secret_number)
);
CREATE INDEX idx_character_secrets_unlock
  ON public.character_secrets (character_id, unlock_level);
ALTER TABLE public.character_secrets ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Authenticated users can read secrets"
  ON public.character_secrets FOR SELECT
  USING (auth.role() = 'authenticated');

-- Per-user tracking table (like pending_photo_deliveries)
CREATE TABLE public.secret_unlocks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  character_id text NOT NULL,
  secret_number int NOT NULL,
  unlocked_at timestamptz NOT NULL DEFAULT now(),
  delivered boolean NOT NULL DEFAULT false,
  delivered_at timestamptz,
  delivery_message_id uuid REFERENCES public.messages(id),
  viewed boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(user_id, character_id, secret_number)
);
CREATE INDEX idx_secret_unlocks_undelivered
  ON public.secret_unlocks (user_id, delivered) WHERE delivered = false;
ALTER TABLE public.secret_unlocks ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users read own secret unlocks"
  ON public.secret_unlocks FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY "Users update viewed on own secret unlocks"
  ON public.secret_unlocks FOR UPDATE
  USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
