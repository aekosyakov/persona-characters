// Deno tests for progression/index.ts.
// Run: deno test --no-check --allow-read supabase/functions/_shared/progression/index.test.ts
//
// These tests pin the contract that catalog edits should be safe:
//   - The ONLY place a reward's level lives is `rewards[].level` in the
//     personality JSON.
//   - Packs and modes are looked up with `level` derived from rewards;
//     the JSON should NOT carry a denormalized `level` field on them.
//   - Rituals expose `getRitualUnlockLevel(personality, ritualId)` so
//     `_shared/rituals.ts` can stop hardcoding the same number.
//
// If a future edit re-introduces drift (orphan pack, mismatched mode,
// or per-personality ritual desync), these tests should fail.

import { assertEquals, assertExists } from "jsr:@std/assert@1";
import {
  findRewardById,
  getCatalogTransitionsFromJson,
  getModesForPersonality,
  getPacksForPersonality,
  getProgressionCatalog,
  getRitualUnlockLevel,
  type Personality,
} from "./index.ts";

const PERSONALITIES: Personality[] = [
  "supportive",
  "mysterious",
  "intellectual",
  "provocative",
];

// ─── packs: level is derived from rewards, never stored ─────────────────────

Deno.test("getPacksForPersonality: every pack level matches its photo_pack reward level", () => {
  for (const p of PERSONALITIES) {
    const catalog = getProgressionCatalog(p);
    const packRewardLevel = new Map<string, number>();
    for (const r of catalog.rewards) {
      if (r.type === "photo_pack") {
        const packId = (r.payload as { pack_id: string }).pack_id;
        packRewardLevel.set(packId, r.level);
      }
    }
    const packs = getPacksForPersonality(p);
    for (const pack of packs) {
      const expected = packRewardLevel.get(pack.id);
      assertExists(
        expected,
        `[${p}] pack "${pack.id}" has no backing photo_pack reward`,
      );
      assertEquals(
        pack.level,
        expected,
        `[${p}] pack "${pack.id}": derived level mismatch`,
      );
    }
  }
});

// ─── modes: same contract ───────────────────────────────────────────────────

Deno.test("getModesForPersonality: every mode level matches its mode_unlock reward level", () => {
  for (const p of PERSONALITIES) {
    const catalog = getProgressionCatalog(p);
    const modeRewardLevel = new Map<string, number>();
    for (const r of catalog.rewards) {
      if (r.type === "mode_unlock") {
        const modeId = (r.payload as { mode_id: string }).mode_id;
        modeRewardLevel.set(modeId, r.level);
      }
    }
    const modes = getModesForPersonality(p);
    for (const mode of modes) {
      const expected = modeRewardLevel.get(mode.id);
      assertExists(
        expected,
        `[${p}] mode "${mode.id}" has no backing mode_unlock reward`,
      );
      assertEquals(
        mode.level,
        expected,
        `[${p}] mode "${mode.id}": derived level mismatch`,
      );
    }
  }
});

// ─── rituals: helper resolves ritual_unlock reward level ────────────────────

Deno.test("getRitualUnlockLevel: returns level from ritual_unlock reward", () => {
  for (const p of PERSONALITIES) {
    const catalog = getProgressionCatalog(p);
    for (const r of catalog.rewards) {
      if (r.type !== "ritual_unlock") continue;
      const ritualId = (r.payload as { ritual_id: string }).ritual_id;
      assertEquals(
        getRitualUnlockLevel(p, ritualId),
        r.level,
        `[${p}] ritual "${ritualId}": helper level mismatch`,
      );
    }
  }
});

Deno.test("getRitualUnlockLevel: returns null for unknown ritual_id", () => {
  assertEquals(getRitualUnlockLevel("supportive", "does_not_exist"), null);
});

// ─── cross-personality consistency for rituals ──────────────────────────────
//
// rituals.ts is personality-agnostic today, so a ritual that lives in one
// personality's JSON must live in all four at the same level. If product
// later wants per-personality ritual unlock levels, drop this test and
// make rituals.ts personality-aware at every call site.

