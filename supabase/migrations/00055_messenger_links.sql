-- 00055_messenger_links.sql
-- Link messenger accounts (Telegram, WhatsApp) to Persona user accounts.
-- One user can have multiple messenger links (one per platform).

CREATE TABLE public.messenger_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  platform text NOT NULL,           -- 'telegram' | 'whatsapp'
  platform_user_id text NOT NULL,   -- Telegram user ID / WhatsApp phone number
  platform_username text,           -- @username (Telegram) / display name
  active_character_id text REFERENCES public.characters(id),
  linked_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(platform, platform_user_id)
);

CREATE INDEX idx_messenger_links_platform_user
  ON public.messenger_links(platform, platform_user_id);

CREATE INDEX idx_messenger_links_user_id
  ON public.messenger_links(user_id);

ALTER TABLE public.messenger_links ENABLE ROW LEVEL SECURITY;

-- Users can only see and manage their own messenger links
CREATE POLICY "Users manage own messenger links"
  ON public.messenger_links FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);
