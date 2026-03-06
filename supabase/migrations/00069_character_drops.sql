-- Character drops: themed batches of characters released together
CREATE TABLE IF NOT EXISTS character_drops (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  theme TEXT,
  dropped_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  new_badge_until TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '14 days')
);

CREATE TABLE IF NOT EXISTS character_drop_members (
  drop_id UUID NOT NULL REFERENCES character_drops(id) ON DELETE CASCADE,
  character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  PRIMARY KEY (drop_id, character_id)
);

-- Index for quickly finding active "New" characters
CREATE INDEX IF NOT EXISTS idx_drops_badge_until ON character_drops(new_badge_until)
  WHERE new_badge_until > NOW();
