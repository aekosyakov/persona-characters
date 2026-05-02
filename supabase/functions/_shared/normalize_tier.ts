// Tier compatibility shim. The DB column `subscription_tier` was renamed
// from 'unlimited' → 'pro' in migration 00151. During the deploy window
// (functions go out before the migration applies), edge code may receive
// either value. Always pass user-supplied tier through this helper before
// using it for tier-dependent logic.

export type Tier = "free" | "plus" | "pro";

export function normalizeTier(t: string | null | undefined): Tier {
  if (t === "unlimited") return "pro";
  if (t === "pro" || t === "plus" || t === "free") return t;
  return "free";
}
