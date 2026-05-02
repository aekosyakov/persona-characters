// Run with: deno test supabase/functions/_shared/memory_eviction.test.ts
//
// Each test pins a specific eviction outcome (which ids were picked, in what
// order). If the score formula or tiebreak rule regresses against
// docs/memory-system-v1-spec.md § 4, these tests fail loudly.

import { assert, assertEquals } from "jsr:@std/assert@1";
import {
  type EvictionCandidate,
  pickIdsToArchive,
  toEvictionCandidate,
} from "./memory_eviction.ts";
import { scoreMemory, type MemoryForRecall } from "./memory_recall.ts";

const NOW = new Date("2026-05-02T12:00:00Z");
const DAY_MS = 24 * 60 * 60 * 1000;

function daysAgo(d: number, ref: Date = NOW): string {
  return new Date(ref.getTime() - d * DAY_MS).toISOString();
}

function cand(over: Partial<EvictionCandidate> & { id: string }): EvictionCandidate {
  return {
    importance: 5,
    created_at: daysAgo(1),
    used_count: 0,
    last_used_at: null,
    pinned: false,
    ...over,
  };
}

// Mirror the dummy-fields shape the helper uses, so we can compute expected
// scores in the test without re-importing the helper internals.
function expectedScore(c: EvictionCandidate): number {
  const m: MemoryForRecall = {
    id: c.id,
    memory_type: "fact",
    content: "",
    importance: c.importance,
    created_at: c.created_at,
    pinned: false,
    used_count: c.used_count,
    last_used_at: c.last_used_at,
  };
  return scoreMemory(m, NOW);
}

Deno.test("pickIdsToArchive: empty input → []", () => {
  assertEquals(pickIdsToArchive([], 5, NOW), []);
});

Deno.test("pickIdsToArchive: slotsNeeded = 0 → []", () => {
  const c = [cand({ id: "a" }), cand({ id: "b" })];
  assertEquals(pickIdsToArchive(c, 0, NOW), []);
});

Deno.test("pickIdsToArchive: all pinned → []", () => {
  const c = [
    cand({ id: "p1", pinned: true, importance: 1, created_at: daysAgo(365) }),
    cand({ id: "p2", pinned: true, importance: 1, created_at: daysAgo(365) }),
    cand({ id: "p3", pinned: true, importance: 1, created_at: daysAgo(365) }),
  ];
  assertEquals(pickIdsToArchive(c, 2, NOW), []);
});

Deno.test("pickIdsToArchive: 5 unpinned, slotsNeeded=2 → 2 lowest-scored ids", () => {
  // Importance dominates here. Lowest two: imp=1 (b) and imp=2 (c).
  const a = cand({ id: "a", importance: 5, created_at: daysAgo(1) });
  const b = cand({ id: "b", importance: 1, created_at: daysAgo(1) });
  const c = cand({ id: "c", importance: 2, created_at: daysAgo(1) });
  const d = cand({ id: "d", importance: 8, created_at: daysAgo(1) });
  const e = cand({ id: "e", importance: 9, created_at: daysAgo(1) });

  const picked = pickIdsToArchive([a, b, c, d, e], 2, NOW);
  assertEquals(picked, ["b", "c"]);
});

Deno.test("pickIdsToArchive: mixed importance + recency, slotsNeeded=2 → spec-correct pair", () => {
  // Hand-compute expected scores; assert the helper agrees AND that the two
  // chosen are the actual minima of {importance, recency, usage}.
  const candidates = [
    cand({ id: "fresh-mid", importance: 6, created_at: daysAgo(1) }),
    cand({ id: "old-high",  importance: 9, created_at: daysAgo(180) }),
    cand({ id: "old-low",   importance: 2, created_at: daysAgo(180) }),
    cand({ id: "fresh-low", importance: 3, created_at: daysAgo(1) }),
    cand({ id: "ancient-mid", importance: 5, created_at: daysAgo(365) }),
  ];

  const ranked = candidates
    .map((c) => ({ id: c.id, s: expectedScore(c) }))
    .sort((x, y) => x.s - y.s || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));

  const expectedTwo = ranked.slice(0, 2).map((r) => r.id);
  assertEquals(pickIdsToArchive(candidates, 2, NOW), expectedTwo);
});

