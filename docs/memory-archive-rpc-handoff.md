# Memory V1 — `archive_memory` RPC Handoff

**Status:** server-side spec. Flutter client implementation lands separately and is forward-compatible (the client calls this RPC; until it exists, the call fails with a generic error snackbar — no crash).

**Date:** 2026-05-02
**Context:** [`docs/persona-overview-v2.md`](./persona-overview-v2.md) § 8 + [`docs/memory-system-v1-spec.md`](./memory-system-v1-spec.md). Step 1 of the v3 progress popup shipped on the Flutter side with PIN / UNPIN / RESTORE wired up. The RESTORE-without-ARCHIVE asymmetry was caught in real-device smoke — users have no way to push an unwanted active memory into the archive.

---

## What the client needs

A new SECURITY DEFINER RPC `archive_memory(p_user_id uuid, p_memory_id uuid)` that mirrors the shape of `restore_archived_memory` from migration `00135_memory_v1_pin_rpcs.sql`.

The Flutter `MemoryRepository.archive(userId, memoryId)` calls it via `supabase.rpc('archive_memory', params: {'p_user_id': ..., 'p_memory_id': ...})` and expects:

- **Returns:** void
- **Raises:** `'memory_not_found'` | `'memory_already_archived'` | `'memory_pinned'`
  All with `SQLSTATE = 'P0001'`.
- **Idempotency:** archiving an already-archived row → `memory_already_archived` (the client treats this as "already done, refresh list, don't error"). Easier to debug than a silent no-op.
- **Ownership:** filter by both `id` and `user_id` like the existing pin RPCs — no existence leak.

---

## Behaviour spec

```sql
archive_memory(p_user_id uuid, p_memory_id uuid)
  Verifies ownership.
  Refuses pinned rows  → 'memory_pinned'  (consistent with auto-archive: pinned never falls)
  Refuses archived rows → 'memory_already_archived' (idempotent error, not no-op)
  Sets archived_at = now() on the target row.
```

That's it. No victim selection, no cap juggling — archiving a row decreases the active count by one, never increases it.

---

## Suggested migration text

Save as `supabase/migrations/00140_memory_v1_archive_rpc.sql` (next available slot — 00138 and 00139 are taken).

```sql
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
```

---

## Test cases (manual, against staging)

Run these as the authenticated user via the Flutter client once both server + client are deployed, OR via psql directly:

```sql
-- Setup: as a user with at least 1 active non-pinned memory
SET role authenticated;
SELECT auth.uid();   -- should be your test user

-- Case 1: happy path
SELECT public.archive_memory('<your-user-id>', '<active-non-pinned-memory-id>');
-- Expected: returns void
SELECT archived_at FROM character_memories WHERE id = '<that-id>';
-- Expected: non-null timestamp

-- Case 2: already archived
SELECT public.archive_memory('<your-user-id>', '<that-same-id>');
-- Expected: ERROR  P0001  memory_already_archived

-- Case 3: pinned row
SELECT public.archive_memory('<your-user-id>', '<some-pinned-memory-id>');
-- Expected: ERROR  P0001  memory_pinned

-- Case 4: not owned
SELECT public.archive_memory('<your-user-id>', '<some-other-user-memory-id>');
-- Expected: ERROR  P0001  memory_not_found  (no existence leak)
```

After Case 1, the dashboard `memories_count` (via `get_companion_dashboard_stats`) should decrease by 1. The Flutter Memory tab's "Active N/50" badge should reflect the same.

---

## Deploy checklist

Per the existing project runbook (`HOW_TO_UPDATE_SUPABASE_DB_FOR_CLAUDE.md`):

1. Save the migration as `supabase/migrations/00140_memory_v1_archive_rpc.sql`.
2. Apply via MCP: `mcp__supabase__apply_migration(name: "memory_v1_archive_rpc", query: "<SQL above>")` against project `pgzailvadrtccrtnlspm`.
3. Verify with `SELECT proname, pronargs FROM pg_proc WHERE proname = 'archive_memory';` — should return one row with `pronargs = 2`.
4. No edge functions reference this RPC, so no function redeploy needed.
5. Run the 4 manual test cases against staging.
6. The Flutter client already calls `archive_memory` (committed before this migration ships). After deploy, the ARCHIVE button in the Memory tab starts working; until deploy, taps fall through `MemoryUnknownError` → generic error snackbar.

---

## Why this is safe to add to V1 (vs. punting to V1.5)

The V1 lock principle § 14.4 is "Memory ≠ Moments ≠ Emotions ≠ Insights" and § 14.10 is "Core intimacy is never paywalled" — neither precludes a manual archive control. The "no edit / forget UI" framing in the spec was about *destructive* actions (hard delete, content rewrite). Archive is reversible and non-destructive: the row stays, it's just out of recall. RESTORE already exists, so adding ARCHIVE just closes the symmetry gap.

The product bible's § 8 description of soft archive — "Archived не в prompt, не в лимит 50, видны в UI отдельно. Юзер может pin'нуть archived → возвращает в active." — describes user-initiated *return* from archive but doesn't speak to user-initiated *push* into archive. That's an unspecified gap, not an explicit veto.

This RPC closes it.

---

## Reference paths

| Concept | File |
|---|---|
| pin / unpin / restore RPCs | `supabase/migrations/00135_memory_v1_pin_rpcs.sql` |
| Auto-archive sweep (overflow) | `supabase/functions/_shared/chat_core.ts` (after extract) |
| Tier limits + recall budget | `supabase/functions/_shared/config.ts` |
| Memory recall scoring | `supabase/functions/_shared/memory_recall.ts` |
| Spec | `docs/memory-system-v1-spec.md` |
| Client handoff (full) | `docs/memory-system-v1-client-handoff.md` |
| Product bible | `docs/persona-overview-v2.md` § 8 |
