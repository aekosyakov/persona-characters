-- Live status system for character liveness indicators on home feed

-- Current live status per character (rotated periodically)
CREATE TABLE IF NOT EXISTS character_live_status (
  character_id TEXT REFERENCES characters(id) ON DELETE CASCADE PRIMARY KEY,
  status_text TEXT NOT NULL,
  status_type TEXT NOT NULL CHECK (status_type IN ('typing','active','thinking','away','waiting')),
  updated_at TIMESTAMPTZ DEFAULT now()
);

-- RLS: public read, service_role write
ALTER TABLE character_live_status ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Anyone can read live status"
  ON character_live_status FOR SELECT
  USING (true);

CREATE POLICY "Service role can manage live status"
  ON character_live_status FOR ALL
  USING (auth.role() = 'service_role');

-- Pool of possible statuses per character (picked from randomly during rotation)
CREATE TABLE IF NOT EXISTS character_status_pool (
  id SERIAL PRIMARY KEY,
  character_id TEXT REFERENCES characters(id) ON DELETE CASCADE,
  status_text TEXT NOT NULL,
  status_type TEXT NOT NULL CHECK (status_type IN ('typing','active','thinking','away','waiting'))
);

ALTER TABLE character_status_pool ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Anyone can read status pool"
  ON character_status_pool FOR SELECT
  USING (true);

CREATE POLICY "Service role can manage status pool"
  ON character_status_pool FOR ALL
  USING (auth.role() = 'service_role');

CREATE INDEX IF NOT EXISTS idx_status_pool_character ON character_status_pool(character_id);
