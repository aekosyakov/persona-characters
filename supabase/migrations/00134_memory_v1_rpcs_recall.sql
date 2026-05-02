-- Memory System V1: usage-bump RPC for the recall path.
--
-- chat_core fires this once per turn after selectForPrompt picks the rows
-- that go into the system prompt. SECURITY DEFINER so we don't need an
-- RLS UPDATE policy for this narrow path; ownership is asserted by the
-- caller passing p_user_id (chat_core invokes via the service-role client,
-- so auth.uid() is NULL — we can't use it as the guard).
--
-- The RPC for pin/unpin/restore lives in a separate migration (Task D)
-- to keep the file diff per task small and to avoid a name collision on
-- 00134.

-- Drop the old single-arg signature so we don't end up with two overloads.
DROP FUNCTION IF EXISTS public.bump_memory_usage(uuid[]);

CREATE OR REPLACE FUNCTION public.bump_memory_usage(p_user_id uuid, p_ids uuid[])
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE character_memories
  SET last_used_at = now(),
      used_count   = used_count + 1
  WHERE id = ANY(p_ids)
    AND user_id = p_user_id;
$$;

REVOKE ALL ON FUNCTION public.bump_memory_usage(uuid, uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.bump_memory_usage(uuid, uuid[]) TO authenticated, service_role;
