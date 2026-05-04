-- Chat theming v2: add user_text_color slot.
--
-- The Flutter "Chat appearance" sheet exposed three colour pickers in
-- migration 00154 (bg, ai-bubble, user-bubble). The design iterated:
-- AI bubble picker dropped, user-text-colour picker added. Server gets a
-- new nullable slot and the set RPC takes a 5th param. Get RPC return
-- shape grows by one key (signature unchanged).
--
-- Forward-compatible: rows pre-dating this migration have user_text_color
-- = NULL (default), which the client treats as "use theme default" — same
-- semantics as any other unset slot.

ALTER TABLE public.user_chat_themes
  ADD COLUMN IF NOT EXISTS user_text_color text NULL;

-- get_user_chat_theme — same signature, return shape includes user_text_color.
CREATE OR REPLACE FUNCTION public.get_user_chat_theme(
  p_character_id text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER STABLE
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_row     user_chat_themes%ROWTYPE;
BEGIN
  IF v_user_id IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT * INTO v_row FROM user_chat_themes
   WHERE user_id = v_user_id AND character_id = p_character_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object(
    'bg_color',         v_row.bg_color,
    'bubble_ai',        v_row.bubble_ai,
    'bubble_user',      v_row.bubble_user,
    'user_text_color',  v_row.user_text_color
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_user_chat_theme(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_user_chat_theme(text) TO authenticated, service_role;

-- set_user_chat_theme — drop the 4-arg version (Flutter client moved to 5-arg
-- in cff317c-era commits). PG identifies functions by name + arg signature, so
-- without an explicit DROP we'd end up with two functions sharing a name —
-- harmless but confusing.
DROP FUNCTION IF EXISTS public.set_user_chat_theme(text, text, text, text);

CREATE OR REPLACE FUNCTION public.set_user_chat_theme(
  p_character_id    text,
  p_bg_color        text,
  p_bubble_ai       text,
  p_bubble_user     text,
  p_user_text_color text
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
AS $$
DECLARE
  v_user_id uuid := auth.uid();
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO user_chat_themes (
    user_id, character_id, bg_color, bubble_ai, bubble_user,
    user_text_color, updated_at
  ) VALUES (
    v_user_id, p_character_id, p_bg_color, p_bubble_ai, p_bubble_user,
    p_user_text_color, now()
  )
  ON CONFLICT (user_id, character_id) DO UPDATE SET
    bg_color        = EXCLUDED.bg_color,
    bubble_ai       = EXCLUDED.bubble_ai,
    bubble_user     = EXCLUDED.bubble_user,
    user_text_color = EXCLUDED.user_text_color,
    updated_at      = now();
END;
$$;

REVOKE ALL ON FUNCTION public.set_user_chat_theme(text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_user_chat_theme(text, text, text, text, text) TO authenticated, service_role;
