-- User integrations table: stores context data from connected services
-- (Apple Music, Spotify, Calendar, Health, etc.)
-- Client pushes data via Supabase upsert; edge functions read at chat time.

CREATE TABLE user_integrations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  integration_type text NOT NULL,  -- 'apple_music', 'spotify', 'calendar', 'health', 'location'
  enabled boolean NOT NULL DEFAULT true,
  context_data jsonb NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(user_id, integration_type)
);

ALTER TABLE user_integrations ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users manage own integrations"
  ON user_integrations FOR ALL
  USING (auth.uid() = user_id);

CREATE INDEX idx_user_integrations_user
  ON user_integrations(user_id) WHERE enabled = true;
