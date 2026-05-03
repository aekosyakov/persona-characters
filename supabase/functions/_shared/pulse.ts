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
