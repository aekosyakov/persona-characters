-- Migration: add client_message_id for end-to-end idempotency of user inserts.
--
-- The 2026-05-11 "Отдыхаю загородом" incident showed two user rows for one
-- logical send: server (batch_combiner) inserted row #1, client direct
-- saveUserMessage inserted row #2 during streaming. The server-side 10s
-- same-content dedup in safeInsertUserMessage doesn't protect the client
-- direct-insert path, and the client direct-insert never reaches that
-- helper. We need a stable id the client mints on tap and both paths
-- carry, so the DB can collapse duplicates regardless of who tried to
-- insert.
--
-- - Nullable column (existing rows + older clients keep working).
-- - Partial UNIQUE so NULLs don't collide and the index stays small.
-- - Scope is (conversation_id, client_message_id): a UUID collision
--   across two different conversations is astronomically unlikely AND
--   even if it happened it wouldn't be a duplicate, so scoping to the
--   conversation keeps the contract explicit.

ALTER TABLE public.messages
  ADD COLUMN IF NOT EXISTS client_message_id text;

CREATE UNIQUE INDEX IF NOT EXISTS messages_client_message_id_key
  ON public.messages (conversation_id, client_message_id)
  WHERE client_message_id IS NOT NULL;
