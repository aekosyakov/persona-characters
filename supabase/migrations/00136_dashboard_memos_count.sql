-- 00136_dashboard_memos_count.sql
--
-- Spec § 7: memos count excludes archived rows, ephemeral emotions, and reminders.
-- Re-defines get_companion_dashboard_stats from 00085 with the corrected count rule.
-- All other branches preserved verbatim; only the memories_count subselect changes.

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
        AND archived_at IS NULL
        AND reminder_date IS NULL
        AND memory_type IN ('fact', 'preference', 'event')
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
