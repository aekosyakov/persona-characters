// Run with: deno test supabase/functions/_shared/photo_request_resolver.test.ts
//
// Regression tests for the photo-request resolver. Each test pins a real
// production bug shape — see photo_request_resolver.ts header comment for
// the bug-by-bug story.

import { assertEquals, assertNotEquals } from "jsr:@std/assert@1";
import {
  resolvePhotoSubcategory,
  resolveOutfit,
} from "./photo_request_resolver.ts";

// ─────────────────────────────────────────────────────────────────────────
// resolvePhotoSubcategory — the suggestion-chip "selfie_default" → real id
// ─────────────────────────────────────────────────────────────────────────

Deno.test("resolvePhotoSubcategory: known subcategory preserved as-is", () => {
  // A real PHOTO_MENU id like 'selfie_walk' should NOT be remapped — only
  // unknown ids fall through to the random pick.
  const r = resolvePhotoSubcategory({ category: "selfie", subcategory: "selfie_walk" });
  assertEquals(r.subcategory, "selfie_walk");
  // scene_hint comes from SELFIE_SCENES[selfie_walk] — non-empty.
  assertNotEquals(r.sceneHint, "");
  assertNotEquals(r.sceneHint, "undefined");
});

Deno.test("resolvePhotoSubcategory: 'selfie_default' (suggestion chip) → real selfie subcategory", () => {
  // BUG: client suggestion chips send subcategory='selfie_default' which is
  // NOT in PHOTO_MENU. The fix is to remap unknown ids to a real one.
  const r = resolvePhotoSubcategory(
    { category: "selfie", subcategory: "selfie_default" },
    () => 0, // deterministic — first selfie subcategory
  );
  // The result must be a REAL id, not the bogus input.
  assertNotEquals(r.subcategory, "selfie_default");
  // And it must start with "selfie_" because that's the requested category.
  assertEquals(r.subcategory.startsWith("selfie_"), true);
  // scene_hint must be set (the original bug was undefined here).
  assertNotEquals(r.sceneHint, "");
});

Deno.test("resolvePhotoSubcategory: unknown subcategory + category=place → real place id", () => {
  // For unknown subcategory in 'place' category, pick from place pool, not selfie.
  const r = resolvePhotoSubcategory(
    { category: "place", subcategory: "place_bogus" },
    () => 0,
  );
  assertEquals(r.subcategory.startsWith("place_"), true);
});

Deno.test("resolvePhotoSubcategory: scene_hint INVARIANT — never empty, never 'undefined'", () => {
  // The whole point of this resolver is to guarantee scene_hint is a real
  // string before it reaches Gemini. Run a bunch of inputs through it and
  // assert the invariant holds for every one.
  const inputs = [
    { category: "selfie", subcategory: "selfie_walk" },
    { category: "selfie", subcategory: "selfie_default" },
    { category: "selfie", subcategory: "" },
    { category: "place", subcategory: "place_room" },
    { category: "place", subcategory: "totally_made_up" },
    { category: "", subcategory: "" },
    { category: "nonexistent", subcategory: "also_nonexistent" },
  ];
  for (const input of inputs) {
    const r = resolvePhotoSubcategory(input, () => 0);
    if (r.sceneHint.length === 0) {
      throw new Error(`empty sceneHint for input ${JSON.stringify(input)}`);
    }
    if (r.sceneHint === "undefined") {
      throw new Error(`literal 'undefined' string for input ${JSON.stringify(input)}`);
    }
  }
});

Deno.test("resolvePhotoSubcategory: idempotent — running on result returns same subcategory", () => {
  // Once resolved, the subcategory is real → next call returns the same id.
  // No unbounded remap chain.
  const r1 = resolvePhotoSubcategory(
    { category: "selfie", subcategory: "selfie_default" },
    () => 0,
  );
  const r2 = resolvePhotoSubcategory(
    { category: "selfie", subcategory: r1.subcategory },
    () => 0,
  );
  assertEquals(r1.subcategory, r2.subcategory);
});

Deno.test("resolvePhotoSubcategory: deterministic with injected pickRandom (test reproducibility)", () => {
  // The default pickRandom uses Math.random; tests inject one for
  // reproducibility. This test pins that the injection actually works.
  const r0 = resolvePhotoSubcategory(
    { category: "selfie", subcategory: "selfie_default" },
    () => 0,
  );
  const r0Again = resolvePhotoSubcategory(
    { category: "selfie", subcategory: "selfie_default" },
    () => 0,
  );
  assertEquals(r0.subcategory, r0Again.subcategory);

  const r1 = resolvePhotoSubcategory(
    { category: "selfie", subcategory: "selfie_default" },
    () => 1,
  );
  // Different pick index → different (or possibly same if pool small) result;
  // we just want to confirm the picker is wired through.
  assertEquals(typeof r1.subcategory, "string");
});

// ─────────────────────────────────────────────────────────────────────────
// resolveOutfit — outfit-once + place/pov no-outfit
// ─────────────────────────────────────────────────────────────────────────

Deno.test("resolveOutfit: category=place → null (no person in frame)", () => {
  // Place / atmosphere photos don't have a person → no outfit needed.
  // Calling pickOutfit anyway would put random clothing into a prompt
  // that has nobody to wear it.
  assertEquals(resolveOutfit("place_room", "place", "female"), null);
});

Deno.test("resolveOutfit: subcategory='more' → null (resolution deferred)", () => {
  // 'more' is a pseudo-subcategory for "send another photo" — it gets
  // resolved to a real subcategory later in chat_core. Calling
  // pickOutfit("more") would hit the broken FALLBACK pool.
  assertEquals(resolveOutfit("more", "selfie", "female"), null);
});

Deno.test("resolveOutfit: known subcategory → returns a non-empty outfit string", () => {
  const outfit = resolveOutfit("selfie_walk", "selfie", "female");
  assertNotEquals(outfit, null);
  assertNotEquals(outfit, "");
});

Deno.test("resolveOutfit: gender female and male return outfit (different pools, both valid)", () => {
  const f = resolveOutfit("selfie_walk", "selfie", "female");
  const m = resolveOutfit("selfie_walk", "selfie", "male");
  // Both should be non-null. Pools differ but type is the same.
  assertNotEquals(f, null);
  assertNotEquals(m, null);
});

Deno.test("resolveOutfit: outfit string never includes the literal word 'undefined'", () => {
  // Defensive: if pickOutfit ever returned undefined the template literal
  // downstream would coerce it to "undefined". This test pins the
  // invariant that resolveOutfit returns either null or a real string.
  const outfit = resolveOutfit("selfie_walk", "selfie", "female");
  assertEquals(typeof outfit, "string");
  assertEquals(outfit?.includes("undefined"), false);
});