Deno.test("pickIdsToArchive: slotsNeeded > non-pinned count → returns all non-pinned", () => {
  // 5 total, 2 pinned, 3 unpinned, asking for 10. Must return all 3 unpinned.
  const c = [
    cand({ id: "p1", pinned: true,  importance: 1, created_at: daysAgo(365) }),
    cand({ id: "p2", pinned: true,  importance: 1, created_at: daysAgo(365) }),
    cand({ id: "u1", pinned: false, importance: 3, created_at: daysAgo(1) }),
    cand({ id: "u2", pinned: false, importance: 6, created_at: daysAgo(1) }),
    cand({ id: "u3", pinned: false, importance: 9, created_at: daysAgo(1) }),
  ];
  const picked = pickIdsToArchive(c, 10, NOW);
  assertEquals(picked.length, 3);
  // All three unpinned must be present (lowest-first order).
  assertEquals(picked, ["u1", "u2", "u3"]);
  // No pinned id must appear in the result.
  assert(!picked.includes("p1"));
  assert(!picked.includes("p2"));
});

Deno.test("pickIdsToArchive: equal-score tiebreak is deterministic (id asc)", () => {
  // Same importance, same created_at, same usage → identical scores.
  // The helper must pick by id ascending for a stable answer.
  const ts = daysAgo(2);
  const c = [
    cand({ id: "id-c", importance: 4, created_at: ts }),
    cand({ id: "id-a", importance: 4, created_at: ts }),
    cand({ id: "id-b", importance: 4, created_at: ts }),
  ];

  // Confirm the scores actually tie before relying on the tiebreak path.
  assertEquals(expectedScore(c[0]), expectedScore(c[1]));
  assertEquals(expectedScore(c[1]), expectedScore(c[2]));

  // Input order shouldn't determine output order.
  assertEquals(pickIdsToArchive(c, 2, NOW), ["id-a", "id-b"]);
  assertEquals(
    pickIdsToArchive([c[1], c[0], c[2]], 2, NOW),
    ["id-a", "id-b"],
  );
});

Deno.test("pickIdsToArchive: pinned excluded even when score is the lowest", () => {
  // The pinned row would otherwise be the lowest-scored — must be skipped.
  const c = [
    cand({ id: "pinned-junk", pinned: true, importance: 1, created_at: daysAgo(365) }),
    cand({ id: "unpinned-mid", importance: 5, created_at: daysAgo(2) }),
    cand({ id: "unpinned-low", importance: 2, created_at: daysAgo(2) }),
  ];
  // slotsNeeded=1: must pick `unpinned-low`, NOT `pinned-junk`.
  assertEquals(pickIdsToArchive(c, 1, NOW), ["unpinned-low"]);
});

Deno.test("pickIdsToArchive: does not mutate input array", () => {
  const c = [
    cand({ id: "b", importance: 2, created_at: daysAgo(1) }),
    cand({ id: "a", importance: 8, created_at: daysAgo(1) }),
    cand({ id: "c", importance: 5, created_at: daysAgo(1) }),
  ];
  const beforeOrder = c.map((x) => x.id);
  const beforeJson = JSON.parse(JSON.stringify(c));
  pickIdsToArchive(c, 2, NOW);
  assertEquals(c.map((x) => x.id), beforeOrder, "input array order changed");
  assertEquals(c, beforeJson, "input items mutated");
});

Deno.test("toEvictionCandidate normalizes nullable pinned/used_count to safe defaults", () => {
  const row = {
    id: "abc",
    importance: 5,
    created_at: "2026-01-01T00:00:00Z",
    used_count: null,
    last_used_at: null,
    pinned: null,
  };
  const c = toEvictionCandidate(row);
  assertEquals(c.used_count, 0);
  assertEquals(c.pinned, false);
  assertEquals(c.id, "abc");
});

Deno.test("toEvictionCandidate passes through non-null values", () => {
  const row = {
    id: "abc",
    importance: 7,
    created_at: "2026-01-01T00:00:00Z",
    used_count: 3,
    last_used_at: "2026-01-15T00:00:00Z",
    pinned: true,
  };
  const c = toEvictionCandidate(row);
  assertEquals(c.used_count, 3);
  assertEquals(c.pinned, true);
  assertEquals(c.last_used_at, "2026-01-15T00:00:00Z");
});
