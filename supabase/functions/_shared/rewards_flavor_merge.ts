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
