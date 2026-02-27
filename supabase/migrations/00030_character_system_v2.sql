-- 00030_character_system_v2.sql
-- Character System V2: structured character data + AI-based quests
--
-- Adds rich structured JSONB columns to characters table
-- Creates character_quests table for AI-generated persistent quests
-- Adds quest_skips tracking to daily_usage

-- ============================================================
-- 1. New columns on characters table
-- ============================================================

ALTER TABLE public.characters
  ADD COLUMN IF NOT EXISTS character_type text DEFAULT 'modern_realistic',
  ADD COLUMN IF NOT EXISTS sort_order int DEFAULT 0,
  ADD COLUMN IF NOT EXISTS available_relationship_types text[] DEFAULT '{friend,romantic,mentor}',
  ADD COLUMN IF NOT EXISTS personality jsonb,
  ADD COLUMN IF NOT EXISTS dna jsonb,
  ADD COLUMN IF NOT EXISTS backstory_data jsonb,
  ADD COLUMN IF NOT EXISTS life_details jsonb,
  ADD COLUMN IF NOT EXISTS emotional_profile jsonb,
  ADD COLUMN IF NOT EXISTS knowledge jsonb DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS system_prompt_fragments jsonb,
  ADD COLUMN IF NOT EXISTS visual_identity jsonb;

-- ============================================================
-- 2. character_quests table (AI-generated persistent quests)
-- ============================================================

CREATE TABLE IF NOT EXISTS public.character_quests (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  character_id text NOT NULL,
  relationship_type text NOT NULL DEFAULT 'friend',
  quest_id text NOT NULL,
  quest_title text NOT NULL,
  quest_description text NOT NULL,
  quest_category text NOT NULL
    CHECK (quest_category IN ('discover', 'share', 'explore', 'challenge', 'emotional')),
  completion_signal text NOT NULL DEFAULT '',
  bonus_xp int NOT NULL DEFAULT 5,
  difficulty text NOT NULL DEFAULT 'easy'
    CHECK (difficulty IN ('easy', 'medium', 'deep')),
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'completed', 'skipped')),
  assigned_at timestamptz DEFAULT now(),
  completed_at timestamptz,
  created_at timestamptz DEFAULT now()
);

ALTER TABLE public.character_quests ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users manage own quests"
  ON public.character_quests
  FOR ALL USING (auth.uid() = user_id);

-- Enforce: max 1 active quest per user + character
CREATE UNIQUE INDEX IF NOT EXISTS idx_character_quests_one_active
  ON public.character_quests (user_id, character_id)
  WHERE status = 'active';

-- Fast lookup
CREATE INDEX IF NOT EXISTS idx_character_quests_lookup
  ON public.character_quests (user_id, character_id, status);

-- ============================================================
-- 3. Quest skip tracking in daily_usage
-- ============================================================

ALTER TABLE public.daily_usage
  ADD COLUMN IF NOT EXISTS quest_skips int DEFAULT 0;
