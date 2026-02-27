-- 00004_relationships_memories.sql
-- Relationship levels, character memories, and conversation summaries

-- Relationship Levels
CREATE TABLE IF NOT EXISTS public.relationship_levels (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  character_id    text REFERENCES public.characters(id),
  level           int DEFAULT 1,
  xp              int DEFAULT 0,
  relationship_type text DEFAULT 'friend',
  streak_days     int DEFAULT 0,
  last_interaction_at timestamptz,
  UNIQUE (user_id, character_id)
);

-- Character Memories
CREATE TABLE IF NOT EXISTS public.character_memories (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  character_id  text REFERENCES public.characters(id),
  memory_type   text CHECK (memory_type IN ('fact', 'preference', 'event', 'emotion')),
  content       text NOT NULL,
  importance    int DEFAULT 5 CHECK (importance >= 1 AND importance <= 10),
  created_at    timestamptz DEFAULT now()
);

-- Conversation Summaries
CREATE TABLE IF NOT EXISTS public.conversation_summaries (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid REFERENCES public.conversations(id) ON DELETE CASCADE,
  user_id         uuid REFERENCES auth.users(id),
  character_id    text REFERENCES public.characters(id),
  summary         text,
  key_topics      text[],
  emotional_tone  text,
  created_at      timestamptz DEFAULT now()
);

-- RLS: Relationship Levels
ALTER TABLE public.relationship_levels ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can read their own relationship levels"
  ON public.relationship_levels
  FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "Users can insert their own relationship levels"
  ON public.relationship_levels
  FOR INSERT
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can update their own relationship levels"
  ON public.relationship_levels
  FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- RLS: Character Memories
ALTER TABLE public.character_memories ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can read their own memories"
  ON public.character_memories
  FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "Users can insert their own memories"
  ON public.character_memories
  FOR INSERT
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can update their own memories"
  ON public.character_memories
  FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can delete their own memories"
  ON public.character_memories
  FOR DELETE
  USING (auth.uid() = user_id);

-- RLS: Conversation Summaries
ALTER TABLE public.conversation_summaries ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can read their own conversation summaries"
  ON public.conversation_summaries
  FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "Users can insert their own conversation summaries"
  ON public.conversation_summaries
  FOR INSERT
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can update their own conversation summaries"
  ON public.conversation_summaries
  FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);
