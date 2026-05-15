-- Per-conversation lock: only one chat-stream may run prepareChat→postProcess
-- for a given conversation at a time. Held from start of prepareChat until
-- after the assistant row is saved, then released.
--
-- Without this lock, two parallel chat-stream requests for the same
-- conversation can each fire their own Claude call before the prior turn's
-- assistant row lands in DB. Each call sees the previous user message as
-- "still unanswered" and generates content addressing it — produces two
-- near-identical assistant replies (incl. duplicate photo generation),
-- which is what shipped in the 2026-05-15 Marcus burst.
--
-- 30-second lease = well above the p99 chat-stream turn duration. If the
-- holder crashes, the lease auto-expires and the next acquirer takes over.

CREATE TABLE IF NOT EXISTS public.conversation_locks (
  conversation_id uuid PRIMARY KEY,
  locked_until    timestamptz NOT NULL,
  holder_token    text        NOT NULL,
  acquired_at     timestamptz NOT NULL DEFAULT NOW()
);

CREATE OR REPLACE FUNCTION public.try_acquire_conversation_lock(
  p_conversation_id uuid,
  p_holder_token    text,
  p_lease_seconds   int DEFAULT 30
) RETURNS boolean
LANGUAGE plpgsql
AS $$
DECLARE
  v_acquired boolean := FALSE;
BEGIN
  WITH attempt AS (
    INSERT INTO public.conversation_locks (conversation_id, locked_until, holder_token)
    VALUES (p_conversation_id, NOW() + make_interval(secs => p_lease_seconds), p_holder_token)
    ON CONFLICT (conversation_id) DO UPDATE
    SET locked_until = NOW() + make_interval(secs => p_lease_seconds),
        holder_token = p_holder_token,
        acquired_at  = NOW()
    WHERE public.conversation_locks.locked_until < NOW()
    RETURNING holder_token
  )
  SELECT EXISTS (SELECT 1 FROM attempt WHERE holder_token = p_holder_token)
  INTO v_acquired;
  RETURN v_acquired;
END;
$$;

CREATE OR REPLACE FUNCTION public.release_conversation_lock(
  p_conversation_id uuid,
  p_holder_token    text
) RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  DELETE FROM public.conversation_locks
  WHERE conversation_id = p_conversation_id
    AND holder_token    = p_holder_token;
END;
$$;
