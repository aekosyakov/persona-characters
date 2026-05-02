// Pure helper for the photo credits drip rule (spec § 7).
// Lv 1-15  → 1 credit per "empty" level
// Lv 16-30 → 2 credits per "empty" level
// Lv 31-50 → 3 credits per "empty" level
//
// "Empty" = level has no catalog reward. The xp_engine integration
// decides emptiness by checking getRewardsAtLevel(catalog, level).length === 0.

export function dripAmountForLevel(level: number): number {
  if (level <= 15) return 1;
  if (level <= 30) return 2;
  return 3;
}
