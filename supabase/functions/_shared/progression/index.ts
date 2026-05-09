// _shared/progression/index.ts
//
// Single source of truth for the rewards catalog. Each personality gets one
// JSON file (committed alongside this module); edge functions import them
// directly via `import` with `type: "json"` so the bundles ship with the
// function without a DB roundtrip.
//
// To change the progression: edit the JSON, commit, redeploy. To A/B test:
// ship an alternative file (e.g. `supportive.v2.json`) and route in this
// module by user cohort.
//
// Per-character flavor (`character_rewards_flavor`) stays in the DB — it's
// genuinely per-character override data, not catalog reference.

import supportive from "./supportive.json" with { type: "json" };
import mysterious from "./mysterious.json" with { type: "json" };
import intellectual from "./intellectual.json" with { type: "json" };
import provocative from "./provocative.json" with { type: "json" };

export type Personality =
  | "supportive"
  | "mysterious"
  | "intellectual"
  | "provocative";

export interface CatalogReward {
  id: string;
  type: string;
  /** Coarse grouping derived from `type`: "photo" / "voice" / "ritual" /
   *  "style". Carried in JSON for clients that group rewards by category
   *  in the UI. */
  category: string;
  level: number;
  tier_required: string;
  payload: Record<string, unknown>;
  flavor_key: string;
  accent_color: string | null;
  preview_image_url: string | null;
}

export interface CatalogPack {
  id: string;
  /** Unlock level — denormalised from the matching `photo_pack` reward
   *  in `rewards[]`. Lets clients render pack cards / next-unlock indicators
   *  without a cross-reference dance. Same level as `rewards[type=photo_pack
   *  payload.pack_id=id].level`. */
  level: number;
  tier_required: string;
  accent_color: string | null;
  preview_image_url: string | null;
  flavor_key: string;
  name: string;
  name_ru: string;
  icon: string;
  description: string;
  description_ru: string;
  chips: Array<{
    id: string;
    emoji: string;
    label: string;
    user_message: string;
    photo_type: string;
    category: string;
    primary_pack: string;
    availability: string;
    visibility: Record<string, unknown>;
    requires: Record<string, unknown> | null;
  }>;
}

export interface CatalogMode {
  id: string;
  /** Unlock level + tier — same denormalisation as packs. */
  level: number;
  tier_required: string;
  accent_color: string | null;
  preview_image_url: string | null;
  flavor_key: string;
  display_name: string;
  icon: string;
  card_bullets: { voice: string; photos: string; ui: string };
  visual_patch: { medium: string; negative: string };
}

export interface ProgressionCatalog {
  personality_type: Personality;
  version: string;
  rewards: CatalogReward[];
  packs: CatalogPack[];
  modes: CatalogMode[];
}

const CATALOGS: Record<Personality, ProgressionCatalog> = {
  supportive: supportive as ProgressionCatalog,
  mysterious: mysterious as ProgressionCatalog,
  intellectual: intellectual as ProgressionCatalog,
  provocative: provocative as ProgressionCatalog,
};

/**
 * Returns the progression catalog for a personality. Defaults to
 * `supportive` when the field is missing — a safe baseline (warmest /
 * least controversial set of rewards). Callers that need a strict null
 * for unknown personalities should pass through the param unchanged.
 */
export function getProgressionCatalog(
  personality: Personality | string | null | undefined,
): ProgressionCatalog {
  if (
    personality === "supportive" ||
    personality === "mysterious" ||
    personality === "intellectual" ||
    personality === "provocative"
  ) {
    return CATALOGS[personality];
  }
  return CATALOGS.supportive;
}

/**
 * Returns rewards for a personality whose level falls in (prevLevel, newLevel]
 * AND whose tier_required is satisfied by `userTier`. Replaces the DB-backed
 * `rewards_catalog.getCatalogTransitions` for level-up flows in xp_engine.
 */
const TIER_RANK: Record<string, number> = { free: 0, plus: 1, pro: 2 };

export function getCatalogTransitionsFromJson(
  personality: Personality | string | null | undefined,
  prevLevel: number,
  newLevel: number,
  userTier: string,
): CatalogReward[] {
  if (newLevel <= prevLevel) return [];
  const catalog = getProgressionCatalog(personality);
  const tier = TIER_RANK[userTier] ?? 0;
  return catalog.rewards.filter((r) =>
    r.level > prevLevel &&
    r.level <= newLevel &&
    tier >= (TIER_RANK[r.tier_required] ?? 0)
  );
}

/** Look up a single reward by id within a personality's catalog. */
export function findRewardById(
  personality: Personality | string | null | undefined,
  id: string,
): CatalogReward | null {
  const catalog = getProgressionCatalog(personality);
  return catalog.rewards.find((r) => r.id === id) ?? null;
}

/** Return all rewards, regardless of personality, deduped by id. Used by
 *  legacy code paths that don't know the personality at lookup time. */
export function getAllRewardsAcrossPersonalities(): CatalogReward[] {
  const seen = new Map<string, CatalogReward>();
  for (const p of Object.values(CATALOGS)) {
    for (const r of p.rewards) {
      if (!seen.has(r.id)) seen.set(r.id, r);
    }
  }
  return [...seen.values()];
}

/** Pack metadata + chip taxonomy for one personality. Always includes
 *  `pack_base` even if a personality has no other packs. */
export function getPacksForPersonality(
  personality: Personality | string | null | undefined,
): CatalogPack[] {
  return getProgressionCatalog(personality).packs;
}

/** Mode metadata for one personality. */
export function getModesForPersonality(
  personality: Personality | string | null | undefined,
): CatalogMode[] {
  return getProgressionCatalog(personality).modes;
}

/** Catalog version stamp from any personality (they all carry the same
 *  build date — the script regenerates them in lockstep). */
export function getCatalogVersion(): string {
  return CATALOGS.supportive.version;
}
