-- Memory System V1: pin / archive / usage tracking columns + partial indexes.
-- Defaults: pinned=false, used_count=0, archived_at/last_used_at NULL.
-- No data backfill here — Task H handles grandfathering existing rows.

ALTER TABLE character_memories
  ADD COLUMN IF NOT EXISTS pinned        boolean     NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS archived_at   timestamptz NULL,
  ADD COLUMN IF NOT EXISTS last_used_at  timestamptz NULL,
  ADD COLUMN IF NOT EXISTS used_count    integer     NOT NULL DEFAULT 0;

-- Active (non-archived) memories per user×character
CREATE INDEX IF NOT EXISTS idx_memories_user_char_active
  ON character_memories (user_id, character_id)
  WHERE archived_at IS NULL;

-- Pinned + active memories per user×character (for fast pinned-slot lookups)
CREATE INDEX IF NOT EXISTS idx_memories_user_char_pinned
  ON character_memories (user_id, character_id)
  WHERE pinned = true AND archived_at IS NULL;
