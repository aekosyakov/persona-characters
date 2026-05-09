// supabase/functions/_shared/pulse.ts
//
// Pulse "Что впереди" + "Эта неделя" helper — sub-spec F.
//
// Public surface (used by the pulse edge function):
//   - getPulseData(supabase, args) → response shape per spec § 5
//
// Internals exported for testing / future reuse:
//   - lookupUserContext            (this task)
//   - fetchFeed                    (Task 3)
//   - fetchWeekSummary             (Task 4)
//
// Spec: docs/superpowers/specs/2026-05-03-pulse-feed-design.md

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { PULSE } from "./config.ts";
import { dripAmountForLevel } from "./credits_drip.ts";
import { getProgressionCatalog } from "./progression/index.ts";
import defaultFlavorBundle from "./rewards_default_flavor.json" with {
  type: "json",
};

// Bundle-default flavor per `flavor_key`. Same source-of-truth as
// character_catalog.ts — UGC characters never get DB rows in
// character_rewards_flavor for subtitle/examples, so without this
// fallback the Pulse cells render with empty bodies.
//
// Source of truth: `characters/_shared/rewards_default_flavor.json`.
// Drift between this file and the one in character_catalog.ts is
// caught by `_shared/rewards_default_flavor.json` being a single
// physical file referenced from both modules.
const _DEFAULT_FLAVOR_BY_KEY: Record<string, Record<string, unknown>> =
  defaultFlavorBundle as Record<string, Record<string, unknown>>;

/** Same shape as character_catalog.mergeFlavor — DB row overrides bundle
 *  default key-by-key. Kept inline rather than imported to avoid coupling
 *  pulse.ts to character_catalog.ts (they ship as separate edge funcs). */
function mergeFlavor(
  flavorKey: string,
  perCharacter: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const fallback = _DEFAULT_FLAVOR_BY_KEY[flavorKey] ?? {};
  if (!perCharacter || Object.keys(perCharacter).length === 0) return fallback;
  return { ...fallback, ...perCharacter };
}

// ─── Types ──────────────────────────────────────────────────────────────

export type SubscriptionTier = "free" | "plus" | "pro";

/** Whitelist of personality_type values that drive the Pulse feed filter.
 *  Mirrors the migration 00147 CHECK constraint on characters.personality_type. */
export type PersonalityType =
  | "supportive"
  | "provocative"
  | "mysterious"
  | "intellectual";

export interface UserContext {
  level: number;
  tier: SubscriptionTier;
  /** The character's personality_type, used to filter rewards by
   *  personality_tags. Null when the character row has no personality_type
   *  (legacy characters or UGC) — in that case Pulse shows the full feed
   *  without filtering. */
  personalityType: PersonalityType | null;
  /** Two-letter language code (e.g. "en", "ru") parsed from the request's
   *  Accept-Language header by the pulse edge function, then passed in.
   *  Used to pick subtitle/examples from flavor jsonb. Defaults to "en". */
  locale: string;
}

export type FeedState = "just_unlocked" | "next";

export type RewardCategory = "photo" | "voice" | "style" | "ritual";

export type RewardType =
  | "mode_unlock"
  | "photo_pack"
  | "milestone_credits"
  | "feature_unlock"
  | "ritual_unlock"
  | "level_drip"; // synthesized server-side; not a catalog row.

