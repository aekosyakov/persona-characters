-- Per-(user, character) chat theme overrides for the Flutter "Chat appearance"
-- bottom sheet. Three color slots, all nullable. Row absence = use defaults.
-- Spec: ../persona_ai/docs/superpowers/specs/2026-05-03-chat-theming-design.md

CREATE TABLE IF NOT EXISTS public.user_chat_themes (
  user_id        uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  character_id   text NOT NULL,
  bg_color       text NULL,
  bubble_ai      text NULL,
  bubble_user    text NULL,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, character_id)
);

ALTER TABLE public.user_chat_themes ENABLE ROW LEVEL SECURITY;

CREATE POLICY user_chat_themes_select ON public.user_chat_themes
  FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY user_chat_themes_insert ON public.user_chat_themes
  FOR INSERT WITH CHECK (auth.uid() = user_id);
CREATE POLICY user_chat_themes_update ON public.user_chat_themes
  FOR UPDATE USING (auth.uid() = user_id);
CREATE POLICY user_chat_themes_delete ON public.user_chat_themes
  FOR DELETE USING (auth.uid() = user_id);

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
    'bg_color',    v_row.bg_color,
    'bubble_ai',   v_row.bubble_ai,
    'bubble_user', v_row.bubble_user
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_user_chat_theme(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_user_chat_theme(text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.set_user_chat_theme(
  p_character_id text,
  p_bg_color     text,
  p_bubble_ai    text,
  p_bubble_user  text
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
    user_id, character_id, bg_color, bubble_ai, bubble_user, updated_at
  ) VALUES (
    v_user_id, p_character_id, p_bg_color, p_bubble_ai, p_bubble_user, now()
  )
  ON CONFLICT (user_id, character_id) DO UPDATE SET
    bg_color    = EXCLUDED.bg_color,
    bubble_ai   = EXCLUDED.bubble_ai,
    bubble_user = EXCLUDED.bubble_user,
    updated_at  = now();
END;
$$;

REVOKE ALL ON FUNCTION public.set_user_chat_theme(text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_user_chat_theme(text, text, text, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.reset_user_chat_theme(
  p_character_id text
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
AS $$
DECLARE
  v_user_id uuid := auth.uid();
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'P0001';
  END IF;
  DELETE FROM user_chat_themes
   WHERE user_id = v_user_id AND character_id = p_character_id;
END;
$$;

REVOKE ALL ON FUNCTION public.reset_user_chat_theme(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reset_user_chat_theme(text) TO authenticated, service_role;
