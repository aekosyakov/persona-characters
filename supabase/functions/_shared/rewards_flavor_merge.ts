// supabase/functions/_shared/rewards_flavor_merge.ts
//
// Single source of truth for merging per-character flavor overrides on
// top of the bundle-default flavor. Imported by every edge function
// that returns a flavor-bearing payload to clients (character-catalog,
// pulse, future "weekly summary" / "what i unlocked" endpoints, etc).
//
// Why this file exists: the merge logic was originally inlined into
// character_catalog.ts and pulse.ts independently. A fix to one didn't
// propagate to the other — UGC characters showed empty cells in the
// Pulse tab even though character-catalog returned the right defaults.
// Centralising here means one fix lands everywhere, and a future
// endpoint that needs the same merge can't accidentally skip the
// fallback step.
//
// Bundle source of truth: `characters/_shared/rewards_default_flavor.json`
// (consumed by `characters/scripts/generate_seed_sql.py`). The copy
// at `supabase/functions/_shared/rewards_default_flavor.json` is
// verbatim — drift would mean curated characters and UGC fall out of
// sync. If you edit one, edit both.

import defaultFlavorBundle from "./rewards_default_flavor.json" with {
  type: "json",
};

const DEFAULT_FLAVOR_BY_KEY: Record<string, Record<string, unknown>> =
  defaultFlavorBundle as Record<string, Record<string, unknown>>;

/**
 * Merge per-character flavor over bundle defaults, key-by-key. The DB
 * row wins on any field it provides; missing fields fall through to
 * defaults.
 *
 * Why per-key (not per-shape): a curated character may override only
 * `subtitle` in the DB and rely on the bundled `examples` and
 * `character_desc` — without merge, the missing fields silently break
 * the cell layout (no examples list).
 */
export function mergeFlavor(
  flavorKey: string,
  perCharacter: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const fallback = DEFAULT_FLAVOR_BY_KEY[flavorKey] ?? {};
  if (!perCharacter || Object.keys(perCharacter).length === 0) return fallback;
  return { ...fallback, ...perCharacter };
}

/**
 * Resolve the displayed title for a reward, in this priority order:
 *   1. `flavor.title` (per-character / default override)
 *   2. Milestone derivation: `+{payload.amount} photo credits` for any
 *      `milestone_*` key. Removes the need to hardcode each milestone
 *      level's title in DEFAULT_TITLES — adding a new milestone (e.g.
 *      milestone_lv60) just works.
 *   3. `defaultTitles[flavorKey]` lookup (the curated map below).
 *   4. Raw flavorKey fallback (visible debugging signal that something
 *      is missing rather than a silent empty string).
 */
export function resolveTitle(
  flavorKey: string,
  flavor: Record<string, unknown>,
  payload: Record<string, unknown> | undefined,
): string {
  if (typeof flavor.title === "string" && flavor.title.length > 0) {
    return flavor.title as string;
  }
  if (flavorKey.startsWith("milestone_")) {
    const amount = payload?.amount;
    if (typeof amount === "number" && amount > 0) {
      return `+${amount} photo credits`;
    }
  }
  return DEFAULT_TITLES[flavorKey] ?? flavorKey;
}

/**
 * Catalog-wide default titles. Used by [resolveTitle] when no per-row
 * flavor.title is set and the key isn't a milestone_*. Keep the full
 * set in sync with rewards_catalog.flavor_key on the server — a
 * missing entry silently degrades UGC to the raw-key fallback.
 *
 * Re-exported for tests + back-compat. Mirrors the same map that used
 * to live in pulse.ts.
 */
export const DEFAULT_TITLES: Record<string, string> = {
  // Photo packs
  "pack_base": "Starter Pack",
  "pack_night": "Night Pack",
  "pack_weather": "Rainy Day Pack",
  "pack_style": "Fashion Pack",
  "pack_cozy": "Cozy Pack",
  "pack_date": "Romance Pack",
  "pack_vibe": "Golden Hour Pack",
  "pack_real": "Slow Morning Pack",
  "pack_active": "Sport Pack",
  "pack_daily_life": "Home Pack",
  "pack_party": "Party Pack",
  "pack_cinematic": "Cinematic Pack",
  "pack_food": "Food Pack",
  "pack_after_dark": "After Dark Pack",
  "pack_midnight": "Midnight Pack",
  "pack_library": "Library Pack",
  "pack_studio": "Studio Pack",

  // Voice modes
  "mode_vampire": "Vampire Voice",
  "mode_noir": "Noir Voice",
  "mode_samurai": "Samurai Voice",
  "mode_nerd": "Nerd Voice",
  "mode_poetic": "Poetic Voice",
  "mode_rockstar": "Rockstar Voice",
  "mode_royalty": "Royalty Voice",
  "mode_astrology": "Astrology Voice",
  "mode_anime": "Anime Voice",
  "mode_gen_z": "Gen Z Voice",
  "mode_therapist": "Therapist Voice",
  "mode_charmer": "Charmer Voice",
  "mode_mentor": "Mentor Voice",

  // Rituals
  "ritual_daily_look": "Daily Look",
  "ritual_weekly_playlist": "Weekly Playlist",
  "ritual_friday_watchlist": "Friday Watchlist",
  "ritual_city_radar": "City Radar",

  // milestone_* titles are derived from payload.amount via resolveTitle —
  // not listed here, so adding a new milestone level needs no code change.
};