export interface FeedItem {
  reward_id: string;
  level: number;
  category: RewardCategory;
  type: RewardType;
  state: FeedState;
  title: string;
  description: string;
  tier_required: SubscriptionTier;
  /** Optional secondary line for credit milestones folded onto a non-milestone
   *  reward at the same level. e.g. "+15 photo credits" rendered under a
   *  Real Pack title at Lv 25. NULL when the level has no fold-in milestone
   *  OR when the milestone itself IS the main reward (lone milestone level
   *  like Lv 50 — title becomes "+30 photo credits", bonus stays null). */
  bonus: string | null;
  /** Per-flavor_key hero image hosted in Supabase Storage's
   *  rewards-previews bucket. Null for synthesised drip rows and for
   *  milestone_credits rows that didn't receive a generated preview.
   *  See docs/superpowers/specs/2026-05-04-pulse-reward-preview-imagery-design.md. */
  preview_image_url: string | null;
  /** Dominant chromatic note extracted from the preview image
   *  (#RRGGBB) — used to tint the card background gradient at low alpha
   *  so the card's color matches its image. Null when preview_image_url
   *  is null OR the extraction script hasn't run for this row; client
   *  falls back to its hash-based gradient palette in that case. */
  accent_color: string | null;
  /** Generic 1-line description of what this unlock does, picked from
   *  flavor.subtitle.{locale}. Localized server-side using the request's
   *  Accept-Language; falls back to en when locale is missing. Null for
   *  drip and milestone rows (they render text-with-icon, no subtitle). */
  subtitle: string | null;
  /** Up to ~5 chip-style example strings showing what's inside this
   *  unlock — chip labels for photo packs, sample line for voices, schedule
   *  hint for rituals. Picked from flavor.examples.{locale}. Empty array
   *  for drip / milestone rows. */
  examples: string[];
}

export interface WeekSummary {
  memories_added: number;
  photos_generated: number;
  levels_gained: number;
}

export interface PulseResponse {
  current_level: number;
  current_tier: SubscriptionTier;
  feed: FeedItem[];
  week: WeekSummary;
}

// ─── User context (level + tier) ────────────────────────────────────────

/**
 * Resolve the user's level for this character (0 if no relationship row)
 * and the user's subscription tier (defaults to 'free' if profile missing).
 */
export async function lookupUserContext(
  supabase: SupabaseClient,
  userId: string,
  characterId: string,
  locale: string = "en",
): Promise<UserContext> {
  // Level — 0 if no row.
  const { data: rel, error: relErr } = await supabase
    .from("relationship_levels")
    .select("level")
    .eq("user_id", userId)
    .eq("character_id", characterId)
    .maybeSingle();
  if (relErr) {
    console.error("[pulse] relationship_levels lookup failed", relErr);
  }
  const level = (rel?.level as number | undefined) ?? 0;

  // Tier — 'free' if profile missing.
  const { data: prof, error: profErr } = await supabase
    .from("profiles")
    .select("subscription_tier")
    .eq("id", userId)
    .maybeSingle();
  if (profErr) {
    console.error("[pulse] profile lookup failed", profErr);
  }
  const rawTier = (prof?.subscription_tier as string | undefined) ?? "free";
  const tier: SubscriptionTier =
    rawTier === "plus" || rawTier === "pro" ? rawTier : "free";

  // Character personality_type — drives the Pulse feed personality_tag
  // filter. Missing or unknown → null (no filter). The whitelist matches
  // migration 00147's CHECK constraint.
  const { data: charRow, error: charErr } = await supabase
    .from("characters")
    .select("personality_type")
    .eq("id", characterId)
    .maybeSingle();
  if (charErr) {
    console.error("[pulse] characters.personality_type lookup failed", charErr);
  }
  const rawPersonality = charRow?.personality_type as string | undefined;
  const personalityType: PersonalityType | null =
    rawPersonality === "supportive" ||
    rawPersonality === "provocative" ||
    rawPersonality === "mysterious" ||
    rawPersonality === "intellectual"
      ? rawPersonality
      : null;

  return { level, tier, personalityType, locale };
}

// ─── Feed query ────────────────────────────────────────────────────────

const TIER_RANK: Record<SubscriptionTier, number> = {
  free: 0,
  plus: 1,
  pro: 2,
};

