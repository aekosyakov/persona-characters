// Memory System V1 — pure recall math.
//
// All exports are pure functions: no Date.now(), no fetch, no IO. The `now`
// parameter is required so tests can pin time. Consumers (chat_core,
// system_prompt_builder, extract-memories) glue this to data.
//
// Spec: docs/memory-system-v1-spec.md § 5 (scoring) and § 6 (bucket).

export interface MemoryForRecall {
  id: string;
  memory_type: string;
  content: string;
  importance: number;          // 1..10
  created_at: string;          // ISO timestamp
  pinned: boolean;
  used_count: number;
  last_used_at: string | null; // ISO timestamp or null
  // archived_at intentionally NOT here — caller pre-filters archived rows.
}

const DAY_MS = 24 * 60 * 60 * 1000;

function daysSince(iso: string, now: Date): number {
  return (now.getTime() - new Date(iso).getTime()) / DAY_MS;
}

// recencyScore(t) = exp(-daysSince(t) / 30), clamped to [0, 1].
// Future timestamps (negative daysSince) clamp to 1 rather than blowing up.
function recencyScore(createdAt: string, now: Date): number {
  const d = daysSince(createdAt, now);
  if (d <= 0) return 1;
  return Math.exp(-d / 30);
}

// usageScore: 0 if never used; otherwise saturates at used_count >= 10 and
// decays with last_used_at (half-life ≈ 14 days * ln(2) ≈ 9.7 days).
function usageScore(usedCount: number, lastUsedAt: string | null, now: Date): number {
  if (lastUsedAt === null) return 0;
  const base = Math.min(usedCount / 10, 1);
  const d = daysSince(lastUsedAt, now);
  const decay = d <= 0 ? 1 : Math.exp(-d / 14);
  return base * decay;
}

/**
 * Per spec § 5:
 *   score(m) = 0.4 * (importance / 10)
 *            + 0.4 * recencyScore(created_at)
 *            + 0.2 * usageScore(used_count, last_used_at)
 *
 * Bounded in [0.04, 1.0]. Higher = more relevant for the prompt budget.
 */
export function scoreMemory(m: MemoryForRecall, now: Date): number {
  return 0.4 * (m.importance / 10)
    + 0.4 * recencyScore(m.created_at, now)
    + 0.2 * usageScore(m.used_count, m.last_used_at, now);
}

/**
 * Per spec § 6: human-readable age bucket for prompt rendering.
 * Boundaries (in days, half-open): [0,1) today, [1,2) yesterday, [2,8) last week,
 * [8,15) 2 weeks ago, [15,35) last month, [35,65) 2 months ago, else "a while back".
 *
 * Future timestamps (clock skew) bucket as "today".
 */
export function bucketForTimestamp(createdAt: string, now: Date): string {
  const d = daysSince(createdAt, now);
  if (d < 1)  return "today";
  if (d < 2)  return "yesterday";
  if (d < 8)  return "last week";
  if (d < 15) return "2 weeks ago";
  if (d < 35) return "last month";
  if (d < 65) return "2 months ago";
  return "a while back";
}

/**
 * Per spec § 5 selection rules:
 *   1. All pinned memories go in regardless of score.
 *   2. Then top-N unpinned by `scoreMemory`, descending, fill remaining slots.
 *   3. Pinned-overflow: if pinned count > limit, take the most-recently-used
 *      `limit` pinned (by last_used_at desc, NULLs treated as epoch 0;
 *      created_at desc as tiebreak); no unpinned in that case.
 *
 * Tie-break for the unpinned score sort: score desc, then created_at desc
 * (newer first), then id asc. Documented here so callers can rely on it.
 *
 * Pure: caller is responsible for bumping last_used_at / used_count after
 * the prompt is built. This function does not mutate input.
 *
 * @param memories  pre-filtered to `archived_at IS NULL`
 * @param now       reference time for scoring + tiebreaking
 * @param limit     prompt-budget ceiling (default 20 per spec § 1)
 */
export function selectForPrompt(
  memories: MemoryForRecall[],
  now: Date,
  limit = 20,
): MemoryForRecall[] {
  if (limit <= 0 || memories.length === 0) return [];

  const pinned = memories.filter((m) => m.pinned);
  const unpinned = memories.filter((m) => !m.pinned);

  // Pinned-overflow: more pinned than the budget. Take most-recently-used.
  if (pinned.length > limit) {
    return [...pinned].sort(comparePinnedRecency).slice(0, limit);
  }

  // Standard path: all pinned, then top-scored unpinned to fill.
  const slotsLeft = limit - pinned.length;
  if (slotsLeft === 0) return [...pinned];

  // Pre-compute scores once so the comparator is stable and cheap.
  const scored = unpinned.map((m) => ({ m, s: scoreMemory(m, now) }));
  scored.sort(compareScoredDesc);
  const topUnpinned = scored.slice(0, slotsLeft).map((x) => x.m);

  return [...pinned, ...topUnpinned];
}

// ── comparators ──────────────────────────────────────────────────────────

function compareScoredDesc(
  a: { m: MemoryForRecall; s: number },
  b: { m: MemoryForRecall; s: number },
): number {
  if (b.s !== a.s) return b.s - a.s;
  // Tiebreak 1: newer created_at first.
  const at = new Date(a.m.created_at).getTime();
  const bt = new Date(b.m.created_at).getTime();
  if (bt !== at) return bt - at;
  // Tiebreak 2: id asc for full determinism.
  if (a.m.id < b.m.id) return -1;
  if (a.m.id > b.m.id) return 1;
  return 0;
}

function comparePinnedRecency(a: MemoryForRecall, b: MemoryForRecall): number {
  // last_used_at desc; null sorts as oldest (epoch 0).
  const al = a.last_used_at ? new Date(a.last_used_at).getTime() : 0;
  const bl = b.last_used_at ? new Date(b.last_used_at).getTime() : 0;
  if (bl !== al) return bl - al;
  // Tiebreak 1: created_at desc.
  const ac = new Date(a.created_at).getTime();
  const bc = new Date(b.created_at).getTime();
  if (bc !== ac) return bc - ac;
  // Tiebreak 2: id asc.
  if (a.id < b.id) return -1;
  if (a.id > b.id) return 1;
  return 0;
}
