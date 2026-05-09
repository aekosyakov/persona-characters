// Run with: deno test supabase/functions/_shared/rewards_catalog.test.ts
//
// Trimmed 2026-05-09: catalog-shape helpers moved to JSON bundles
// (see _shared/progression/index.ts). The remaining helper is
// `tierTransitionToLevel` — encodes tier upgrades into the negative
// `level` slot in user_level_up_events.

import { assertEquals } from "jsr:@std/assert@1";
import { tierTransitionToLevel } from "./rewards_catalog.ts";

Deno.test("tierTransitionToLevel: free → plus returns -1", () => {
  assertEquals(tierTransitionToLevel("free", "plus"), -1);
});

Deno.test("tierTransitionToLevel: plus → pro returns -2", () => {
  assertEquals(tierTransitionToLevel("plus", "pro"), -2);
});

Deno.test("tierTransitionToLevel: free → pro returns -3", () => {
  assertEquals(tierTransitionToLevel("free", "pro"), -3);
});

Deno.test("tierTransitionToLevel: same tier returns 0", () => {
  assertEquals(tierTransitionToLevel("plus", "plus"), 0);
  assertEquals(tierTransitionToLevel("free", "free"), 0);
  assertEquals(tierTransitionToLevel("pro", "pro"), 0);
});

Deno.test("tierTransitionToLevel: downgrade returns 0", () => {
  assertEquals(tierTransitionToLevel("pro", "free"), 0);
  assertEquals(tierTransitionToLevel("pro", "plus"), 0);
  assertEquals(tierTransitionToLevel("plus", "free"), 0);
});

Deno.test("tierTransitionToLevel: unknown tier strings degrade to 0", () => {
  // Defensive — tier strings come from DB and we don't want a typo to
  // emit a phantom event with a numeric value the cards don't render.
  assertEquals(tierTransitionToLevel("garbage", "plus"), -1); // garbage→0, plus→1: free→plus encoding
  assertEquals(tierTransitionToLevel("free", "garbage"), 0); // newRank ≤ prevRank
});
