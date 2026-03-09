-- Add notified flag to character_quests so chat-stream can detect
-- recently completed quests and show the completion toast to the user.
-- generate-guidance marks quests as completed (fire-and-forget),
-- and chat-stream picks up unnotified completions on the next message.

ALTER TABLE public.character_quests
  ADD COLUMN IF NOT EXISTS notified boolean NOT NULL DEFAULT false;

-- Fast lookup for unnotified completed quests
CREATE INDEX IF NOT EXISTS idx_character_quests_unnotified
  ON public.character_quests (user_id, character_id)
  WHERE status = 'completed' AND notified = false;
