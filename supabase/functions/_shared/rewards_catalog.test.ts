// Run with: deno test supabase/functions/_shared/rewards_catalog.test.ts
//
// Regression tests for the V1 reward catalog pure helpers. Each test pins a
// real spec rule — if a test fails, the formula or selection order regressed
// against docs/superpowers/specs/2026-05-02-reward-catalog-design.md (sub-spec
// A § 3). No IO, no mocks; the tier/level args are passed explicitly so wall-
// clock time can't drift the assertions. Mirrors the style of
// memory_recall.test.ts from Memory V1.

import { assertEquals } from "jsr:@std/assert@1";
import {
  type CatalogRow,
  availableNow,
  getCatalogTransitions,
  getRewardsAtLevel,
  getTierUpgradeRewards,
  tierRank,
  tierTransitionToLevel,
} from "./rewards_catalog.ts";

// ─────────────────────────────────────────────────────────────────────────
// Fixture — subset of the planned 17-row V1 catalog. Deliberately exercises
// every code path: free vs plus vs unlimited tier_required, multiple rows at
// the same level (display_order tiebreak), and rows distributed across the
// level range to test multi-level transitions. Cast to CatalogRow[] per spec.
// ─────────────────────────────────────────────────────────────────────────

const CATALOG: CatalogRow[] = [
  // Level 1 — three rows at the same level to exercise tiebreak ordering.
  // display_order=0 for both astrology and rockstar, royalty has do=1.
  // Within do=0, id ASC means "mode_astrology" < "mode_rockstar".
  {
    id: "mode_astrology",
    level: 1,
    tier_required: "unlimited",
    category: "style",
    type: "mode_unlock",
    payload: { mode: "astrology" },
    flavor_key: "mode_astrology_unlock",
    display_order: 0,
  },
  {
    id: "mode_rockstar",
    level: 1,
    tier_required: "plus",
    category: "style",
    type: "mode_unlock",
    payload: { mode: "rockstar" },
    flavor_key: "mode_rockstar_unlock",
    display_order: 0,
  },
  {
    id: "mode_royalty",
    level: 1,
    tier_required: "plus",
    category: "style",
    type: "mode_unlock",
    payload: { mode: "royalty" },
    flavor_key: "mode_royalty_unlock",
    display_order: 1,
  },
  // Level 5 — single free reward.
  {
    id: "feature_photos_unlock",
    level: 5,
    tier_required: "free",
    category: "photo",
    type: "feature_unlock",
    payload: { feature: "photos" },
    flavor_key: "feature_photos_unlock",
    display_order: 0,
  },
  // Level 6 — free mode unlock.
  {
    id: "mode_poetic",
    level: 6,
    tier_required: "free",
    category: "style",
    type: "mode_unlock",
    payload: { mode: "poetic" },
    flavor_key: "mode_poetic_unlock",
    display_order: 0,
  },
  // Level 18 — free mode unlock (Vampire).
  {
    id: "mode_vampire",
    level: 18,
    tier_required: "free",
    category: "style",
    type: "mode_unlock",
    payload: { mode: "vampire" },
    flavor_key: "mode_vampire_unlock",
    display_order: 0,
  },
];

// ─────────────────────────────────────────────────────────────────────────
// tierRank — rank lookup with safe default
// ─────────────────────────────────────────────────────────────────────────

Deno.test("tierRank: free → 0", () => {
  assertEquals(tierRank("free"), 0);
});

Deno.test("tierRank: plus → 1", () => {
  assertEquals(tierRank("plus"), 1);
});

Deno.test("tierRank: unlimited → 2", () => {
  assertEquals(tierRank("unlimited"), 2);
});

Deno.test("tierRank: unknown tier defaults to 0", () => {
  assertEquals(tierRank("not_a_tier"), 0);
});

Deno.test("tierRank: empty string defaults to 0", () => {
  assertEquals(tierRank(""), 0);
});

// ─────────────────────────────────────────────────────────────────────────
// availableNow — both gates (level + tier) must pass
// ─────────────────────────────────────────────────────────────────────────

Deno.test("availableNow: level === reward.level returns true (Vampire @18)", () => {
  const vampire = CATALOG.find((r) => r.id === "mode_vampire")!;
  assertEquals(availableNow(vampire, 18, "free"), true);
});

