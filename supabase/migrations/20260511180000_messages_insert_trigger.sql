-- Migration: log every user-role message insert to debug_log via trigger.
--
-- Background. On 2026-05-11 17:45:59 + 17:46:00 the user "fractalkunst"
-- saw their text "Отдыхаю загородом" inserted twice (different UUIDs,
-- 686 ms apart, same conversation). Only ONE chat-stream request was in
-- flight in that window — meaning the second row came from a path that
-- the chat-stream edge function never observed (suspect: the Flutter
-- client's saveUserMessage direct insert via supabase-flutter while
-- another stream was in progress).
--
-- The server-side `safeInsertUserMessage` helper now logs every insert
-- it performs (MSG_INSERT_NEW). This trigger adds a SECOND tier of
-- observability that fires REGARDLESS of who did the insert — server
-- edge function, client-side direct insert, scheduled cron job,
-- whatever. Matching `MSG_DB_TRIGGER` against `MSG_INSERT_NEW` by
-- message id makes client-direct-inserts visible: rows tagged only
-- by the trigger but never by the helper.
--
-- Fire-and-forget: a failure inside the trigger must not block the
-- insert (it's diagnostics, not validation). EXCEPTION WHEN OTHERS
-- catches everything and swallows.

CREATE OR REPLACE FUNCTION public.log_user_message_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.role = 'user' THEN
    BEGIN
      INSERT INTO public.debug_log (tag, message, data)
      VALUES (
        'MSG_DB_TRIGGER',
        'role=user id=' || NEW.id::text || ' content="' || left(NEW.content, 60) || '"',
        jsonb_build_object(
          'id', NEW.id,
          'conversation_id', NEW.conversation_id,
          'content_len', length(NEW.content),
          'has_metadata', NEW.metadata IS NOT NULL,
          'platform', COALESCE(NEW.platform, 'app'),
          'created_at', NEW.created_at
        )
      );
    EXCEPTION WHEN OTHERS THEN
      -- Never block the user write because of a diagnostic write.
      NULL;
    END;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS messages_log_user_insert ON public.messages;

CREATE TRIGGER messages_log_user_insert
AFTER INSERT ON public.messages
FOR EACH ROW
EXECUTE FUNCTION public.log_user_message_insert();
