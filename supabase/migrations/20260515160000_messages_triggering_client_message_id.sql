-- Migration: add triggering_client_message_id for assistant-row idempotency.
--
-- The client now mints a UUID per user-tap (client_message_id). Every
-- assistant turn is triggered by one (or, on a pickup, several) user
-- rows. When the SSE stream is aborted mid-flight and the client retries
-- via /pickup, the server may re-process the same user batch and try to
-- write a second assistant row for the same logical turn.
--
-- triggering_client_message_id pins the assistant row to the user message
-- (or the latest user message in a pickup batch) that triggered it. A
-- partial UNIQUE on (conversation_id, triggering_client_message_id)
-- WHERE role = 'assistant' AND triggering_client_message_id IS NOT NULL
-- collapses double-writes to one row.
--
-- - Nullable + partial UNIQUE so existing rows + older code paths
--   that don't yet set the column keep working unchanged.
-- - Scoped to role='assistant' to leave user rows alone (they have
--   their own client_message_id idempotency from migration
--   20260511190000).

ALTER TABLE public.messages
  ADD COLUMN IF NOT EXISTS triggering_client_message_id text;

CREATE UNIQUE INDEX IF NOT EXISTS messages_triggering_client_message_id_key
  ON public.messages (conversation_id, triggering_client_message_id)
  WHERE role = 'assistant' AND triggering_client_message_id IS NOT NULL;
