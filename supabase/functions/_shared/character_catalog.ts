// supabase/functions/_shared/character_catalog.ts
//
// Pure helpers for the /character-catalog edge function. Sibling of
// _shared/pulse.ts. Re-uses DEFAULT_TITLES, flavorSubtitle, flavorExamples,
// shouldShowForPersonality from pulse.ts to avoid drift.
//
// Spec: persona_ai/docs/superpowers/specs/2026-05-08-character-catalog-endpoint-design.md

import {
  DEFAULT_TITLES,
  flavorExamples,
  flavorSubtitle,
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
