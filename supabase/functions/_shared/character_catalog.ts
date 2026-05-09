// supabase/functions/_shared/character_catalog.ts
//
// Pure helpers for the /character-catalog edge function. Sibling of
// _shared/pulse.ts. Re-uses DEFAULT_TITLES, flavorSubtitle, flavorExamples,
// shouldShowForPersonality from pulse.ts to avoid drift.
//
// Spec: persona_ai/docs/superpowers/specs/2026-05-08-character-catalog-endpoint-design.md

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  DEFAULT_TITLES,
  flavorExamples,
  flavorSubtitle,
  lookupUserContext,
  type PersonalityType,
  type RewardCategory,
  type RewardType,
  type SubscriptionTier,
} from "./pulse.ts";
import {
  type CatalogMode,
  type CatalogPack,
  getProgressionCatalog,
} from "./progression/index.ts";
import defaultFlavorBundle from "./rewards_default_flavor.json" with {
  type: "json",
};

// Bundle-default flavor per `flavor_key`, used when a character has no
// row (or only a partial row) in `character_rewards_flavor`. UGC
// characters never get rows in that table — only curated characters
// with a `characters/<id>/` directory in the persona-characters repo
// do, via the seed script's per-character + default merge. This bundle
// gives UGC the same default copy curated characters get post-merge.
//
// Source of truth: `characters/_shared/rewards_default_flavor.json`
// (consumed by `characters/scripts/generate_seed_sql.py`). The copy
// here is verbatim — drift would mean curated characters and UGC fall
// out of sync. If you edit one, edit both.
const DEFAULT_FLAVOR_BY_KEY: Record<string, Record<string, unknown>> =
  defaultFlavorBundle as Record<string, Record<string, unknown>>;

/**
 * Merge per-character flavor over bundle defaults, key-by-key. The DB
 * row wins on any field it provides; missing fields fall through to
 * defaults. Result is the merged record passed to [buildCatalogItem].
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

export interface CatalogRow {
  id: string;
  level: number;
  tier_required: SubscriptionTier;
  category: RewardCategory;
  type: RewardType;
  payload: Record<string, unknown>;
  flavor_key: string;
  display_order: number;
  personality_tags: string[] | null;
}

export interface CatalogItem {
  id: string;
  level: number;
  tier_required: SubscriptionTier;
  category: RewardCategory;
  type: RewardType;
  payload: Record<string, unknown>;
  flavor_key: string;
  title: string;
  subtitle: string | null;
  examples: string[];
  bonus: string | null;
}

// Note: `filterByPersonality` was removed when this module switched from
// DB-driven `rewards_catalog` to JSON bundles. Personality filter now lives
// inside `getProgressionCatalog` (one bundle per personality, already
// filtered at build time by `scripts/build_progression_catalogs.ts`).

function pickTitle(
  flavorKey: string,
  flavor: Record<string, unknown>,
): string {
  if (typeof flavor.title === "string" && flavor.title.length > 0) {
    return flavor.title;
  }
  return DEFAULT_TITLES[flavorKey] ?? flavorKey;
}

export function buildCatalogItem(
  row: CatalogRow,
  flavor: Record<string, unknown>,
  locale: string,
): CatalogItem {
  return {
    id: row.id,
    level: row.level,
    tier_required: row.tier_required,
    category: row.category,
    type: row.type,
    payload: row.payload,
    flavor_key: row.flavor_key,
    title: pickTitle(row.flavor_key, flavor),
    subtitle: flavorSubtitle(flavor, locale),
    examples: flavorExamples(flavor, locale),
    bonus: null, // populated by foldCatalogBonus
  };
}

/**
 * Fold a milestone_credits item into the bonus field of a non-milestone item
 * at the same level. Mirrors pulse.foldMilestoneBonus exactly — see that
 * function's docstring for the rationale.
 *
 * - Lv 25: [pack_real, milestone_lv25] → [pack_real { bonus: "+15 photo credits" }]
 * - Lv 50: [milestone_lv50] (lone) → [milestone_lv50 { bonus: null }] (milestone IS main)
 * - Lv 28: [mode_noir, pack_active] (no milestone) → both emitted unchanged
 * - Any other multi-row level → emit all rows unchanged (catalog drift)
 */
