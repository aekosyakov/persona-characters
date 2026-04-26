-- Weekly challenges system for home feed engagement

CREATE TABLE IF NOT EXISTS weekly_challenges (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  character_id TEXT REFERENCES characters(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  challenge_type TEXT NOT NULL CHECK (challenge_type IN ('riddle','trivia','creative','conversation')),
  clues JSONB DEFAULT '[]'::jsonb,
  answer TEXT,
  xp_reward INT DEFAULT 50,
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now()
);

ALTER TABLE weekly_challenges ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Anyone can read active challenges"
  ON weekly_challenges FOR SELECT
  USING (now() BETWEEN starts_at AND ends_at);

CREATE POLICY "Service role can manage challenges"
  ON weekly_challenges FOR ALL
  USING (auth.role() = 'service_role');

CREATE INDEX IF NOT EXISTS idx_weekly_challenges_active
  ON weekly_challenges(starts_at, ends_at);

-- Track user participation in challenges
CREATE TABLE IF NOT EXISTS challenge_participation (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  challenge_id UUID REFERENCES weekly_challenges(id) ON DELETE CASCADE,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  answered_at TIMESTAMPTZ DEFAULT now(),
  answer_text TEXT,
  is_correct BOOLEAN DEFAULT false,
  xp_awarded INT DEFAULT 0,
  UNIQUE(challenge_id, user_id)
);

ALTER TABLE challenge_participation ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can read own participation"
  ON challenge_participation FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "Users can submit answers"
  ON challenge_participation FOR INSERT
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Service role can manage participation"
  ON challenge_participation FOR ALL
  USING (auth.role() = 'service_role');

CREATE INDEX IF NOT EXISTS idx_challenge_participation_user
  ON challenge_participation(user_id, challenge_id);
