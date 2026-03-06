-- Primary Companion System v2
-- Adds primary character assignment, proactive message logging, and companion history

-- 1. Profile additions for primary companion
ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS primary_character_id TEXT REFERENCES characters(id),
  ADD COLUMN IF NOT EXISTS last_active_character_id TEXT REFERENCES characters(id),
  ADD COLUMN IF NOT EXISTS primary_assigned_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS primary_prompt_dismissals INT NOT NULL DEFAULT 0;

-- 2. Primary companion assignment log (analytics + audit trail)
CREATE TABLE IF NOT EXISTS primary_companion_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  character_id TEXT NOT NULL REFERENCES characters(id),
  action TEXT NOT NULL CHECK (action IN ('assigned', 'switched', 'removed')),
  source TEXT NOT NULL CHECK (source IN ('level5_prompt', 'profile_manual')),
  previous_character_id TEXT REFERENCES characters(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_primary_companion_log_user
  ON primary_companion_log(user_id, created_at DESC);

-- RLS: users can only read their own logs
ALTER TABLE primary_companion_log ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can read own primary companion log"
  ON primary_companion_log FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "Users can insert own primary companion log"
  ON primary_companion_log FOR INSERT
  WITH CHECK (auth.uid() = user_id);

-- 3. Proactive message log (rate limiting & dedup)
CREATE TABLE IF NOT EXISTS proactive_message_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  character_id TEXT NOT NULL REFERENCES characters(id),
  integration_type TEXT NOT NULL CHECK (integration_type IN ('music', 'calendar', 'steam', 'tv', 'achievement', 'checkin')),
  data_key TEXT, -- e.g. 'song:ultraviolet', 'event:pitch', 'ach:fectors'
  sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_proactive_log_user_day
  ON proactive_message_log(user_id, sent_at);
CREATE INDEX IF NOT EXISTS idx_proactive_log_dedup
  ON proactive_message_log(user_id, integration_type, data_key);

-- RLS: users can read their own proactive logs
ALTER TABLE proactive_message_log ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can read own proactive message log"
  ON proactive_message_log FOR SELECT
  USING (auth.uid() = user_id);

-- Service role can insert (edge functions handle proactive sending)
CREATE POLICY "Service role can insert proactive message log"
  ON proactive_message_log FOR INSERT
  WITH CHECK (true);

-- 4. RPC: Assign primary companion (atomic update + logging)
CREATE OR REPLACE FUNCTION assign_primary_companion(
  p_character_id TEXT,
  p_source TEXT DEFAULT 'profile_manual'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_previous TEXT;
  v_level INT;
  v_action TEXT;
BEGIN
  -- Check character exists
  IF NOT EXISTS (SELECT 1 FROM characters WHERE id = p_character_id) THEN
    RAISE EXCEPTION 'Character not found: %', p_character_id;
  END IF;

  -- Check relationship level >= 5
  SELECT level INTO v_level
  FROM relationship_levels
  WHERE user_id = v_user_id AND character_id = p_character_id;

  IF v_level IS NULL OR v_level < 5 THEN
    RAISE EXCEPTION 'Character must be level 5+ to assign as primary';
  END IF;

  -- Get current primary
  SELECT primary_character_id INTO v_previous
  FROM profiles WHERE id = v_user_id;

  -- Determine action
  IF v_previous IS NULL THEN
    v_action := 'assigned';
  ELSE
    v_action := 'switched';
  END IF;

  -- Update profile
  UPDATE profiles
  SET primary_character_id = p_character_id,
      primary_assigned_at = NOW()
  WHERE id = v_user_id;

  -- Log the assignment
  INSERT INTO primary_companion_log (user_id, character_id, action, source, previous_character_id)
  VALUES (v_user_id, p_character_id, v_action, p_source, v_previous);

  RETURN jsonb_build_object(
    'character_id', p_character_id,
    'action', v_action,
    'previous_character_id', v_previous
  );
END;
$$;

-- 5. RPC: Remove primary companion
CREATE OR REPLACE FUNCTION remove_primary_companion()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_previous TEXT;
BEGIN
  SELECT primary_character_id INTO v_previous
  FROM profiles WHERE id = v_user_id;

  IF v_previous IS NULL THEN
    RETURN jsonb_build_object('removed', false, 'reason', 'no_primary_set');
  END IF;

  UPDATE profiles
  SET primary_character_id = NULL,
      primary_assigned_at = NULL
  WHERE id = v_user_id;

  INSERT INTO primary_companion_log (user_id, character_id, action, source, previous_character_id)
  VALUES (v_user_id, v_previous, 'removed', 'profile_manual', v_previous);

  RETURN jsonb_build_object('removed', true, 'previous_character_id', v_previous);
END;
$$;

-- 6. RPC: Dismiss primary prompt (increment counter)
CREATE OR REPLACE FUNCTION dismiss_primary_prompt()
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count INT;
BEGIN
  UPDATE profiles
  SET primary_prompt_dismissals = primary_prompt_dismissals + 1
  WHERE id = auth.uid()
  RETURNING primary_prompt_dismissals INTO v_count;

  RETURN v_count;
END;
$$;

-- 7. RPC: Get primary companion info (used by Flutter app)
CREATE OR REPLACE FUNCTION get_primary_companion_info()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_result JSONB;
BEGIN
  SELECT jsonb_build_object(
    'primary_character_id', p.primary_character_id,
    'last_active_character_id', p.last_active_character_id,
    'primary_assigned_at', p.primary_assigned_at,
    'primary_prompt_dismissals', p.primary_prompt_dismissals
  ) INTO v_result
  FROM profiles p
  WHERE p.id = v_user_id;

  RETURN COALESCE(v_result, '{}'::jsonb);
END;
$$;