/**
 * Personality-line filter for the Pulse feed.
 *
 * Returns true when a catalog row should be shown to a character with the
 * given personality_type. Three cases:
 *   - personality_type unknown (null) → show everything
 *   - row has no tags / null tags → universal, show to everyone
 *   - row has tags → show only when the character's personality is in them
 *
 * Used by fetchFeed to narrow a catalog query to one personality line.
 * Pure helper, exported for direct unit testing without a fake client.
 */
export function shouldShowForPersonality(
  rowTags: string[] | null | undefined,
  personalityType: PersonalityType | null,
): boolean {
  if (personalityType === null) return true;
  if (rowTags === null || rowTags === undefined || rowTags.length === 0) {
    return true;
  }
  return rowTags.includes(personalityType);
}

/** Pull the per-type description string out of the flavor jsonb. */
function flavorDescription(
  type: RewardType,
  flavor: Record<string, unknown>,
): string {
  switch (type) {
    case "mode_unlock":
    case "milestone_credits":
    case "feature_unlock":
    case "ritual_unlock":
      return typeof flavor.character_voice_intro === "string"
        ? flavor.character_voice_intro
        : "";
    case "photo_pack":
      return typeof flavor.character_desc === "string"
        ? flavor.character_desc
        : "";
    case "level_drip":
      // Synthesized at the call site; never reaches this branch in practice.
      return "";
  }
}

// Catalog-wide default titles. Used when no per-character flavor row exists
// (UGC characters and fresh seeds). English only for V1; per-character
// Russian + voice intros still come from character_rewards_flavor.
//
// Keep packs/modes in sync with chip_catalog.dart in persona_ai. Keep the
// full set in sync with rewards_catalog.flavor_key on the server — a missing
// entry silently degrades UGC to the raw-key fallback.
export const DEFAULT_TITLES: Record<string, string> = {
  // Photo packs — keep in sync with chip_catalog.dart SCENE_PACKS
  "pack_base": "Starter Pack",
  "pack_night": "Night Pack",
  "pack_weather": "Rainy Day Pack",
  "pack_style": "Fashion Pack",
  "pack_cozy": "Cozy Pack",
  "pack_date": "Romance Pack",
  "pack_vibe": "Golden Hour Pack",
  "pack_real": "Slow Morning Pack",
  "pack_active": "Sport Pack",
  "pack_daily_life": "Home Pack",
  "pack_party": "Party Pack",
  "pack_cinematic": "Cinematic Pack",
  // Forward-looking pack titles. No catalog rows yet — added so flavor
  // JSON / per-character flavor / future catalog inserts can reference
  // them without dropping to the raw-key fallback.
  "pack_food": "Food Pack",
  "pack_after_dark": "After Dark Pack",
  "pack_midnight": "Midnight Pack",
  "pack_library": "Library Pack",
  "pack_studio": "Studio Pack",

  // Voice modes — keep in sync with chip_catalog.dart MODE_METADATA. Internal
  // identifiers stay `mode_*` (DB type, payload, flavor_key); UI label is
  // "Voice" per V1 product call. Re-rename internals later if/when the
  // product team commits to the term shift.
  "mode_vampire": "Vampire Voice",
  "mode_noir": "Noir Voice",
  "mode_samurai": "Samurai Voice",
  "mode_nerd": "Nerd Voice",
  "mode_poetic": "Poetic Voice",
  "mode_rockstar": "Rockstar Voice",
  "mode_royalty": "Royalty Voice",
  "mode_astrology": "Astrology Voice",
  "mode_anime": "Anime Voice",
  "mode_gen_z": "Gen Z Voice",
  // Forward-looking voice titles for the 3 personality-line voices.
  // No catalog rows yet — see rewards_default_flavor.json for full
  // intros + sample lines.
  "mode_therapist": "Therapist Voice",
  "mode_charmer": "Charmer Voice",
  "mode_mentor": "Mentor Voice",

  // Milestones — surface the credit grant in the title (payload.amount).
  "milestone_lv25": "+15 photo credits",
  "milestone_lv50": "+30 photo credits",

  // Rituals — keep in sync with _shared/rituals.ts RITUAL_DEFINITIONS.
  // Title here is the level-up card / Pulse-feed copy; Daily Look itself
  // continues to render with its own icon and description.
  "ritual_daily_look": "Daily Look",
  "ritual_weekly_playlist": "Weekly Playlist",
  "ritual_friday_watchlist": "Friday Watchlist",
  "ritual_city_radar": "City Radar",
};

