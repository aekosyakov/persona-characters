-- Memory System V1: archive_memory SECURITY DEFINER RPC.
--
-- Completes the user-facing memory control set:
--   PIN     (00135) — protect from auto-archive
--   UNPIN   (00135) — relinquish protection
--   RESTORE (00135) — bring archived back to active (with overflow handling)
--   ARCHIVE (this) — push active to archived (manual; no overflow handling)
--
-- The asymmetry was caught in real-device smoke after the v3 progress
-- popup shipped — users could rescue an archived memory but had no way
-- to push an unwanted active memory out of recall. Manual archive
-- closes that gap without expanding the V1 lock principle "no edit /
-- forget UI": archive keeps the row, just removes it from prompt
-- injection and the 50-cap. Restore brings it back at any time.
--
-- Same `p_user_id` convention as 00135.
-- Pinned rows are refused (mirror of auto-archive's "pinned never falls"
-- rule from chat_core.ts archive sweep).

CREATE OR REPLACE FUNCTION public.archive_memory(
  p_user_id    uuid,
  p_memory_id  uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_archived_at  timestamptz;
  v_pinned       boolean;
BEGIN
  -- Ownership check + load fields. Filter on both id and user_id so a
  -- caller who doesn't own the row gets the same 'memory_not_found' as
  -- a non-existent row.
  SELECT archived_at, pinned
    INTO v_archived_at, v_pinned
  FROM character_memories
  WHERE id = p_memory_id
    AND user_id = p_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'memory_not_found' USING ERRCODE = 'P0001';
  END IF;

  -- Idempotency-as-error: archiving an already-archived row signals
  -- stale client state. Easier to debug than a silent no-op; the client
  -- treats this as "refresh and move on".
  IF v_archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'memory_already_archived' USING ERRCODE = 'P0001';
  END IF;

  -- Pinned rows cannot be archived. Mirrors auto-archive's behaviour
  -- (pinned never gets evicted). The client UI hides the ARCHIVE button
  -- on pinned rows, so this raise is a defensive guard against races.
  IF v_pinned THEN
    RAISE EXCEPTION 'memory_pinned' USING ERRCODE = 'P0001';
  END IF;

  UPDATE character_memories
  SET archived_at = now()
  WHERE id = p_memory_id;
END;
$$;

REVOKE ALL ON FUNCTION public.archive_memory(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.archive_memory(uuid, uuid) TO authenticated, service_role;
