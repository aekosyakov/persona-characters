-- 00137_memory_v1_grandfather.sql
--
-- Spec § 9: archive excess active memories to bring every (user, character)
-- pair to <= 50 active rows. Pinned never archived (defaults to false everywhere
-- pre-Memory-V1, so this is moot for the initial run). No memories are deleted.
--
-- One-shot data migration. Idempotent — re-running has no effect because the
-- archived rows from a previous run are excluded by the WHERE clause
-- (archived_at IS NULL).
--
-- Ranking matches the in-memory scoreMemory (memory_recall.ts) exactly via
-- the canonical SQL helper public._memory_score (defined in migration 00135).
-- Tie-break is id ASC after score DESC, matching every other archive path on
-- this branch.

WITH ranked AS (
  SELECT
    id,
    row_number() OVER (
      PARTITION BY user_id, character_id
      ORDER BY public._memory_score(importance, created_at, used_count, last_used_at) DESC,
               id ASC
    ) AS rn
  FROM public.character_memories
  WHERE archived_at IS NULL
    AND pinned = false
    AND reminder_date IS NULL  -- reminders have their own lifecycle, never archive them
)
UPDATE public.character_memories AS m
SET archived_at = now()
FROM ranked
WHERE m.id = ranked.id
  AND ranked.rn > 50;
