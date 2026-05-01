-- Memory System V1: usage-bump RPC for the recall path.
--
-- chat_core fires this once per turn after selectForPrompt picks the rows
-- that go into the system prompt. SECURITY DEFINER so we don't need an
-- RLS UPDATE policy for this narrow path; the WHERE clause re-checks
-- ownership via auth.uid() — the only memories the caller can bump are
-- their own.
--
-- The RPC for pin/unpin/restore lives in a separate migration (Task D)
-- to keep the file diff per task small and to avoid a name collision on
-- 00134.

CREATE OR REPLACE FUNCTION public.bump_memory_usage(p_ids uuid[])
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE character_memories
  SET last_used_at = now(),
      used_count   = used_count + 1
  WHERE id = ANY(p_ids)
    AND user_id = auth.uid();
$$;

REVOKE ALL ON FUNCTION public.bump_memory_usage(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.bump_memory_usage(uuid[]) TO authenticated;
