-- 00026_character_diary.sql
-- Character diary: AI-generated relationship diary entries from character's POV.
-- Premium-only feature. Auto-generated every 3-5 days or after significant conversations.

-- =============================================================================
-- 1. character_diary_entries — stores diary entries per user+character
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.character_diary_entries (
  id              uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id         uuid REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
  character_id    text NOT NULL,
  entry_text      text NOT NULL,
  entry_date      date NOT NULL DEFAULT CURRENT_DATE,
  day_number      int,                -- "Day 23 with Alex"
  generated_from  jsonb,              -- { memory_ids: [...], message_count: N }
  created_at      timestamptz DEFAULT now()
);

CREATE INDEX idx_diary_user_char_date
  ON public.character_diary_entries(user_id, character_id, entry_date DESC);

ALTER TABLE public.character_diary_entries ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users read own diary entries"
  ON public.character_diary_entries
  FOR SELECT USING (auth.uid() = user_id);

-- =============================================================================
-- 2. Track last diary generation per user+character on relationship_levels
-- =============================================================================

DO $$ BEGIN
  ALTER TABLE public.relationship_levels ADD COLUMN last_diary_at timestamptz;
EXCEPTION WHEN duplicate_column THEN NULL;
END $$;
