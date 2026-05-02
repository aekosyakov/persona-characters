// Run with: deno test supabase/functions/_shared/memory_recall.test.ts
//
// Regression tests for the pure recall math. Each test pins a real spec rule —
// if the test fails, the formula or selection order regressed against the
// docs/memory-system-v1-spec.md § 5 / § 6 contract. No IO, no mocks; `now` is
// passed as an argument so wall-clock time can't drift the assertions.

import { assert, assertAlmostEquals, assertEquals } from "jsr:@std/assert@1";
import {
  type MemoryForRecall,
  bucketForTimestamp,
  scoreMemory,
  selectForPrompt,
} from "./memory_recall.ts";

const NOW = new Date("2026-05-02T12:00:00Z");
const DAY_MS = 24 * 60 * 60 * 1000;

// Build a created_at `daysAgo` days before NOW (or any reference now).
function daysAgo(d: number, ref: Date = NOW): string {
  return new Date(ref.getTime() - d * DAY_MS).toISOString();
}

let nextId = 0;
function mem(over: Partial<MemoryForRecall> = {}): MemoryForRecall {
  nextId += 1;
  return {
    id: `m${String(nextId).padStart(4, "0")}`,
    memory_type: "fact",
    content: "stub",
    importance: 5,
    created_at: daysAgo(1),
    pinned: false,
    used_count: 0,
    last_used_at: null,
    ...over,
  };
}

// ─────────────────────────────────────────────────────────────────────────
// bucketForTimestamp — every spec § 6 boundary
// ─────────────────────────────────────────────────────────────────────────

Deno.test("bucketForTimestamp: 0.5 days ago → today", () => {
  assertEquals(bucketForTimestamp(daysAgo(0.5), NOW), "today");
});

Deno.test("bucketForTimestamp: exactly 1 day ago → yesterday (boundary)", () => {
  // d = 1.0 falls into [1, 2) per spec.
  assertEquals(bucketForTimestamp(daysAgo(1), NOW), "yesterday");
});

Deno.test("bucketForTimestamp: 1.5 days ago → yesterday", () => {
  assertEquals(bucketForTimestamp(daysAgo(1.5), NOW), "yesterday");
});

Deno.test("bucketForTimestamp: 5 days ago → last week", () => {
  assertEquals(bucketForTimestamp(daysAgo(5), NOW), "last week");
});

Deno.test("bucketForTimestamp: 10 days ago → 2 weeks ago", () => {
  assertEquals(bucketForTimestamp(daysAgo(10), NOW), "2 weeks ago");
});

Deno.test("bucketForTimestamp: 20 days ago → last month", () => {
  assertEquals(bucketForTimestamp(daysAgo(20), NOW), "last month");
});

Deno.test("bucketForTimestamp: 50 days ago → 2 months ago", () => {
  assertEquals(bucketForTimestamp(daysAgo(50), NOW), "2 months ago");
});

Deno.test("bucketForTimestamp: 100 days ago → a while back", () => {
  assertEquals(bucketForTimestamp(daysAgo(100), NOW), "a while back");
});

// Sanity: a future timestamp (clock skew) should not crash and should bucket
// as "today" — recencyScore is also clamped, so this is the consistent answer.
Deno.test("bucketForTimestamp: future timestamp → today (clock-skew safe)", () => {
  const future = new Date(NOW.getTime() + 60_000).toISOString();
  assertEquals(bucketForTimestamp(future, NOW), "today");
});

// ─────────────────────────────────────────────────────────────────────────
// scoreMemory — spec § 5 tradeoffs
// ─────────────────────────────────────────────────────────────────────────

Deno.test("scoreMemory: importance increases score (all else equal)", () => {
  const lo = mem({ importance: 3, created_at: daysAgo(1) });
  const hi = mem({ importance: 9, created_at: daysAgo(1) });
  const sLo = scoreMemory(lo, NOW);
  const sHi = scoreMemory(hi, NOW);
  // Difference is 0.4 * (9 - 3) / 10 = 0.24 exactly.
  assertAlmostEquals(sHi - sLo, 0.24, 1e-9);
  assert(sHi > sLo);
});

