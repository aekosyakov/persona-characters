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
  shouldShowForPersonality,
  type PersonalityType,
  type RewardCategory,
  type RewardType,
  type SubscriptionTier,
} from "./pulse.ts";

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
}

export function filterByPersonality(
  rows: CatalogRow[],
  personalityType: PersonalityType | null,
): CatalogRow[] {
  return rows.filter((r) =>
    shouldShowForPersonality(r.personality_tags, personalityType)
  );
}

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
  };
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

  const [{ data: rows, error: catErr }, { data: versionRow }] =
    await Promise.all([
      supabase
        .from("rewards_catalog")
        .select(
          "id, level, tier_required, category, type, payload, flavor_key, display_order, personality_tags",
        )
        .order("level", { ascending: true })
        .order("display_order", { ascending: true })
        .order("id", { ascending: true }),
      supabase
        .from("rewards_catalog")
        .select("updated_at")
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);

  if (catErr) {
    console.error("[character-catalog] rewards_catalog fetch failed", catErr);
    throw catErr;
  }

  const filtered = filterByPersonality(
    (rows ?? []) as CatalogRow[],
    ctx.personalityType,
  );

  const flavorKeys = filtered.map((r) => r.flavor_key);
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

  const rewards = filtered.map((r) =>
    buildCatalogItem(r, flavorByKey.get(r.flavor_key) ?? {}, args.locale)
  );

  const catalogVersion =
    (versionRow?.updated_at as string | undefined) ?? new Date().toISOString();

  return {
    current_level: ctx.level,
    current_tier: ctx.tier,
    personality_type: ctx.personalityType,
    catalog_version: catalogVersion,
    rewards,
  };
}
