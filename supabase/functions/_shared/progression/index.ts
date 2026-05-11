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
//
// Level discipline: a reward's `level` is stored exactly once, on the
// `rewards[]` row. Packs, modes and rituals consult that row at lookup
// time — they never carry a denormalised `level` field of their own.
// `scripts/check_progression_consistency.ts` enforces this; tests pin it.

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
  /** Unlock level — looked up at runtime from the matching `photo_pack`
   *  reward in `rewards[]`. The JSON file does NOT store this field;
   *  editing `rewards[type=photo_pack, payload.pack_id=X].level`
   *  is the only place that moves a pack's unlock level. */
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
  /** Unlock level — same lookup rule as packs (sourced from the
   *  `mode_unlock` reward, not stored on the mode entry). */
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

// ─── Raw JSON shapes ────────────────────────────────────────────────────────
// The on-disk JSON omits `level` from packs and modes; we add it back
// during module init from the matching reward entry.

type RawCatalogPack = Omit<CatalogPack, "level"> & { level?: number };
type RawCatalogMode = Omit<CatalogMode, "level"> & { level?: number };

interface RawProgressionCatalog {
  personality_type: Personality;
  version: string;
  rewards: CatalogReward[];
  packs: RawCatalogPack[];
  modes: RawCatalogMode[];
}

/** Build a fully-enriched ProgressionCatalog from raw JSON, joining each
 *  pack and mode against its backing reward to resolve `level`. Throws if
 *  the JSON references a pack/mode id that has no reward (orphan), which
 *  would otherwise surface as a confusing runtime NaN downstream. */
function buildCatalog(raw: RawProgressionCatalog): ProgressionCatalog {
  const packLevelById = new Map<string, number>();
  const modeLevelById = new Map<string, number>();
  for (const r of raw.rewards) {
    if (r.type === "photo_pack") {
      const id = (r.payload as { pack_id?: string }).pack_id;
      if (id) packLevelById.set(id, r.level);
    } else if (r.type === "mode_unlock") {
      const id = (r.payload as { mode_id?: string }).mode_id;
      if (id) modeLevelById.set(id, r.level);
    }
  }

  const packs: CatalogPack[] = raw.packs.map((p) => {
    const level = packLevelById.get(p.id);
    if (level === undefined) {
      throw new Error(
        `[progression:${raw.personality_type}] pack "${p.id}" has no backing photo_pack reward`,
      );
    }
    return { ...p, level };
  });

  const modes: CatalogMode[] = raw.modes.map((m) => {
    const level = modeLevelById.get(m.id);
    if (level === undefined) {
      throw new Error(
        `[progression:${raw.personality_type}] mode "${m.id}" has no backing mode_unlock reward`,
      );
    }
    return { ...m, level };
  });

  return {
    personality_type: raw.personality_type,
    version: raw.version,
    rewards: raw.rewards,
    packs,
    modes,
  };
}

const CATALOGS: Record<Personality, ProgressionCatalog> = {
  supportive: buildCatalog(supportive as RawProgressionCatalog),
  mysterious: buildCatalog(mysterious as RawProgressionCatalog),
  intellectual: buildCatalog(intellectual as RawProgressionCatalog),
  provocative: buildCatalog(provocative as RawProgressionCatalog),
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

/** Look up the unlock level for a ritual that has a `ritual_unlock`
 *  reward row in the catalog. Returns null for rituals without a JSON
 *  entry (e.g. `daily_look` — a default-enabled ritual whose level
 *  lives only in `_shared/rituals.ts`). The personality-agnostic
 *  invariant ("all four personalities pin the same level for the same
 *  ritual") is enforced separately by `rituals.ts` at module init and
 *  by `scripts/check_progression_consistency.ts`. */
export function getRitualUnlockLevel(
  personality: Personality | string | null | undefined,
  ritualId: string,
): number | null {
  const catalog = getProgressionCatalog(personality);
  for (const r of catalog.rewards) {
    if (r.type !== "ritual_unlock") continue;
    if ((r.payload as { ritual_id?: string }).ritual_id === ritualId) {
      return r.level;
    }
  }
  return null;
}

/** Catalog version stamp from any personality (they all carry the same
 *  build date — the script regenerates them in lockstep). */
export function getCatalogVersion(): string {
  return CATALOGS.supportive.version;
}