Deno.test("scoreMemory: recent-medium-importance beats ancient-high-importance", () => {
  // imp=5, 1 day old, no usage:
  //   0.4*0.5 + 0.4*exp(-1/30) ≈ 0.200 + 0.387 = 0.587
  const recent = mem({ importance: 5, created_at: daysAgo(1) });
  // imp=9, 365 days old, no usage:
  //   0.4*0.9 + 0.4*exp(-365/30) ≈ 0.360 + 0.0000020 = 0.360
  const ancient = mem({ importance: 9, created_at: daysAgo(365) });
  const sRecent = scoreMemory(recent, NOW);
  const sAncient = scoreMemory(ancient, NOW);
  assert(
    sRecent > sAncient,
    `expected recent (${sRecent}) > ancient (${sAncient})`,
  );
  // Pin the actual numbers so a recency-curve change is loud.
  assertAlmostEquals(sRecent, 0.5867, 1e-3);
  assertAlmostEquals(sAncient, 0.3600, 1e-3);
});

Deno.test("scoreMemory: usage adds exactly 0.2 when saturated and just-used", () => {
  // Same importance + recency. Difference is purely the usage term.
  // base = min(10/10, 1) = 1, decay = exp(0) = 1 → usageScore = 1
  // Contribution: 0.2 * 1 = 0.2.
  const ts = daysAgo(1);
  const without = mem({ importance: 5, created_at: ts });
  const withUse = mem({
    importance: 5,
    created_at: ts,
    used_count: 10,
    last_used_at: NOW.toISOString(),
  });
  const diff = scoreMemory(withUse, NOW) - scoreMemory(without, NOW);
  assertAlmostEquals(diff, 0.2, 1e-9);
});

Deno.test("scoreMemory: usage doesn't dominate — 0.2 ceiling vs 0.4 recency band", () => {
  // Worst recent (1 day) vs best stale (used 10 times yesterday but created
  // 365 days ago). Recency on imp=5/recent should still beat usage-saturated
  // on imp=5/ancient because the usage term caps at 0.2 contribution.
  const recent = mem({ importance: 5, created_at: daysAgo(1) });
  const usedAncient = mem({
    importance: 5,
    created_at: daysAgo(365),
    used_count: 10,
    last_used_at: daysAgo(1),
  });
  assert(scoreMemory(recent, NOW) > scoreMemory(usedAncient, NOW));
});

Deno.test("scoreMemory: last_used_at = null → usage term is exactly 0", () => {
  // Prove the null-guard. used_count is non-zero but last_used_at is null:
  // the spec says return 0, ignoring used_count.
  const a = mem({ importance: 5, created_at: daysAgo(1), used_count: 100, last_used_at: null });
  const b = mem({ importance: 5, created_at: daysAgo(1), used_count: 0, last_used_at: null });
  assertEquals(scoreMemory(a, NOW), scoreMemory(b, NOW));
});

Deno.test("scoreMemory: bounded within [0.04, 1.0]", () => {
  // Lower bound: importance=1, ancient, never used → 0.4*0.1 + ~0 + 0 = 0.04.
  const minM = mem({ importance: 1, created_at: daysAgo(10_000) });
  const sMin = scoreMemory(minM, NOW);
  assert(sMin >= 0.04 - 1e-9 && sMin <= 0.04 + 1e-6, `min was ${sMin}`);

  // Upper bound: importance=10, just-now, used 10x just-now → 1.0.
  const ts = NOW.toISOString();
  const maxM = mem({
    importance: 10,
    created_at: ts,
    used_count: 10,
    last_used_at: ts,
  });
  assertAlmostEquals(scoreMemory(maxM, NOW), 1.0, 1e-9);
});

// ─────────────────────────────────────────────────────────────────────────
// selectForPrompt — pinned priority, ranking, edge cases
// ─────────────────────────────────────────────────────────────────────────

Deno.test("selectForPrompt: empty input returns []", () => {
  assertEquals(selectForPrompt([], NOW, 20), []);
});

Deno.test("selectForPrompt: limit > input returns all", () => {
  const ms = [
    mem({ importance: 1 }),
    mem({ importance: 2 }),
    mem({ importance: 3 }),
    mem({ importance: 4 }),
    mem({ importance: 5 }),
  ];
  const out = selectForPrompt(ms, NOW, 20);
  assertEquals(out.length, 5);
});