Deno.test("ritual_unlock levels agree across all personalities", () => {
  const byRitual = new Map<string, Map<Personality, number>>();
  for (const p of PERSONALITIES) {
    const catalog = getProgressionCatalog(p);
    for (const r of catalog.rewards) {
      if (r.type !== "ritual_unlock") continue;
      const id = (r.payload as { ritual_id: string }).ritual_id;
      const inner = byRitual.get(id) ?? new Map<Personality, number>();
      inner.set(p, r.level);
      byRitual.set(id, inner);
    }
  }
  for (const [ritualId, levelsByPersonality] of byRitual) {
    const uniq = new Set(levelsByPersonality.values());
    assertEquals(
      uniq.size,
      1,
      `ritual "${ritualId}" desync across personalities: ${
        JSON.stringify([...levelsByPersonality])
      }`,
    );
    assertEquals(
      levelsByPersonality.size,
      PERSONALITIES.length,
      `ritual "${ritualId}" missing in some personalities: ${
        JSON.stringify([...levelsByPersonality.keys()])
      }`,
    );
  }
});

// ─── shape guards: orphans would surprise us at production runtime ─────────

Deno.test("no orphan packs: every packs[].id has a photo_pack reward", () => {
  for (const p of PERSONALITIES) {
    const catalog = getProgressionCatalog(p);
    const have = new Set(
      catalog.rewards
        .filter((r) => r.type === "photo_pack")
        .map((r) => (r.payload as { pack_id: string }).pack_id),
    );
    const packs = getPacksForPersonality(p);
    for (const pack of packs) {
      assertEquals(
        have.has(pack.id),
        true,
        `[${p}] packs[].id "${pack.id}" lacks a photo_pack reward`,
      );
    }
  }
});

Deno.test("no orphan modes: every modes[].id has a mode_unlock reward", () => {
  for (const p of PERSONALITIES) {
    const catalog = getProgressionCatalog(p);
    const have = new Set(
      catalog.rewards
        .filter((r) => r.type === "mode_unlock")
        .map((r) => (r.payload as { mode_id: string }).mode_id),
    );
    const modes = getModesForPersonality(p);
    for (const mode of modes) {
      assertEquals(
        have.has(mode.id),
        true,
        `[${p}] modes[].id "${mode.id}" lacks a mode_unlock reward`,
      );
    }
  }
});

// ─── existing public surface still works (regression guards) ───────────────

Deno.test("findRewardById: finds known reward by id", () => {
  const r = findRewardById("supportive", "milestone_lv50");
  assertExists(r);
  assertEquals(r.level, 50);
  assertEquals(r.type, "milestone_credits");
});

Deno.test("getCatalogTransitionsFromJson: returns rewards in (prev, new], filtered by tier", () => {
  const fired = getCatalogTransitionsFromJson("supportive", 9, 12, "free");
  // lvl 10 milestone + lvl 12 pack_food should both fire on a free user.
  const ids = fired.map((r) => r.id).sort();
  assertEquals(
    ids.includes("milestone_lv10"),
    true,
    "milestone_lv10 missing from transition",
  );
  assertEquals(
    ids.includes("pack_food"),
    true,
    "pack_food missing from transition",
  );
});

// ─── cadence: graduated gap rule per 2026-05-16 redesign ───────────────────
//
// For any two adjacent reward beats (photo_pack, mode_unlock, or
// milestone_credits) within a single personality catalog:
//   - if B.level <= 30:  B.level - A.level <= 3
//   - if B.level >  30:  B.level - A.level <= 6
// Spec: docs/superpowers/specs/2026-05-16-reward-cadence-redesign-design.md

Deno.test("cadence: every adjacent reward pair respects the graduated gap rule", () => {
  const COUNTED_TYPES = new Set([
    "photo_pack",
    "mode_unlock",
    "milestone_credits",
  ]);
  for (const p of PERSONALITIES) {
    const catalog = getProgressionCatalog(p);
    const beats = catalog.rewards
      .filter((r) => COUNTED_TYPES.has(r.type))
      .map((r) => ({ id: r.id, level: r.level }))
      .sort((a, b) => a.level - b.level);
    for (let i = 1; i < beats.length; i++) {
      const a = beats[i - 1];
      const b = beats[i];
      const gap = b.level - a.level;
      const limit = b.level <= 30 ? 3 : 6;
      assertEquals(
        gap <= limit,
        true,
        `[${p}] gap ${a.id}(Lv${a.level}) → ${b.id}(Lv${b.level}) = ${gap}, limit ${limit}`,
      );
    }
  }
});
