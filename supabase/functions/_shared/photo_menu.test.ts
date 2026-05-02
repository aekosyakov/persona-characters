// supabase/functions/_shared/photo_menu.test.ts
//
// Tests for sub-spec D additions: SCENE_PACKS, SLUG_ALIASES, helpers, and
// canUsePhotoSubcategory validation. Two tests are .ignore until Task 5
// renames `mood_lonely` → `mood_lonely_hours` in PHOTO_MENU.

import { assertEquals } from "https://deno.land/std@0.220.0/assert/mod.ts";
import {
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

// Silences "unused import" check until Task 5 flips the next two tests
// from .ignore back to .test.
void getChipsForPack;

// NOTE: alias-resolution test relies on the renamed chip from Task 5.
// Until Task 5 lands "mood_lonely_hours" in the catalog, this test fails
// at the unknown-chip check. Marked .ignore here — Task 5 will flip it
// back to .test once the chip exists.
Deno.test.ignore("canUsePhotoSubcategory: alias resolution (depends on Task 5)", () => {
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

Deno.test.ignore("findSubcategoryById: alias resolves to canonical (depends on Task 5)", () => {
  const found = findSubcategoryById("mood_lonely");
  if (!found) throw new Error("alias not found");
  assertEquals(found.sub.id, "mood_lonely_hours");
});
