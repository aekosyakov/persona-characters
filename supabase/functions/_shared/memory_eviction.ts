// Memory System V1 — eviction selection.
//
// Pure helper. Given the active memory set and how many slots are needed,
// returns the IDs to soft-archive (set `archived_at = NOW()`).
//
// Lives in `_shared/` so both extract-memories and consolidate-memories can
// import it without crossing function-bundle boundaries.
//
// Rules per docs/memory-system-v1-spec.md § 4:
//   1. Pinned memories are NEVER archived.
//   2. Among non-pinned active memories, the lowest-scored go first.
//   3. Score uses the shared `scoreMemory` from memory_recall.ts (spec § 5).
//
// Tie-break: ascending score, then ascending id (deterministic, matches the
// SQL helper's `ORDER BY score ASC, id ASC` shape).

import { scoreMemory, type MemoryForRecall } from "./memory_recall.ts";

/** Minimum shape needed to compute eviction order. */
export interface EvictionCandidate {
  id: string;
  importance: number;
  created_at: string;
  used_count: number;
  last_used_at: string | null;
  pinned: boolean;
}

/**
 * Normalize a Postgres row from `character_memories` into an EvictionCandidate.
 *
 * The `character_memories` columns `pinned` and `used_count` are NOT NULL in
 * the schema (migration 00133), but PostgREST surfaces them as nullable. The
 * `??` fallbacks are type-system insurance that should never fire at runtime.
 */
export function toEvictionCandidate(row: {
  id: string;
  importance: number;
  created_at: string;
  used_count: number | null;
  last_used_at: string | null;
  pinned: boolean | null;
}): EvictionCandidate {
  return {
    id: row.id,
    importance: row.importance,
    created_at: row.created_at,
    used_count: row.used_count ?? 0,
    last_used_at: row.last_used_at,
    pinned: row.pinned ?? false,
  };
}

/**
 * Pick the IDs to archive when extract-memories is over-cap.
 *
 * - Excludes pinned rows entirely (spec § 4 rule 1: pinned never archived).
 * - Sorts the remaining by ascending score (lowest first), ascending id as
 *   tiebreak, then takes the first `slotsNeeded` ids.
 * - If there are fewer non-pinned candidates than `slotsNeeded`, returns all
 *   of them (caller decides how to handle the shortfall).
 *
 * @param candidates  active memories for one (user_id, character_id) pair.
 * @param slotsNeeded how many ids the caller wants to free up.
 * @param now         reference time for scoring (lets tests pin time).
 */
export function pickIdsToArchive(
  candidates: EvictionCandidate[],
  slotsNeeded: number,
  now: Date,
): string[] {
  if (slotsNeeded <= 0 || candidates.length === 0) return [];

  // Score every non-pinned candidate.
  // `memory_type` and `content` are required by MemoryForRecall but not read
  // by scoreMemory — passing dummy values is correct and avoids a wider fetch.
  const scored = candidates
    .filter((c) => !c.pinned)
    .map((c) => ({
      id: c.id,
      score: scoreMemory(
        {
          id: c.id,
          memory_type: "fact",
          content: "",
          importance: c.importance,
          created_at: c.created_at,
          pinned: false,
          used_count: c.used_count,
          last_used_at: c.last_used_at,
        } satisfies MemoryForRecall,
        now,
      ),
    }));

  scored.sort((a, b) => {
    if (a.score !== b.score) return a.score - b.score; // lowest first
    if (a.id < b.id) return -1;
    if (a.id > b.id) return 1;
    return 0;
  });

  return scored.slice(0, slotsNeeded).map((s) => s.id);
}
