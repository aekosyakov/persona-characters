// supabase/functions/_shared/photo_request_resolver.ts
//
// Resolve a `photoRequest` from the client into the concrete subcategory id,
// scene hint, and outfit that the photo pipeline needs. Pulled out of
// chat_core.ts:prepareChat (lines 660-707) so the resolution rules are
// testable in isolation. Each rule pins a real production bug:
//
//   resolvePhotoSubcategory:
//     BUG: suggestion-bar "photo" chips send `subcategory: "selfie_default"`,
//     a string that doesn't exist in PHOTO_MENU. findSubcategory returned
//     null → `_resolvedSceneHint` stayed undefined → downstream template
//     literal `${undefined}` produced the literal string "undefined" in
//     the Gemini prompt → the model fell back to copying the reference
//     image (so every photo looked the same).
//
//   resolveOutfit:
//     BUG #1: pickOutfit("selfie_default", ...) silently fell into a 4-item
//     generic FALLBACK pool. All photos got the same generic outfit
//     description. The fix is to call resolvePhotoSubcategory FIRST so the
//     subcategory is real before pickOutfit runs.
//
//     BUG #2: image-vs-caption outfit drift — image got a random outfit
//     ("green blazer + orange dress") while Claude wrote a different
//     outfit in the caption ("black jeans, white shirt") because the two
//     branches called pickOutfit independently. Resolve once here, both
//     branches use the cached value.

import { findSubcategory, PHOTO_MENU } from "./photo_menu.ts";
import { pickOutfit } from "./outfit_pools.ts";

export interface ResolvedPhotoRequest {
  /** The (possibly remapped) subcategory id. If the input was a known
   *  PHOTO_MENU id it's returned as-is; if it was unknown (e.g.
   *  "selfie_default") this is a real id from the same category. */
  subcategory: string;
  /** A real scene_hint string — never empty, never the literal word
   *  "undefined". Empty/missing inputs route to a documented default. */
  sceneHint: string;
}

const DEFAULT_SCENE = "casual setting, natural light";

/** Random index picker. Default uses Math.random; tests pass a deterministic
 *  pick so the resolution is reproducible. */
type PickRandom = (count: number) => number;
const defaultPick: PickRandom = (n) => Math.floor(Math.random() * n);

/** Resolve a photo request's subcategory + scene hint. Always returns a
 *  real PHOTO_MENU id and a non-empty scene_hint. */
export function resolvePhotoSubcategory(
  request: { category: string; subcategory: string },
  pickRandom: PickRandom = defaultPick,
): ResolvedPhotoRequest {
  // Happy path: subcategory is a known PHOTO_MENU id with a scene_hint.
  const direct = findSubcategory(request.subcategory);
  if (direct?.sub.scene_hint) {
    return {
      subcategory: request.subcategory,
      sceneHint: direct.sub.scene_hint,
    };
  }

  // Unknown subcategory → pick a real one from the requested category
  // (or "selfie" if the category is also unknown).
  const cat = PHOTO_MENU.find((c) => c.id === (request.category || "selfie"))
    ?? PHOTO_MENU.find((c) => c.id === "selfie");
  const subs = cat?.subcategories ?? [];
  if (subs.length === 0) {
    // PHOTO_MENU is empty — defensive: return the original sub + default
    // scene_hint. Should never happen in production but no crash.
    return { subcategory: request.subcategory, sceneHint: DEFAULT_SCENE };
  }

  const pickedId = subs[pickRandom(subs.length)].id;
  const fallback = findSubcategory(pickedId);
  return {
    subcategory: pickedId,
    sceneHint: fallback?.sub.scene_hint ?? DEFAULT_SCENE,
  };
}

/** Resolve the outfit string for a photo request. Returns null when no
 *  outfit applies (place / pov photos have no person; "more" is a
 *  pseudo-subcategory that gets resolved later in chat_core).
 *
 *  IMPORTANT: pass the subcategory AFTER it has been resolved by
 *  resolvePhotoSubcategory. Calling pickOutfit("selfie_default", ...)
 *  directly hits the broken FALLBACK pool. */
export function resolveOutfit(
  subcategory: string,
  category: string,
  gender: string,
): string | null {
  if (category === "place") return null;
  if (subcategory === "more") return null;
  return pickOutfit(subcategory, gender);
}