/** Pull the title from the flavor jsonb; fall back to default by flavor_key. */
function flavorTitle(
  flavorKey: string,
  flavor: Record<string, unknown>,
): string {
  if (typeof flavor.title === "string" && flavor.title.length > 0) {
    return flavor.title;
  }
  return DEFAULT_TITLES[flavorKey] ?? flavorKey;
}

/** Pull a locale-aware subtitle string from the flavor jsonb.
 *  Shape: `flavor.subtitle = { en: "...", ru: "..." }`.
 *  Picks the requested locale, falls back to en, then null. */
export function flavorSubtitle(
  flavor: Record<string, unknown>,
  locale: string,
): string | null {
  const sub = flavor.subtitle;
  if (sub === null || sub === undefined || typeof sub !== "object") {
    return null;
  }
  const map = sub as Record<string, unknown>;
  const picked = map[locale] ?? map.en;
  return typeof picked === "string" && picked.length > 0 ? picked : null;
}

/** Pull a locale-aware examples array from the flavor jsonb.
 *  Shape: `flavor.examples = { en: ["...", ...], ru: ["...", ...] }`.
 *  Picks the requested locale, falls back to en, then []. */
export function flavorExamples(
  flavor: Record<string, unknown>,
  locale: string,
): string[] {
  const ex = flavor.examples;
  if (ex === null || ex === undefined || typeof ex !== "object") {
    return [];
  }
  const map = ex as Record<string, unknown>;
  const picked = map[locale] ?? map.en;
  if (!Array.isArray(picked)) return [];
  return picked.filter((s): s is string => typeof s === "string" && s.length > 0);
}

/**
 * Fold a milestone_credits item into the bonus field of a non-milestone item
 * at the same level. Returns one item per level whenever exactly one of each
 * exists; otherwise returns the inputs unchanged.
 *
 * Examples:
 *   Lv 25: [pack_real, milestone_lv25] → [pack_real { bonus: "+15 photo credits" }]
 *   Lv 50: [milestone_lv50]            → [milestone_lv50 { bonus: null }]
 *   Lv 28: [mode_noir, pack_active]    → both emitted separately (no milestone
 *                                          → no bonus to fold; this is a
 *                                          content-side issue to be solved by
 *                                          moving one of the rows in catalog,
 *                                          not by render-time merging.)
 */
export function foldMilestoneBonus(items: FeedItem[]): FeedItem[] {
  const byLevel = new Map<number, FeedItem[]>();
  for (const item of items) {
    const arr = byLevel.get(item.level) ?? [];
    arr.push(item);
    byLevel.set(item.level, arr);
  }

  const out: FeedItem[] = [];
  for (const group of byLevel.values()) {
    if (group.length === 1) {
      out.push(group[0]);
      continue;
    }
    const milestones = group.filter((i) => i.type === "milestone_credits");
    const others = group.filter((i) => i.type !== "milestone_credits");
    if (milestones.length === 1 && others.length === 1) {
      // The classic Lv 25 case. Use the milestone's title as the bonus
      // string (it already renders as "+15 photo credits" via DEFAULT_TITLES
      // or per-character flavor). Drop the milestone item itself.
      // Spread preserves others[0].preview_image_url (catalog hero) and
      // others[0].bonus=null is overwritten by the milestone title.
      out.push({ ...others[0], bonus: milestones[0].title });
    } else {
      // 2+ non-milestone rewards on a single level (content drift) — emit
      // separately so the user at least sees both. Operator should fix the
      // catalog rather than the render code.
      out.push(...group);
    }
  }
  return out;
}

