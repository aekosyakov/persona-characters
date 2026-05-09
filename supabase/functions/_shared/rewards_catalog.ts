// _shared/rewards_catalog.ts
//
// Trimmed 2026-05-09: progression catalog moved to JSON bundles
// (`_shared/progression/{personality}.json`). The only helper still needed
// from this module is `tierTransitionToLevel` — it encodes a tier upgrade
// (free→plus, plus→pro, free→pro) into the negative `level` value used
// in `user_level_up_events`.
//
// Old helpers (`getCatalogTransitions`, `getRewardsAtLevel`,
// `getTierUpgradeRewards`, `availableNow`, etc.) read the now-removed
// `rewards_catalog` DB table — replaced by `progression/index.ts`
// JSON-driven equivalents (`getCatalogTransitionsFromJson`, etc.).

const TIER_RANK: Record<string, number> = { free: 0, plus: 1, pro: 2 };

function tierRankOf(tier: string): number {
  return TIER_RANK[tier] ?? 0;
}

/** Encodes a tier transition into the negative level value used in
 *  user_level_up_events. See spec § 3.5. Returns 0 when there's no
 *  upgrade (same tier or downgrade). */
export function tierTransitionToLevel(
  prevTier: string,
  newTier: string,
): number {
  const prev = tierRankOf(prevTier);
  const next = tierRankOf(newTier);
  if (next <= prev) return 0;
  if (prev === 0 && next === 1) return -1;
  if (prev === 1 && next === 2) return -2;
  if (prev === 0 && next === 2) return -3;
  return 0;
}
