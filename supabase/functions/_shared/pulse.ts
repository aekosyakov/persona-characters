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

// ─── Types ──────────────────────────────────────────────────────────────

export type SubscriptionTier = "free" | "plus" | "pro";

export interface UserContext {
  level: number;
  tier: SubscriptionTier;
}

export type FeedState = "just_unlocked" | "next";

export type RewardCategory = "photo" | "voice" | "style";

export type RewardType =
  | "mode_unlock"
  | "photo_pack"
  | "milestone_credits"
  | "feature_unlock";

export interface FeedItem {
  reward_id: string;
  level: number;
  category: RewardCategory;
  type: RewardType;
  state: FeedState;
  title: string;
  description: string;
  tier_required: SubscriptionTier;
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

  return { level, tier };
}

// ─── Feed query ────────────────────────────────────────────────────────

const TIER_RANK: Record<SubscriptionTier, number> = {
  free: 0,
  plus: 1,
  pro: 2,
};

/** Pull the per-type description string out of the flavor jsonb. */
function flavorDescription(
  type: RewardType,
  flavor: Record<string, unknown>,
): string {
  switch (type) {
    case "mode_unlock":
    case "milestone_credits":
    case "feature_unlock":
      return typeof flavor.character_voice_intro === "string"
        ? flavor.character_voice_intro
        : "";
    case "photo_pack":
      return typeof flavor.character_desc === "string"
        ? flavor.character_desc
        : "";
  }
}