/**
 * Build the "Что впереди" feed for one (user, character) pair.
 *
 * Two reward sources are merged:
 *   1. rewards_catalog rows at level >= user_level, tier-eligible
 *   2. synthesized "+N photo credits" items for every "empty" level in
 *      (user_level, MAX_LEVEL] — i.e. every level with no catalog row.
 *      Mirrors xp_engine.ts drip rule (credits_drip.ts:dripAmountForLevel)
 *      so the feed reflects what the user actually earns at level-up.
 *
 * Per-character title/description for catalog rows comes from
 * character_rewards_flavor; drip rows are synthesized purely from the
 * level + amount and don't hit the flavor table.
 *
 * Returns at most PULSE.FEED_LIMIT items, ordered by level ASC then
 * (catalog before drip at same level via display_order). State is
 * "just_unlocked" only for catalog rows at exactly user_level; drips are
 * always strictly future ("next").
 */
export async function fetchFeed(
  supabase: SupabaseClient,
  characterId: string,
  ctx: UserContext,
): Promise<FeedItem[]> {
  const userTierRank = TIER_RANK[ctx.tier];

  // Step 1: load catalog from JSON bundle (already personality-filtered).
  // Bundle ships with the edge function — no DB roundtrip for static
  // reference data. Tier filter is applied here defensively.
  const bundle = getProgressionCatalog(ctx.personalityType);
  const eligible = bundle.rewards
    .filter((r) => r.level >= ctx.level)
    .filter((r) => (TIER_RANK[r.tier_required as SubscriptionTier] ?? 99) <= userTierRank);

  // Step 2: flavor for catalog rows (only the ones we'll keep).
  // We fetch flavor for all eligible rows up front — cheaper than two
  // round-trips. PULSE.FEED_LIMIT bounds the worst case.
  const flavorKeys = eligible.map((r) => r.flavor_key as string);
  let flavorByKey = new Map<string, Record<string, unknown>>();
  if (flavorKeys.length > 0) {
    const { data: flavorRows, error: flavErr } = await supabase
      .from("character_rewards_flavor")
      .select("flavor_key, flavor")
      .eq("character_id", characterId)
      .in("flavor_key", flavorKeys);

    if (flavErr) {
      console.error("[pulse] character_rewards_flavor fetch failed", flavErr);
      // Don't bail — degrade to flavor_key fallback titles.
    }

    flavorByKey = new Map(
      (flavorRows ?? []).map((r) => [
        r.flavor_key as string,
        (r.flavor as Record<string, unknown>) ?? {},
      ]),
    );
  }

  // Step 3: assemble catalog FeedItems. Track levels that have at least
  // one catalog reward — those levels are NOT empty, so no drip there.
  const rawCatalogItems: FeedItem[] = eligible.map((r) => {
    const flavorKey = r.flavor_key as string;
    const flavor = mergeFlavor(flavorKey, flavorByKey.get(flavorKey));
    const type = r.type as RewardType;
    return {
      reward_id: r.id as string,
      level: r.level as number,
      category: r.category as RewardCategory,
      type,
      state: r.level === ctx.level ? "just_unlocked" : "next",
      title: flavorTitle(flavorKey, flavor),
      description: flavorDescription(type, flavor),
      tier_required: r.tier_required as SubscriptionTier,
      bonus: null,
      preview_image_url: (r.preview_image_url as string | null) ?? null,
      accent_color: (r.accent_color as string | null) ?? null,
      subtitle: flavorSubtitle(flavor, ctx.locale),
      examples: flavorExamples(flavor, ctx.locale),
    };
  });

  // Step 3.5: fold milestone_credits onto a non-milestone reward at the same
  // level. Lv 25 today is the canonical case — pack_real (main) +
  // milestone_lv25 (+15 credits) collapse into one feed item with bonus
  // populated. Lv 50 stays as a lone milestone (main itself), bonus=null.
  // If a level has multiple non-milestone rewards (catalog drift), we emit
  // them as separate rows — that's a content fix, not a render fix.
  const catalogItems = foldMilestoneBonus(rawCatalogItems);

  const catalogLevels = new Set(catalogItems.map((i) => i.level));

  // Step 4: synthesize drip items for empty levels in (ctx.level, MAX_LEVEL].
  // Strictly future — no drip at user's current level (that level's drip,
  // if any, was already credited by xp_engine when they crossed it).
  const dripItems: FeedItem[] = [];
  for (let lvl = ctx.level + 1; lvl <= PULSE.MAX_LEVEL; lvl++) {
    if (catalogLevels.has(lvl)) continue;
    const amount = dripAmountForLevel(lvl);
    dripItems.push({
      reward_id: `lvl_drip_${lvl}`,
      level: lvl,
      category: "photo",
      type: "level_drip",
      state: "next",
      title: amount === 1 ? "+1 photo credit" : `+${amount} photo credits`,
      description: "",
      tier_required: "free",
      bonus: null,
      preview_image_url: null,
      accent_color: null,
      subtitle: null,
      examples: [],
    });
  }

  // Step 5: merge + level-sort + cap. Catalog rows precede drips at the
  // same level (drips are only synthesized on levels with no catalog row,
  // so this only matters as a defensive ordering rule).
  const merged = [...catalogItems, ...dripItems].sort(
    (a, b) => a.level - b.level,
  );
  return merged.slice(0, PULSE.FEED_LIMIT);
}