Deno.test("availableNow: level === reward.level - 1 returns false", () => {
  const vampire = CATALOG.find((r) => r.id === "mode_vampire")!;
  assertEquals(availableNow(vampire, 17, "free"), false);
});

Deno.test("availableNow: premium reward (Rockstar plus-only) with free tier returns false", () => {
  const rockstar = CATALOG.find((r) => r.id === "mode_rockstar")!;
  assertEquals(availableNow(rockstar, 50, "free"), false);
});

Deno.test("availableNow: premium reward with plus tier returns true at level 1", () => {
  const rockstar = CATALOG.find((r) => r.id === "mode_rockstar")!;
  assertEquals(availableNow(rockstar, 1, "plus"), true);
});

Deno.test("availableNow: unlimited-only (Astrology) with plus tier returns false", () => {
  const astrology = CATALOG.find((r) => r.id === "mode_astrology")!;
  assertEquals(availableNow(astrology, 1, "plus"), false);
});

Deno.test("availableNow: unlimited-only with unlimited tier returns true", () => {
  const astrology = CATALOG.find((r) => r.id === "mode_astrology")!;
  assertEquals(availableNow(astrology, 1, "unlimited"), true);
});

// ─────────────────────────────────────────────────────────────────────────
// getRewardsAtLevel — exact-level filter + display_order/id tiebreak
// ─────────────────────────────────────────────────────────────────────────

Deno.test("getRewardsAtLevel: returns only rewards at exact level", () => {
  const out = getRewardsAtLevel(CATALOG, 5);
  assertEquals(out.map((r) => r.id), ["feature_photos_unlock"]);
});

Deno.test("getRewardsAtLevel: empty when no rewards at level", () => {
  assertEquals(getRewardsAtLevel(CATALOG, 7), []);
});

Deno.test(
  "getRewardsAtLevel: sorts by display_order ASC then id ASC at same level",
  () => {
    // At level 1: astrology(do=0), rockstar(do=0), royalty(do=1).
    // Among do=0 ties, id ASC → astrology, rockstar; royalty last (do=1).
    const out = getRewardsAtLevel(CATALOG, 1);
    assertEquals(out.map((r) => r.id), [
      "mode_astrology",
      "mode_rockstar",
      "mode_royalty",
    ]);
  },
);

// ─────────────────────────────────────────────────────────────────────────
// getCatalogTransitions — half-open (prevLevel, newLevel] window with tier filter
// ─────────────────────────────────────────────────────────────────────────

Deno.test("getCatalogTransitions: prev === new returns []", () => {
  assertEquals(getCatalogTransitions(CATALOG, 5, 5, "free"), []);
});

Deno.test("getCatalogTransitions: new < prev returns []", () => {
  assertEquals(getCatalogTransitions(CATALOG, 10, 5, "free"), []);
});

Deno.test("getCatalogTransitions: single-level cross 17 → 18 returns Vampire", () => {
  const out = getCatalogTransitions(CATALOG, 17, 18, "free");
  assertEquals(out.map((r) => r.id), ["mode_vampire"]);
});

Deno.test(
  "getCatalogTransitions: multi-level cross 4 → 6 returns photos_unlock (Lv5) then mode_poetic (Lv6)",
  () => {
    const out = getCatalogTransitions(CATALOG, 4, 6, "free");
    assertEquals(out.map((r) => r.id), ["feature_photos_unlock", "mode_poetic"]);
  },
);

Deno.test(
  "getCatalogTransitions: tier filter — 0 → 30 with free tier excludes premium-tier modes",
  () => {
    const out = getCatalogTransitions(CATALOG, 0, 30, "free");
    // None of the level-1 modes survive (all premium); only the free rows do.
    assertEquals(out.map((r) => r.id), [
      "feature_photos_unlock", // Lv 5
      "mode_poetic",           // Lv 6
      "mode_vampire",          // Lv 18
    ]);
  },
);

