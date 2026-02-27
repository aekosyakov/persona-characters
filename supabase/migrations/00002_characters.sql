-- 00002_characters.sql
-- Character definitions table

CREATE TABLE IF NOT EXISTS public.characters (
  id                  text PRIMARY KEY,
  name                text NOT NULL,
  age                 int,
  occupation          text,
  tagline             text,
  compatibility_hint  text,
  voice_style         text,
  backstory           text,
  system_prompt       text,
  tags                text[],
  content_rating      text DEFAULT 'sfw',
  gender              text,
  color_primary       text,
  avatar_url          text,
  avatar_hd_url       text,
  profile_header_url  text,
  chat_avatar_url     text,
  paywall_avatar_url  text,
  levelup_avatar_url  text,
  scenarios           jsonb DEFAULT '[]'::jsonb,
  milestones          jsonb DEFAULT '[]'::jsonb,
  knowledge_facts     jsonb DEFAULT '[]'::jsonb,
  created_at          timestamptz DEFAULT now()
);

-- RLS: public read, no user writes (service role only)
ALTER TABLE public.characters ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Characters are publicly readable"
  ON public.characters
  FOR SELECT
  USING (true);