// ─── Week summary ──────────────────────────────────────────────────────

/**
 * Three rolling-7-day counts for one (user, character) pair, run in parallel.
 * Each query is a single indexed scan; total wall time ≈ slowest of the three.
 */
export async function fetchWeekSummary(
  supabase: SupabaseClient,
  userId: string,
  characterId: string,
): Promise<WeekSummary> {
  const since = new Date(
    Date.now() - PULSE.WEEK_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();

  const [memoriesResult, photosResult, levelsResult] = await Promise.all([
    supabase
      .from("character_memories")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("character_id", characterId)
      .is("archived_at", null)
      .gte("created_at", since),
    supabase
      .from("photo_generation_log")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("character_id", characterId)
      .gte("generated_at", since),
    supabase
      .from("user_level_up_events")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("character_id", characterId)
      .gte("created_at", since),
  ]);

  if (memoriesResult.error) {
    console.error("[pulse] memories count failed", memoriesResult.error);
  }
  if (photosResult.error) {
    console.error("[pulse] photos count failed", photosResult.error);
  }
  if (levelsResult.error) {
    console.error("[pulse] levels count failed", levelsResult.error);
  }

  return {
    memories_added: memoriesResult.count ?? 0,
    photos_generated: photosResult.count ?? 0,
    levels_gained: levelsResult.count ?? 0,
  };
}

// ─── Orchestrator ──────────────────────────────────────────────────────

interface OrchestratorArgs {
  userId: string;
  characterId: string;
  /** Optional locale code parsed from the request's Accept-Language header
   *  by the edge function. Defaults to "en". */
  locale?: string;
}

/**
 * The single public entry point. Returns the spec § 5 response shape.
 * Resolves user context, then runs feed and week-summary in parallel.
 */
export async function getPulseData(
  supabase: SupabaseClient,
  args: OrchestratorArgs,
): Promise<PulseResponse> {
  const { userId, characterId, locale = "en" } = args;

  // Step 1: user context (sequential — feed/week need level+tier).
  const ctx = await lookupUserContext(supabase, userId, characterId, locale);

  // Step 2: feed + week run in parallel.
  const [feed, week] = await Promise.all([
    fetchFeed(supabase, characterId, ctx),
    fetchWeekSummary(supabase, userId, characterId),
  ]);

  return {
    current_level: ctx.level,
    current_tier: ctx.tier,
    feed,
    week,
  };
}