export function foldCatalogBonus(items: CatalogItem[]): CatalogItem[] {
  const byLevel = new Map<number, CatalogItem[]>();
  for (const item of items) {
    const arr = byLevel.get(item.level) ?? [];
    arr.push(item);
    byLevel.set(item.level, arr);
  }

  const out: CatalogItem[] = [];
  for (const group of byLevel.values()) {
    if (group.length === 1) {
      out.push(group[0]);
      continue;
    }
    const milestones = group.filter((i) => i.type === "milestone_credits");
    const others = group.filter((i) => i.type !== "milestone_credits");
    if (milestones.length === 1 && others.length === 1) {
      out.push({ ...others[0], bonus: milestones[0].title });
    } else {
      // 2+ non-milestone rewards on a single level (content drift) — emit
      // all separately so the user sees both. Operator should fix the catalog.
      out.push(...group);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Orchestrator
// ---------------------------------------------------------------------------

export interface CharacterCatalogResponse {
  current_level: number;
  current_tier: SubscriptionTier;
  personality_type: PersonalityType | null;
  catalog_version: string;
  rewards: CatalogItem[];
  /**
   * Pack metadata + chip taxonomy referenced by this character's rewards.
   * Comes from the bundled JSON in `_shared/progression/{personality}.json` —
   * change progression by editing JSON + redeploying, no DB migration.
   */
  packs: CatalogPack[];
  /**
   * Mode metadata referenced by this character's rewards. Same JSON source.
   */
  modes: CatalogMode[];
}

export async function getCharacterCatalog(
  supabase: SupabaseClient,
  args: { userId: string; characterId: string; locale: string },
): Promise<CharacterCatalogResponse> {
  const ctx = await lookupUserContext(
    supabase,
    args.userId,
    args.characterId,
    args.locale,
  );

  // Static catalog (rewards + packs + modes) lives in
  // `_shared/progression/{personality}.json`. Edge function bundles it on
  // build, no DB roundtrip for static reference data.
  const bundle = getProgressionCatalog(ctx.personalityType);

  // Tier filter (defensive — JSON contains every tier; user only sees what
  // their tier qualifies for).
  const tierRank: Record<string, number> = { free: 0, plus: 1, pro: 2 };
  const userTierRank = tierRank[ctx.tier] ?? 0;
  const tierFiltered: CatalogRow[] = bundle.rewards
    .filter((r) => userTierRank >= (tierRank[r.tier_required] ?? 0))
    .map((r) => ({
      id: r.id,
      level: r.level,
      tier_required: r.tier_required as SubscriptionTier,
      category: "photo" as RewardCategory, // placeholder — JSON doesn't carry category
      type: r.type as RewardType,
      payload: r.payload,
      flavor_key: r.flavor_key,
      display_order: 0,
      personality_tags: null, // JSON is already personality-filtered
    }));

  // Per-character flavor overrides — DB. Layered on top of the bundle
  // default in [DEFAULT_FLAVOR_BY_KEY]. UGC characters typically have no
  // rows here and read straight off the default. Curated characters have
  // (character, flavor_key) rows from the seed script's pre-merge of
  // characters/<id>/rewards_flavor.json over rewards_default_flavor.json.
  const flavorKeys = tierFiltered.map((r) => r.flavor_key);
  let flavorByKey = new Map<string, Record<string, unknown>>();
  if (flavorKeys.length > 0) {
    const { data: flavorRows, error: flavErr } = await supabase
      .from("character_rewards_flavor")
      .select("flavor_key, flavor")
      .eq("character_id", args.characterId)
      .in("flavor_key", flavorKeys);
    if (flavErr) {
      console.error(
        "[character-catalog] character_rewards_flavor fetch failed",
        {
          characterId: args.characterId,
          flavorKeyCount: flavorKeys.length,
          error: flavErr,
        },
      );
    }
    flavorByKey = new Map(
      (flavorRows ?? []).map((r) => [
        r.flavor_key as string,
        (r.flavor as Record<string, unknown>) ?? {},
      ]),
    );
  }

  const rewards = foldCatalogBonus(
    tierFiltered.map((r) =>
      buildCatalogItem(
        r,
        mergeFlavor(r.flavor_key, flavorByKey.get(r.flavor_key)),
        args.locale,
      )
    ),
  );

  return {
    current_level: ctx.level,
    current_tier: ctx.tier,
    personality_type: ctx.personalityType,
    catalog_version: bundle.version,
    rewards,
    packs: bundle.packs,
    modes: bundle.modes,
  };
}
