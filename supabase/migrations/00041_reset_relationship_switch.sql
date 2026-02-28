-- 00041_reset_relationship_switch.sql
-- Full reset when switching relationship type.
-- Wipes messages, memories, gallery, secrets, scheduled messages — gives a fresh start.

CREATE OR REPLACE FUNCTION public.reset_and_switch_relationship(
  p_user_id uuid,
  p_character_id text,
  p_new_type text
) RETURNS TABLE(out_level int, out_xp int, out_relationship_type text) AS $$
DECLARE
  v_conversation_id uuid;
BEGIN
  -- 1. Find the conversation
  SELECT id INTO v_conversation_id
  FROM public.conversations
  WHERE user_id = p_user_id AND character_id = p_character_id;

  -- 2. Delete messages and summaries, reset conversation metadata
  IF v_conversation_id IS NOT NULL THEN
    DELETE FROM public.messages WHERE conversation_id = v_conversation_id;
    DELETE FROM public.conversation_summaries WHERE conversation_id = v_conversation_id;

    UPDATE public.conversations SET
      message_count = 0,
      last_message_preview = NULL,
      last_message_at = NULL
    WHERE id = v_conversation_id;
  END IF;

  -- 3. Delete memories
  DELETE FROM public.character_memories
  WHERE user_id = p_user_id AND character_id = p_character_id;

  -- 4. Delete all relationship_levels for this character
  DELETE FROM public.relationship_levels
  WHERE user_id = p_user_id AND character_id = p_character_id;

  -- 5. Create fresh relationship_levels row
  INSERT INTO public.relationship_levels
    (user_id, character_id, relationship_type, xp, level, is_active, last_interaction_at)
  VALUES
    (p_user_id, p_character_id, p_new_type, 0, 1, true, now());

  -- 6. Delete gallery unlocks
  DELETE FROM public.gallery_unlocks
  WHERE user_id = p_user_id AND character_id = p_character_id;

  -- 7. Delete pending photo deliveries
  DELETE FROM public.pending_photo_deliveries
  WHERE user_id = p_user_id AND character_id = p_character_id;

  -- 8. Delete secret unlocks
  DELETE FROM public.secret_unlocks
  WHERE user_id = p_user_id AND character_id = p_character_id;

  -- 9. Delete scheduled message log
  DELETE FROM public.scheduled_message_log
  WHERE user_id = p_user_id AND character_id = p_character_id;

  -- Return new state
  RETURN QUERY
  SELECT rl.level, rl.xp, rl.relationship_type
  FROM public.relationship_levels rl
  WHERE rl.user_id = p_user_id
    AND rl.character_id = p_character_id
    AND rl.is_active = true;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- NOTE: switch_relationship_type (from 00008) is DEPRECATED.
-- It only toggles is_active flags without clearing shared data (messages, memories, etc.),
-- leaving the user in an inconsistent state. Use reset_and_switch_relationship instead.
-- Kept for backwards compatibility with older Flutter clients.