Deno.test("selectForPrompt: pinned ancient/low-importance beats fresh non-pinned", () => {
  // The pinned row would lose any score race (importance=1, 365 days old),
  // but pinned bypasses scoring entirely.
  const pinnedJunk = mem({
    id: "pinned-junk",
    pinned: true,
    importance: 1,
    created_at: daysAgo(365),
  });
  const freshGold = mem({
    id: "fresh-gold",
    pinned: false,
    importance: 10,
    created_at: daysAgo(0),
  });
  const out = selectForPrompt([freshGold, pinnedJunk], NOW, 20);
  const ids = out.map((m) => m.id);
  assert(ids.includes("pinned-junk"), "pinned id missing from output");
  assert(ids.includes("fresh-gold"), "fresh non-pinned should also fit");
  // Pinned must come first per spec.
  assertEquals(ids[0], "pinned-junk");
});

Deno.test("selectForPrompt: pinned first, then top-scored unpinned to fill", () => {
  // 5 pinned + 30 unpinned, limit=20 → 5 pinned + 15 unpinned.
  const pinned: MemoryForRecall[] = [];
  for (let i = 0; i < 5; i++) {
    pinned.push(mem({
      id: `p${i}`,
      pinned: true,
      importance: 1,
      created_at: daysAgo(100), // deliberately weak
    }));
  }
  const unpinned: MemoryForRecall[] = [];
  for (let i = 0; i < 30; i++) {
    // Importance graded 1..30 mod 10 + days graded so that a fixed sort
    // order is determined. Use importance as the dominant lever:
    // higher i → higher importance (clamped at 10) → higher score.
    unpinned.push(mem({
      id: `u${String(i).padStart(2, "0")}`,
      pinned: false,
      importance: Math.min(10, 1 + (i % 10)), // 1..10 cycling
      created_at: daysAgo(30 - (i % 30)),     // varied recency
    }));
  }

  const out = selectForPrompt([...unpinned, ...pinned], NOW, 20);
  assertEquals(out.length, 20);

  // First 5 must be the pinned set (any internal order; spec doesn't pin it
  // for the standard path because pinned aren't sorted before being prepended).
  const firstFiveIds = new Set(out.slice(0, 5).map((m) => m.id));
  assertEquals(firstFiveIds, new Set(pinned.map((m) => m.id)));

  // Slots 6..20 must be the 15 highest-scored unpinned.
  const tail = out.slice(5);
  const tailScores = tail.map((m) => scoreMemory(m, NOW));
  const sorted = [...tailScores].sort((a, b) => b - a);
  assertEquals(tailScores, sorted, "unpinned tail must be score-desc");

  // The lowest score in the tail must be ≥ every excluded unpinned score.
  const includedIds = new Set(tail.map((m) => m.id));
  const excluded = unpinned.filter((m) => !includedIds.has(m.id));
  const minIncluded = Math.min(...tailScores);
  for (const e of excluded) {
    const sExcl = scoreMemory(e, NOW);
    assert(
      minIncluded >= sExcl - 1e-12,
      `excluded ${e.id} (s=${sExcl}) outranks included min (s=${minIncluded})`,
    );
  }
});

Deno.test("selectForPrompt: pinned-overflow → top-N pinned by last_used_at, no unpinned", () => {
  // 25 pinned, limit=20. Pinned[i] last_used_at = i days ago, so id "p00" is
  // most recent and should be first; "p24" is oldest and should be excluded.
  const pinned: MemoryForRecall[] = [];
  for (let i = 0; i < 25; i++) {
    pinned.push(mem({
      id: `p${String(i).padStart(2, "0")}`,
      pinned: true,
      importance: 5,
      created_at: daysAgo(50),
      used_count: 1,
      last_used_at: daysAgo(i),
    }));
  }
  // Add a god-tier unpinned that should NOT appear in pinned-overflow output.
  const fresh = mem({
    id: "fresh-elite",
    pinned: false,
    importance: 10,
    created_at: NOW.toISOString(),
    used_count: 10,
    last_used_at: NOW.toISOString(),
  });

  const out = selectForPrompt([fresh, ...pinned], NOW, 20);
  assertEquals(out.length, 20);
  // Every output must be pinned.
  assert(out.every((m) => m.pinned), "no unpinned allowed in overflow path");
  // Specifically, the elite unpinned must be absent.
  assert(!out.find((m) => m.id === "fresh-elite"));

  // First 20 pinned are p00..p19 in order (most-recently-used first).
  const expected = Array.from({ length: 20 }, (_, i) => `p${String(i).padStart(2, "0")}`);
  assertEquals(out.map((m) => m.id), expected);
});

