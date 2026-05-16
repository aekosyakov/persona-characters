-- Per-conversation lock to prevent two parallel chat-stream requests
-- from each firing their own Claude call. Held from "winner of debounce"
-- decision through Claude generation until assistant row is saved.
-- 60-second lease — well over p99 Claude turn duration; if the holder
-- crashes, the lease auto-expires and the next acquirer takes over.

CREATE TABLE IF NOT EXISTS public.conversation_locks (
  conversation_id uuid PRIMARY KEY,
  locked_until    timestamptz NOT NULL,
  holder_token    text        NOT NULL,
  acquired_at     timestamptz NOT NULL DEFAULT NOW()
);

CREATE OR REPLACE FUNCTION public.try_acquire_conversation_lock(
  p_conversation_id uuid,
  p_holder_token    text,
  p_lease_seconds   int DEFAULT 60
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