// Catalog-wide default titles. Used when no per-character flavor row exists
// (UGC characters and fresh seeds). English only for V1; per-character
// Russian + voice intros still come from character_rewards_flavor.
//
// Keep packs/modes in sync with chip_catalog.dart in persona_ai. Keep the
// full set in sync with rewards_catalog.flavor_key on the server — a missing
// entry silently degrades UGC to the raw-key fallback.
const DEFAULT_TITLES: Record<string, string> = {
  // Photo packs — keep in sync with chip_catalog.dart SCENE_PACKS
  "pack_base": "Base Pack",
  "pack_night": "Night Pack",
  "pack_weather": "Weather Pack",
  "pack_style": "Style Pack",
  "pack_cozy": "Cozy Pack",
  "pack_date": "Date Pack",
  "pack_vibe": "Vibe Pack",
  "pack_real": "Real Pack",
  "pack_active": "Active Pack",
  "pack_daily_life": "Daily Life Pack",
  "pack_party": "Party Pack",
  "pack_cinematic": "Cinematic Pack",

  // Modes — keep in sync with chip_catalog.dart MODE_METADATA
  "mode_vampire": "Vampire Mode",
  "mode_noir": "Noir Mode",
  "mode_samurai": "Samurai Mode",
  "mode_nerd": "Nerd Mode",
  "mode_poetic": "Poetic Mode",
  "mode_rockstar": "Rockstar Mode",
  "mode_royalty": "Royalty Mode",
  "mode_astrology": "Astrology Mode",
  "mode_anime": "Anime Mode",
  "mode_gen_z": "Gen Z Mode",

  // Milestones — surface the credit grant in the title (payload.amount).
  "milestone_lv25": "+15 photo credits",
  "milestone_lv50": "+30 photo credits",

  // Feature unlocks
  "feature_photos_unlock": "Photos unlock",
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

/**
 * Build the "Что впереди" feed for one (user, character) pair.
 *
 * One SQL query joins rewards_catalog with character_rewards_flavor for
 * per-character title/desc overrides. Rows are filtered by:
 *   - level == user_level (state="just_unlocked"), OR
 *   - level > user_level (state="next")
 * Both branches require tier_rank(rc.tier_required) <= user_tier_rank.
 *
 * Returns at most PULSE.FEED_LIMIT items, ordered by level ASC then
 * display_order ASC. State is assigned in TS post-fetch.
 */
export async function fetchFeed(
  supabase: SupabaseClient,
  characterId: string,
  ctx: UserContext,
): Promise<FeedItem[]> {
  const userTierRank = TIER_RANK[ctx.tier];

  // We use raw SQL via .rpc() pattern — no, supabase-js doesn't allow that
  // for arbitrary queries. Instead, build the LEFT JOIN via two .from()
  // calls with a CTE workaround? Actually supabase-js's PostgREST cannot
  // express the LEFT JOIN we need. We split into two queries:
  //
  //   1. Fetch matching rewards_catalog rows.
  //   2. Fetch character_rewards_flavor for those flavor_keys + char_id.
  //   3. Merge in TS.
  //
  // This is two indexed queries (~10ms total), still well under the
  // 200ms p95 target. Postgres RPC would be marginally faster but adds
  // a migration we don't need.

  // Step 1: candidate catalog rows. Use OR pattern for the two branches.
  // Filter ranges are (level == user_level) OR (level > user_level), both
  // requiring tier covered. Equivalent to (level >= user_level).
  const { data: catalogRows, error: catErr } = await supabase
    .from("rewards_catalog")
    .select("id, level, tier_required, category, type, flavor_key, display_order")
    .gte("level", ctx.level)
    .order("level", { ascending: true })
    .order("display_order", { ascending: true });

  if (catErr) {
    console.error("[pulse] rewards_catalog fetch failed", catErr);
    return [];
  }
  if (!catalogRows || catalogRows.length === 0) return [];

  // Filter to tier-eligible rows in TS. (Doing this client-side rather
  // than pushing a CASE comparison through PostgREST keeps the query
  // simple and the rule visible.)
  const eligible = catalogRows.filter((r) => {
    const reqRank = TIER_RANK[r.tier_required as SubscriptionTier] ?? 99;
    return reqRank <= userTierRank;
  });

  // Cap at FEED_LIMIT before fetching flavor (saves a few flavor lookups).
  const capped = eligible.slice(0, PULSE.FEED_LIMIT);
  if (capped.length === 0) return [];

  // Step 2: flavor for these flavor_keys for this character.
  const flavorKeys = capped.map((r) => r.flavor_key as string);
  const { data: flavorRows, error: flavErr } = await supabase
    .from("character_rewards_flavor")
    .select("flavor_key, flavor")
    .eq("character_id", characterId)
    .in("flavor_key", flavorKeys);

  if (flavErr) {
    console.error("[pulse] character_rewards_flavor fetch failed", flavErr);
    // Don't bail — degrade to flavor_key fallback titles.
  }

  const flavorByKey = new Map<string, Record<string, unknown>>();
  for (const r of flavorRows ?? []) {
    flavorByKey.set(
      r.flavor_key as string,
      (r.flavor as Record<string, unknown>) ?? {},
    );
  }

  // Step 3: assemble FeedItems.
  return capped.map((r) => {
    const flavor = flavorByKey.get(r.flavor_key as string) ?? {};
    const flavorKey = r.flavor_key as string;
    const type = r.type as RewardType;
    const state: FeedState =
      r.level === ctx.level ? "just_unlocked" : "next";
    return {
      reward_id: r.id as string,
      level: r.level as number,
      category: r.category as RewardCategory,
      type,
      state,
      title: flavorTitle(flavorKey, flavor),
      description: flavorDescription(type, flavor),
      tier_required: r.tier_required as SubscriptionTier,
    };
  });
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
}

/**
 * The single public entry point. Returns the spec § 5 response shape.
 * Resolves user context, then runs feed and week-summary in parallel.
 */
export async function getPulseData(
  supabase: SupabaseClient,
  args: OrchestratorArgs,
): Promise<PulseResponse> {
  const { userId, characterId } = args;

  // Step 1: user context (sequential — feed/week need level+tier).
  const ctx = await lookupUserContext(supabase, userId, characterId);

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