Deno.test("getCatalogTransitions: results sorted by level ascending", () => {
  const out = getCatalogTransitions(CATALOG, 0, 30, "unlimited");
  // unlimited tier sees everything in the (0, 30] window.
  // Level 1 rows in display_order/id order, then 5, 6, 18.
  assertEquals(out.map((r) => r.id), [
    "mode_astrology",        // Lv 1, do=0, id < rockstar
    "mode_rockstar",         // Lv 1, do=0
    "mode_royalty",          // Lv 1, do=1
    "feature_photos_unlock", // Lv 5
    "mode_poetic",           // Lv 6
    "mode_vampire",          // Lv 18
  ]);
  // And specifically: levels are non-decreasing.
  const levels = out.map((r) => r.level);
  for (let i = 1; i < levels.length; i++) {
    if (levels[i] < levels[i - 1]) {
      throw new Error(
        `levels not ascending at index ${i}: ${levels.join(",")}`,
      );
    }
  }
});

// ─────────────────────────────────────────────────────────────────────────
// getTierUpgradeRewards — newly available because of a tier bump only
// ─────────────────────────────────────────────────────────────────────────

Deno.test("getTierUpgradeRewards: free → plus returns Rockstar + Royalty (no Pro/unlimited)", () => {
  const out = getTierUpgradeRewards(CATALOG, "free", "plus", 50);
  // Level filter passes (user is at 50). Tier window is (0, 1].
  // Only plus-required rows qualify: Rockstar + Royalty. Astrology stays
  // gated behind unlimited.
  const ids = out.map((r) => r.id).sort();
  assertEquals(ids, ["mode_rockstar", "mode_royalty"]);
});

Deno.test("getTierUpgradeRewards: plus → unlimited returns only Astrology", () => {
  const out = getTierUpgradeRewards(CATALOG, "plus", "unlimited", 50);
  const ids = out.map((r) => r.id).sort();
  assertEquals(ids, ["mode_astrology"]);
});

Deno.test("getTierUpgradeRewards: free → unlimited returns Rockstar + Royalty + Astrology", () => {
  const out = getTierUpgradeRewards(CATALOG, "free", "unlimited", 50);
  const ids = out.map((r) => r.id).sort();
  assertEquals(ids, ["mode_astrology", "mode_rockstar", "mode_royalty"]);
});

Deno.test("getTierUpgradeRewards: same tier returns []", () => {
  assertEquals(getTierUpgradeRewards(CATALOG, "plus", "plus", 50), []);
});

Deno.test("getTierUpgradeRewards: downgrade returns []", () => {
  assertEquals(getTierUpgradeRewards(CATALOG, "unlimited", "free", 50), []);
});

Deno.test(
  "getTierUpgradeRewards: filters by user level — locked rewards stay hidden",
  () => {
    // Add a hypothetical premium high-level reward at Lv 25 to verify filter.
    const extended: CatalogRow[] = [
      ...CATALOG,
      {
        id: "mode_future_premium",
        level: 25,
        tier_required: "plus",
        category: "style",
        type: "mode_unlock",
        payload: { mode: "future" },
        flavor_key: "mode_future_premium_unlock",
        display_order: 0,
      },
    ];
    const out = getTierUpgradeRewards(extended, "free", "plus", 10);
    const ids = out.map((r) => r.id).sort();
    // Lv-1 plus rewards are reachable; the Lv-25 one is not.
    assertEquals(ids, ["mode_rockstar", "mode_royalty"]);
  },
);

// ─────────────────────────────────────────────────────────────────────────
// tierTransitionToLevel — encoding for user_level_up_events.level (negative)
// ─────────────────────────────────────────────────────────────────────────

Deno.test("tierTransitionToLevel: free → plus returns -1", () => {
  assertEquals(tierTransitionToLevel("free", "plus"), -1);
});

Deno.test("tierTransitionToLevel: plus → unlimited returns -2", () => {
  assertEquals(tierTransitionToLevel("plus", "unlimited"), -2);
});

Deno.test("tierTransitionToLevel: free → unlimited returns -3", () => {
  assertEquals(tierTransitionToLevel("free", "unlimited"), -3);
});

Deno.test("tierTransitionToLevel: same tier returns 0", () => {
  assertEquals(tierTransitionToLevel("plus", "plus"), 0);
  assertEquals(tierTransitionToLevel("free", "free"), 0);
  assertEquals(tierTransitionToLevel("unlimited", "unlimited"), 0);
});

Deno.test("tierTransitionToLevel: downgrade returns 0", () => {
  assertEquals(tierTransitionToLevel("unlimited", "free"), 0);
  assertEquals(tierTransitionToLevel("unlimited", "plus"), 0);
  assertEquals(tierTransitionToLevel("plus", "free"), 0);
});