Deno.test("selectForPrompt: pinned-overflow tiebreak — last_used_at NULL sorts to bottom", () => {
  // Two pinned with last_used_at=null go to the back; the rest are ranked by
  // last_used_at desc.
  const pinned: MemoryForRecall[] = [];
  for (let i = 0; i < 3; i++) {
    pinned.push(mem({
      id: `used-${i}`,
      pinned: true,
      created_at: daysAgo(10),
      last_used_at: daysAgo(i + 1), // 1, 2, 3 days ago
    }));
  }
  pinned.push(mem({ id: "null-a", pinned: true, created_at: daysAgo(5), last_used_at: null }));
  pinned.push(mem({ id: "null-b", pinned: true, created_at: daysAgo(5), last_used_at: null }));

  const out = selectForPrompt(pinned, NOW, 3);
  assertEquals(out.length, 3);
  // Top 3 must be the used ones (NULL never beats a real timestamp here).
  assertEquals(out.map((m) => m.id), ["used-0", "used-1", "used-2"]);
});

Deno.test("selectForPrompt: tie-break stability — equal score sorts newer-created first, then id asc", () => {
  // Construct two unpinned with deliberately identical scores.
  // Same importance, same created_at, same usage → same score.
  const sharedTs = daysAgo(3);
  const a = mem({ id: "id-a", importance: 5, created_at: sharedTs });
  const b = mem({ id: "id-b", importance: 5, created_at: sharedTs });
  // Confirm scores really tie before relying on the comparator path.
  assertEquals(scoreMemory(a, NOW), scoreMemory(b, NOW));

  // Pass in [b, a] — input order should NOT determine output order.
  const out1 = selectForPrompt([b, a], NOW, 20);
  const out2 = selectForPrompt([a, b], NOW, 20);
  // Documented tiebreak: created_at desc, then id asc. created_at is equal,
  // so id-a precedes id-b.
  assertEquals(out1.map((m) => m.id), ["id-a", "id-b"]);
  assertEquals(out2.map((m) => m.id), ["id-a", "id-b"]);

  // And: when created_at differs, newer wins regardless of id.
  const newer = mem({ id: "id-z-newer", importance: 5, created_at: daysAgo(1) });
  const older = mem({ id: "id-a-older", importance: 5, created_at: daysAgo(1) });
  // To force a real score tie, override created_at-induced recency by making
  // them equal; vary id only.
  older.created_at = daysAgo(1);
  newer.created_at = daysAgo(0.5); // 0.5 days fresher → higher score, not a tie
  const out3 = selectForPrompt([older, newer], NOW, 20);
  assertEquals(out3[0].id, "id-z-newer");
});

Deno.test("selectForPrompt: limit = 0 returns []", () => {
  // Defensive: should not return pinned when budget is zero.
  const ms = [mem({ pinned: true }), mem({ pinned: false })];
  assertEquals(selectForPrompt(ms, NOW, 0), []);
});

Deno.test("selectForPrompt: pinned exactly fills budget — no unpinned slip in", () => {
  const pinned = Array.from({ length: 20 }, (_, i) =>
    mem({ id: `pin-${i}`, pinned: true, importance: 5, created_at: daysAgo(10) })
  );
  const fresh = mem({ id: "fresh", pinned: false, importance: 10, created_at: NOW.toISOString() });
  const out = selectForPrompt([fresh, ...pinned], NOW, 20);
  assertEquals(out.length, 20);
  assert(out.every((m) => m.pinned));
});

Deno.test("selectForPrompt: does not mutate input array or items", () => {
  const ms = [
    mem({ id: "x1", pinned: false, used_count: 0, last_used_at: null }),
    mem({ id: "x2", pinned: true, used_count: 0, last_used_at: null }),
  ];
  const before = JSON.parse(JSON.stringify(ms));
  const beforeOrder = ms.map((m) => m.id);
  selectForPrompt(ms, NOW, 20);
  assertEquals(ms.map((m) => m.id), beforeOrder, "input array order changed");
  assertEquals(ms, before, "input items mutated");
});
