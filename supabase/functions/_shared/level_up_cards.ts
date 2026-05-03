// supabase/functions/_shared/level_up_cards.ts
//
// Level-up cards in chat — sub-spec G.
//
// Emits 2 card kinds today (scene_pack_unlock, mode_unlock).
// Defines envelope + payload contracts for 4 future ritual kinds
// (daily_look, weekly_playlist, friday_watchlist, city_radar) so
// sub-spec H can reuse the same `messages.metadata` envelope without
// schema changes.
//
// Public surface:
//   - emitLevelUpCardsForLevel(supabase, args) — orchestrator
//
// Internals exported for testing:
//   - classifyRewards
//   - buildScenePackPayload
//   - buildModePayload
//
// Spec: docs/superpowers/specs/2026-05-03-level-up-cards-design.md
//
// NOTE: SupabaseClient import deferred to the task that adds
// emitLevelUpCardsForLevel — the pre-commit lint blocks unused imports.

// ─── Envelope (locked across G + H) ────────────────────────────────────

export type CardKind =
  | "scene_pack_unlock"
  | "mode_unlock"
  | "daily_look"
  | "weekly_playlist"
  | "friday_watchlist"
  | "city_radar";

export interface CardEnvelope<P = unknown> {
  kind: "card";
  card_kind: CardKind;
  version: 1;
  payload: P;
}

// ─── Payload shapes (G: 2 kinds; H: 4 kinds defined here for the contract) ──

export interface ScenePackUnlockPayload {
  level: number;
  pack: { id: string; name: string; icon: string } | null;
  new_chips: Array<{ id: string; label: string; category: "selfie" | "outfit" | "place" | "mood" }>;
  cta: { action: "open_photo_menu"; label: string };
}

export interface ModeUnlockPayload {
  level: number;
  mode: { id: string; name: string; icon: string };
  changes: string[];
  cta: { action: "apply_mode"; label: string; mode_id: string };
}

// Kinds 3-6 are payload-shaped contracts only; sub-spec H ships emitters.
export interface DailyLookPayload {
  title: string;
  text: string;
  photo_request: {
    category: "selfie" | "outfit" | "place" | "mood";
    subcategory: string;
    scene_hint: string;
    mode: string | null;
  };
  actions: Array<{ label: string; type: "photo_more" | "chat"; content?: string }>;
}

export interface WeeklyPlaylistPayload {
  title: string;
  text: string;
  tracks: Array<{ title: string; artist: string; why: string }>;
  actions: Array<{ label: string; type: "music" | "chat"; content?: string }>;
}

export interface FridayWatchlistPayload {
  title: string;
  text: string;
  shows: Array<{ title: string; reason: string }>;
  actions: Array<{ label: string; type: "tv" | "chat"; content?: string }>;
}

export interface CityRadarPayload {
  title: string;
  text: string;
  event: { name: string; date: string; venue: string; city: string; ticket_url: string };
  actions: Array<{ label: string; type: "events" | "reminder" | "chat"; content?: string }>;
}

// ─── Classification ────────────────────────────────────────────────────

export type SubscriptionTier = "free" | "plus" | "pro";

const TIER_RANK: Record<SubscriptionTier, number> = {
  free: 0,
  plus: 1,
  pro: 2,
};

interface CatalogRow {
  id: string;
  type: "mode_unlock" | "photo_pack" | "milestone_credits" | "feature_unlock";
  tier_required: SubscriptionTier;
  payload: Record<string, unknown> | null;
  flavor_key: string;
}

export interface ClassifiedRewards {
  /** All photo-eligible reward rows that should fold into a single scene_pack_unlock card. */
  scenePackRewards: CatalogRow[];
  /** Each mode_unlock reward row gets its own mode_unlock card. */
  modeRewards: CatalogRow[];
}

/**
 * Filter rewards by user tier and group by card target.
 *
 * Tier filter is defensive — even if upstream record_level_up_event accidentally
 * wrote tier-locked rewards into the event row, we don't surface a card for
 * something the user can't access. (Spec § 5.1.)
 */
export function classifyRewards(
  catalogRows: CatalogRow[],
  userTier: SubscriptionTier,
): ClassifiedRewards {
  const userRank = TIER_RANK[userTier];
  const eligible = catalogRows.filter((r) => {
    const reqRank = TIER_RANK[r.tier_required] ?? 99;
    return reqRank <= userRank;
  });

  const scenePackRewards: CatalogRow[] = [];
  const modeRewards: CatalogRow[] = [];

  for (const r of eligible) {
    if (r.type === "photo_pack" || r.type === "feature_unlock") {
      scenePackRewards.push(r);
    } else if (r.type === "mode_unlock") {
      modeRewards.push(r);
    }
    // milestone_credits + future style category → silent in V1 (no card).
  }

  return { scenePackRewards, modeRewards };
}
