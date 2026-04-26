-- 00087_streak_system.sql
--
-- Streak system: track daily conversation streaks per user+character.
-- streak_days already exists (migration 00004), adding best_streak_days
-- and timezone-aware update_streak RPC.

-- ── 1. Add best_streak_days column ───────────────────────────────────────────

ALTER TABLE public.relationship_levels
  ADD COLUMN IF NOT EXISTS best_streak_days int DEFAULT 0;

-- ── 2. Timezone-aware update_streak RPC ──────────────────────────────────────
-- Called by chat-stream after XP award. Uses user's timezone from profiles
-- to determine "today" in their local time.

CREATE OR REPLACE FUNCTION public.update_streak(
  p_user_id uuid,
  p_character_id text
)
RETURNS TABLE(streak_days int, best_streak_days int)
LANGUAGE plpgsql SECURITY DEFINER
AS $$
DECLARE
  v_tz text;
  v_last_interaction timestamptz;
  v_current_streak int;
  v_best_streak int;
  v_today date;
  v_last_date date;
BEGIN
  -- Get user timezone
  SELECT COALESCE(p.timezone, 'UTC')
  INTO v_tz
  FROM profiles p
  WHERE p.id = p_user_id;

  -- "Today" in user's local timezone
  v_today := (now() AT TIME ZONE v_tz)::date;

  -- Get current streak state
  SELECT rl.last_interaction_at, rl.streak_days, COALESCE(rl.best_streak_days, 0)
  INTO v_last_interaction, v_current_streak, v_best_streak
  FROM relationship_levels rl
  WHERE rl.user_id = p_user_id AND rl.character_id = p_character_id;

  IF NOT FOUND THEN
    RETURN QUERY SELECT 0, 0;
    RETURN;
  END IF;

  IF v_last_interaction IS NULL THEN
    -- First ever interaction
    v_current_streak := 1;
  ELSE
    -- Convert last interaction to user's local date
    v_last_date := (v_last_interaction AT TIME ZONE v_tz)::date;

    IF v_last_date = v_today THEN
      -- Already interacted today — no change
      RETURN QUERY SELECT v_current_streak, v_best_streak;
      RETURN;
    ELSIF v_last_date = v_today - 1 THEN
      -- Consecutive day — increment
      v_current_streak := v_current_streak + 1;
    ELSE
      -- Missed a day — reset
      v_current_streak := 1;
    END IF;
  END IF;

  -- Update best streak
  IF v_current_streak > v_best_streak THEN
    v_best_streak := v_current_streak;
  END IF;

  -- Persist
  UPDATE relationship_levels
  SET streak_days = v_current_streak,
      best_streak_days = v_best_streak
  WHERE user_id = p_user_id AND character_id = p_character_id;

  RETURN QUERY SELECT v_current_streak, v_best_streak;
END;
$$;

-- ── 3. Update get_companion_milestones to include streak ─────────────────────

CREATE OR REPLACE FUNCTION public.get_companion_milestones(p_character_id text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER STABLE
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_days_together int;
  v_message_count int;
  v_secrets_count int;
  v_first_conversation_at timestamptz;
  v_streak_days int;
  v_best_streak_days int;
  v_milestones jsonb := '[]'::jsonb;
  v_sent_keys text[];
BEGIN
  -- Get conversation stats
  SELECT
    COALESCE(extract(day from now() - min(c.created_at))::int, 0),
    COALESCE(sum(c.message_count)::int, 0),
    min(c.created_at)
  INTO v_days_together, v_message_count, v_first_conversation_at
  FROM conversations c
  WHERE c.user_id = v_user_id
    AND c.character_id = p_character_id;

  -- Get streak data
  SELECT COALESCE(rl.streak_days, 0), COALESCE(rl.best_streak_days, 0)
  INTO v_streak_days, v_best_streak_days
  FROM relationship_levels rl
  WHERE rl.user_id = v_user_id
    AND rl.character_id = p_character_id;

  -- Get secrets count
  SELECT COALESCE(count(*)::int, 0)
  INTO v_secrets_count
  FROM secret_unlocks
  WHERE user_id = v_user_id
    AND character_id = p_character_id;

  -- Get already-sent event keys
  SELECT COALESCE(array_agg(data_key), '{}')
  INTO v_sent_keys
  FROM proactive_message_log
  WHERE user_id = v_user_id
    AND character_id = p_character_id
    AND integration_type = 'event';

  -- Days milestones
  v_milestones := v_milestones || jsonb_build_object(
    'key', 'days_together',
    'value', v_days_together,
    'started_at', v_first_conversation_at,
    'next_milestone',
      CASE
        WHEN v_days_together < 7 THEN 7
        WHEN v_days_together < 30 THEN 30
        WHEN v_days_together < 100 THEN 100
        WHEN v_days_together < 365 THEN 365
        ELSE NULL
      END,
    'next_label',
      CASE
        WHEN v_days_together < 7 THEN '1 week'
        WHEN v_days_together < 30 THEN '1 month'
        WHEN v_days_together < 100 THEN '100 days'
        WHEN v_days_together < 365 THEN '1 year'
        ELSE NULL
      END,
    'reached_milestones', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'target', t.target,
        'label', t.label,
        'celebrated', t.key = ANY(v_sent_keys)
      )), '[]'::jsonb)
      FROM (VALUES
        (7, '1 week', 'event:7day'),
        (30, '1 month', 'event:30day'),
        (100, '100 days', 'event:100day'),
        (365, '1 year', 'event:1year')
      ) AS t(target, label, key)
      WHERE t.target <= v_days_together
    )
  );

  -- Message count milestones
  v_milestones := v_milestones || jsonb_build_object(
    'key', 'messages',
    'value', v_message_count,
    'next_milestone',
      CASE
        WHEN v_message_count < 100 THEN 100
        WHEN v_message_count < 500 THEN 500
        WHEN v_message_count < 1000 THEN 1000
        ELSE NULL
      END,
    'next_label',
      CASE
        WHEN v_message_count < 100 THEN '100 messages'
        WHEN v_message_count < 500 THEN '500 messages'
        WHEN v_message_count < 1000 THEN '1000 messages'
        ELSE NULL
      END,
    'reached_milestones', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'target', t.target,
        'label', t.label,
        'celebrated', t.key = ANY(v_sent_keys)
      )), '[]'::jsonb)
      FROM (VALUES
        (100, '100 messages', 'event:100msg'),
        (500, '500 messages', 'event:500msg'),
        (1000, '1000 messages', 'event:1000msg')
      ) AS t(target, label, key)
      WHERE t.target <= v_message_count
    )
  );

  -- Secrets
  v_milestones := v_milestones || jsonb_build_object(
    'key', 'secrets',
    'value', v_secrets_count,
    'first_secret_celebrated', 'event:first_secret' = ANY(v_sent_keys)
  );

  RETURN jsonb_build_object(
    'days_together', v_days_together,
    'message_count', v_message_count,
    'secrets_count', v_secrets_count,
    'started_at', v_first_conversation_at,
    'streak_days', v_streak_days,
    'best_streak_days', v_best_streak_days,
    'milestones', v_milestones
  );
END;
$$;
