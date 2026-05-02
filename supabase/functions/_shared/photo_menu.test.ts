// supabase/functions/_shared/photo_menu.test.ts
//
// Tests for sub-spec D additions: SCENE_PACKS, SLUG_ALIASES, helpers, chip
// metadata completeness, and canUsePhotoSubcategory validation.

import { assertEquals } from "https://deno.land/std@0.220.0/assert/mod.ts";
import {
  PHOTO_MENU,
  SCENE_PACKS,
  getChipsForPack,
  getNextUnlockingPack,
  canUsePhotoSubcategory,
  SLUG_ALIASES,
  findSubcategoryById,
} from "./photo_menu.ts";

Deno.test("SCENE_PACKS: 12 packs with monotonic levels", () => {
  assertEquals(SCENE_PACKS.length, 12);
  for (let i = 1; i < SCENE_PACKS.length; i++) {
    if (SCENE_PACKS[i].unlockLevel <= SCENE_PACKS[i - 1].unlockLevel) {
      throw new Error(`packs not monotonic at index ${i}: ${SCENE_PACKS[i].id}`);
    }
  }
  assertEquals(SCENE_PACKS[0].id, "base");
  assertEquals(SCENE_PACKS[0].unlockLevel, 1);
  assertEquals(SCENE_PACKS[SCENE_PACKS.length - 1].id, "cinematic");
  assertEquals(SCENE_PACKS[SCENE_PACKS.length - 1].unlockLevel, 40);
});

Deno.test("getNextUnlockingPack: returns next pack above userLevel", () => {
  assertEquals(getNextUnlockingPack(0)?.id, "base");
  assertEquals(getNextUnlockingPack(1)?.id, "night");
  assertEquals(getNextUnlockingPack(4)?.id, "night");
  assertEquals(getNextUnlockingPack(5)?.id, "weather");
  assertEquals(getNextUnlockingPack(40), null);
  assertEquals(getNextUnlockingPack(99), null);
});

Deno.test("SLUG_ALIASES: 3 documented renames", () => {
  assertEquals(SLUG_ALIASES.mood_lonely, "mood_lonely_hours");
  assertEquals(SLUG_ALIASES.outfit_office, "outfit_work");
  assertEquals(SLUG_ALIASES.place_cafe, "place_cafe_nearby");
});

Deno.test("canUsePhotoSubcategory: unknown subcategory", () => {
  const result = canUsePhotoSubcategory({
    subcategoryId: "nonsense_chip",
    userLevel: 99,
    subscriptionTier: "pro",
    platform: "web",
    characterCanon: {},
    cityKnown: true,
    connectedIntegrations: [],
  });
  if (result.ok) throw new Error("expected reject");
  assertEquals(result.reason, "unknown");
});

Deno.test("canUsePhotoSubcategory: alias resolution", () => {
  const result = canUsePhotoSubcategory({
    subcategoryId: "mood_lonely",
    userLevel: 99,
    subscriptionTier: "pro",
    platform: "web",
    characterCanon: {},
    cityKnown: true,
    connectedIntegrations: [],
  });
  if (!result.ok) throw new Error(`expected ok, got reason=${result.reason}`);
  assertEquals(result.sub.id, "mood_lonely_hours");
});

Deno.test("findSubcategoryById: alias resolves to canonical", () => {
  const found = findSubcategoryById("mood_lonely");
  if (!found) throw new Error("alias not found");
  assertEquals(found.sub.id, "mood_lonely_hours");
});

// ---------------------------------------------------------------------------
// Sub-spec D Task 5 additions: chip count, metadata completeness, deletions,
// renames, spicy mobile-hidden invariant.
// ---------------------------------------------------------------------------

Deno.test("PHOTO_MENU: total chip count matches sub-spec D", () => {
  let total = 0;
  for (const cat of PHOTO_MENU) total += cat.subcategories.length;
  // 20 selfie + 18 outfit + 15 place + 14 mood + 7 spicy = 74 chips
  // (Plan stated 73; mood is 14 because mood_lonely renamed [same count],
  //  mood_hot deleted [-1], mood_confident added [+1] → net 14.)
  assertEquals(total, 74);
});

Deno.test("PHOTO_MENU: every chip has required metadata", () => {
  for (const cat of PHOTO_MENU) {
    for (const sub of cat.subcategories) {
      if (!sub.packId) throw new Error(`chip ${sub.id} missing packId`);
      if (typeof sub.unlockLevel !== "number") throw new Error(`chip ${sub.id} missing unlockLevel`);
      if (!sub.category) throw new Error(`chip ${sub.id} missing category`);
      if (!sub.visibility) throw new Error(`chip ${sub.id} missing visibility`);
      if (!sub.availability) throw new Error(`chip ${sub.id} missing availability`);
    }
  }
});

Deno.test("PHOTO_MENU: spicy chips all hidden on mobile", () => {
  const spicyCat = PHOTO_MENU.find((c) => c.id === "spicy");
  if (!spicyCat) throw new Error("spicy category missing");
  for (const sub of spicyCat.subcategories) {
    assertEquals(sub.visibility?.mobile, "hidden", `spicy chip ${sub.id} visible on mobile`);
  }
});

Deno.test("PHOTO_MENU: deleted chips are gone", () => {
  const allIds = new Set<string>();
  for (const cat of PHOTO_MENU) for (const sub of cat.subcategories) allIds.add(sub.id);
  for (const removedId of ["mood_hot", "spicy_before_bed", "spicy_in_bed", "spicy_soft", "mood_lonely", "outfit_office", "place_cafe"]) {
    if (allIds.has(removedId)) throw new Error(`removed chip ${removedId} still in catalog`);
  }
});

Deno.test("PHOTO_MENU: renamed chips present under new ids", () => {
  const allIds = new Set<string>();
  for (const cat of PHOTO_MENU) for (const sub of cat.subcategories) allIds.add(sub.id);
  for (const newId of ["mood_lonely_hours", "outfit_work", "place_cafe_nearby", "mood_confident"]) {
    if (!allIds.has(newId)) throw new Error(`expected chip ${newId} not in catalog`);
  }
});

Deno.test("getChipsForPack: returns chips by primary and secondary pack", () => {
  // mood_lonely_hours is primary night, secondary real. Both should find it.
  const nightChips = getChipsForPack("night").map((c) => c.id);
  const realChips = getChipsForPack("real").map((c) => c.id);
  if (!nightChips.includes("mood_lonely_hours")) {
    throw new Error("night pack should include mood_lonely_hours (primary)");
  }
  if (!realChips.includes("mood_lonely_hours")) {
    throw new Error("real pack should include mood_lonely_hours (secondary)");
  }
});

Deno.test("findSubcategoryById: every chip in PHOTO_MENU has a non-empty scene_hint", () => {
  // findSubcategoryById picks from SCENE_HINTS pools at lookup time. After
  // rename + new chip, every chip must resolve to a scene_hint.
  for (const cat of PHOTO_MENU) {
    for (const sub of cat.subcategories) {
      const found = findSubcategoryById(sub.id);
      if (!found) throw new Error(`chip ${sub.id} not found by id`);
      if (!found.sub.scene_hint || found.sub.scene_hint.length < 10) {
        throw new Error(`chip ${sub.id} has empty/short scene_hint: "${found.sub.scene_hint}"`);
      }
    }
  }
});
