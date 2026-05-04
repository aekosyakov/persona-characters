// Pure helper module for the V1 reward catalog.
// Spec: docs/superpowers/specs/2026-05-02-reward-catalog-design.md.
//
// No IO, no Date.now(), no Deno.env reads. Mirrors the design of
// _shared/memory_recall.ts from the Memory V1 work.

export type Tier = "free" | "plus" | "pro";
export type Category = "photo" | "voice" | "style" | "ritual";
export type RewardType =
  | "mode_unlock"
  | "photo_pack"
  | "milestone_credits"
  | "feature_unlock"
  | "ritual_unlock";

export interface CatalogRow {
  id: string;
  level: number;
  tier_required: Tier;
  category: Category;
  type: RewardType;
  payload: Record<string, unknown>;
  flavor_key: string;
  display_order: number;
}

const TIER_RANK: Record<string, number> = { free: 0, plus: 1, pro: 2 };

export function tierRank(tier: string): number {
  return TIER_RANK[tier] ?? 0;
}

export function availableNow(
  reward: CatalogRow,
  userLevel: number,
  userTier: string,
): boolean {
  return userLevel >= reward.level
      && tierRank(userTier) >= tierRank(reward.tier_required);
}

export function getRewardsAtLevel(
  catalog: CatalogRow[],
  level: number,
): CatalogRow[] {
  return catalog
    .filter((r) => r.level === level)
    .sort((a, b) =>
      a.display_order - b.display_order ||
      a.id.localeCompare(b.id)
    );
}

/** Returns rewards whose level is in (prevLevel, newLevel], filtered
 *  by the user's tier eligibility. Empty if newLevel <= prevLevel. */
export function getCatalogTransitions(
  catalog: CatalogRow[],
  prevLevel: number,
  newLevel: number,
  userTier: string,
): CatalogRow[] {
  if (newLevel <= prevLevel) return [];
  const tier = tierRank(userTier);
  return catalog
    .filter((r) =>
      r.level > prevLevel &&
      r.level <= newLevel &&
      tier >= tierRank(r.tier_required)
    )
    .sort((a, b) =>
      a.level - b.level ||
      a.display_order - b.display_order ||
      a.id.localeCompare(b.id)
    );
}

/** Returns rewards that became newly available because of a tier
 *  upgrade. Filters by the user's current level so we don't celebrate
 *  rewards still locked behind a higher level. */
export function getTierUpgradeRewards(
  catalog: CatalogRow[],
  prevTier: string,
  newTier: string,
  userLevel: number,
): CatalogRow[] {
  const prev = tierRank(prevTier);
  const next = tierRank(newTier);
  if (next <= prev) return [];
  return catalog.filter((r) =>
    tierRank(r.tier_required) > prev &&
    tierRank(r.tier_required) <= next &&
    userLevel >= r.level
  );
}

/** Encodes a tier transition into the negative level value used in
 *  user_level_up_events. See spec § 3.5. Returns 0 when there's no
 *  upgrade (same tier or downgrade). */
export function tierTransitionToLevel(
  prevTier: string,
  newTier: string,
): number {
  const prev = tierRank(prevTier);
  const next = tierRank(newTier);
  if (next <= prev) return 0;
  if (prev === 0 && next === 1) return -1;
  if (prev === 1 && next === 2) return -2;
  if (prev === 0 && next === 2) return -3;
  return 0;
}
