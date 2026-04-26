-- 00085_dashboard_rpcs.sql
--
-- RPCs for the Home Dashboard:
-- 1. get_companion_dashboard_stats — journey stats, days_together, shared photos, recent photo ids
-- 2. get_companion_observations — integration-based "Noticed" cards + connected integrations

-- ── 1. Dashboard stats ───────────────────────────────────────────────────────
-- Single call returns all numeric stats for the Journey section,
-- plus recent_photo_ids for the "Our Photos" thumbnail grid.

CREATE OR REPLACE FUNCTION public.get_companion_dashboard_stats(p_character_id text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER STABLE
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_recent_photos jsonb;
BEGIN
  -- Recent unlocked photo IDs (newest first, for thumbnail grid)
  SELECT COALESCE(jsonb_agg(t.image_id), '[]'::jsonb)
  INTO v_recent_photos
  FROM (
    SELECT image_id
    FROM gallery_unlocks
    WHERE user_id = v_user_id
      AND character_id = p_character_id
    ORDER BY unlocked_at DESC
    LIMIT 5
  ) t;

  RETURN jsonb_build_object(
    'messages_sent', (
      SELECT count(*)
      FROM messages m
      JOIN conversations c ON c.id = m.conversation_id
      WHERE c.user_id = v_user_id
        AND c.character_id = p_character_id
        AND m.role = 'user'
    ),
    'days_together', (
      SELECT COALESCE(
        extract(day from now() - min(c.created_at))::int, 0
      )
      FROM conversations c
      WHERE c.user_id = v_user_id
        AND c.character_id = p_character_id
    ),
    'last_message_at', (
      SELECT max(c.last_message_at)
      FROM conversations c
      WHERE c.user_id = v_user_id
        AND c.character_id = p_character_id
    ),
    'memories_count', (
      SELECT count(*)
      FROM character_memories
      WHERE user_id = v_user_id
        AND character_id = p_character_id
    ),
    'photos_unlocked', (
      SELECT count(*)
      FROM gallery_unlocks
      WHERE user_id = v_user_id
        AND character_id = p_character_id
    ),
    'recent_photo_ids', v_recent_photos,
    'diary_entries_count', (
      SELECT count(*)
      FROM character_diary_entries
      WHERE user_id = v_user_id
        AND character_id = p_character_id
    ),
    'secrets_unlocked', (
      SELECT count(*)
      FROM secret_unlocks
      WHERE user_id = v_user_id
        AND character_id = p_character_id
    )
  );
END;
$$;

-- ── 2. Companion observations ────────────────────────────────────────────────
-- Returns recent integration-based proactive messages ("Noticed" cards)
-- plus the user's connected integrations (for promo cards fallback).

CREATE OR REPLACE FUNCTION public.get_companion_observations(
  p_character_id text,
  p_limit int DEFAULT 5
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER STABLE
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_observations jsonb;
  v_integrations jsonb;
BEGIN
  -- Recent integration-based observations (exclude generic types)
  SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::jsonb)
  INTO v_observations
  FROM (
    SELECT
      integration_type,
      data_key,
      sent_at
    FROM proactive_message_log
    WHERE user_id = v_user_id
      AND character_id = p_character_id
      AND integration_type IN ('music', 'calendar', 'tv', 'youtube', 'steam')
    ORDER BY sent_at DESC
    LIMIT p_limit
  ) t;

  -- Connected integrations (so client knows promo vs real cards)
  SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::jsonb)
  INTO v_integrations
  FROM (
    SELECT integration_type, enabled, updated_at
    FROM user_integrations
    WHERE user_id = v_user_id
      AND enabled = true
  ) t;

  RETURN jsonb_build_object(
    'observations', v_observations,
    'connected_integrations', v_integrations
  );
END;
$$;
