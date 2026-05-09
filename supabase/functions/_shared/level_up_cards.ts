// supabase/functions/_shared/level_up_cards.ts
//
// Level-up cards in chat — sub-spec G.
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getProgressionCatalog } from "./progression/index.ts";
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
  /**
   * Generated photo URL. Optional so a card can still ship if image gen
   * fails — client hides the card when photo_url is null per the
   * persona_ai handoff (`docs/daily-look-photo-handoff.md` § 4).
   */
  photo_url?: string;
  /**
   * Bucket path so the client can re-sign when the URL expires.
   * Bucket is `generated-selfies` (same as `ai_generated` photos).
   */
  photo_storage_path?: string;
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
  actions: Array<{
    label: string;
    type: "music" | "chat" | "connect_apple_music";
    content?: string;
  }>;
}

export interface FridayWatchlistPayload {
  title: string;
  text: string;
  shows: Array<{ title: string; reason: string }>;
  actions: Array<{
    label: string;
    type: "tv" | "chat" | "connect_tvmaze";
    content?: string;
  }>;
}

/**
 * Sub-spec K — City Radar (`card_kind="city_radar"`).
 *
 * Three render states distinguished by `events.length` and
 * `actions[0].type`:
 *   - State A (no city set): events=[], actions[0].type="connect_ticketmaster".
 *     Card shows only `text` + CTA cluster.
 *   - State B (city, no Ticketmaster categories): events.length 1-3,
 *     actions[0].type="ticketmaster".
 *   - State C (city + categories): same shape as State B.
 *
 * Server emits the same envelope; client distinguishes by inspecting
 * `actions[0].type` and the `events` array.
 */
export interface CityRadarPayload {
  title: string;
  text: string;
  events: Array<{
    name: string;
    date: string;       // YYYY-MM-DD or human-readable per LLM
    venue: string;
    reason: string;
    url?: string;       // Ticketmaster event URL when available
  }>;
  actions: Array<{
    label: string;
    type: "ticketmaster" | "chat" | "connect_ticketmaster";
    content?: string;
  }>;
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
  type:
    | "mode_unlock"
    | "photo_pack"
    | "milestone_credits"
    | "feature_unlock"
    | "ritual_unlock";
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
    if (
      r.type === "photo_pack" ||
      r.type === "feature_unlock" ||
      r.type === "ritual_unlock"
    ) {
      // ritual_unlock celebrates alongside scene_pack / feature_unlock —
      // same shape (single celebration card per level), client renders
      // ritual icon from payload.ritual_id.
      scenePackRewards.push(r);
    } else if (r.type === "mode_unlock") {
      modeRewards.push(r);
    }
    // milestone_credits + future style category → silent in V1 (no card).
  }

  return { scenePackRewards, modeRewards };
}

// ─── scene_pack_unlock payload builder ─────────────────────────────────

interface CharacterCanon {
  pet?: unknown;
  // Other fields not needed for chip filtering.
}

/**
 * Build scene_pack_unlock card payloads for one level.
 *
 * `rewards` are the photo-eligible CatalogRow entries at this level
 * (already filtered by tier in classifyRewards). Returns ONE payload per
 * `photo_pack` reward — Mariam Lv 4 has two photo_packs (`pack_night` +
 * `pack_library`); both must surface as their own cards (was a `.find()`
 * bug pre-2026-05-09 — only the first emitted, the second silently dropped).
 *
 * If there are no photo_pack rows but there IS a feature_unlock /
 * ritual_unlock, we still emit one celebration card with `pack: null`
 * and base-pack chips (legacy "feature unlock alone" shape).
 *
 * Pack metadata + chip taxonomy come from the JSON catalog bundle
 * (`_shared/progression/{personality}.json`) — edit JSON + redeploy to
 * change pack rendering, no DB migration. Phantom packs (registered in
 * the bundle but with empty `chips: []`) still emit a card with pack
 * name + icon, just no chip list inside.
 */
export function buildScenePackPayloads(
  level: number,
  rewards: CatalogRow[],
  characterCanon: CharacterCanon | null,
  personalityType: string | null,
): ScenePackUnlockPayload[] {
  if (rewards.length === 0) return [];

  const photoPackRewards = rewards.filter((r) => r.type === "photo_pack");
  const hasNonPackCelebration = rewards.some(
    (r) => r.type === "feature_unlock" || r.type === "ritual_unlock",
  );

  if (photoPackRewards.length === 0 && !hasNonPackCelebration) return [];

  const hasPet = characterCanon?.pet != null;
  const bundle = getProgressionCatalog(personalityType);

  const buildPayloadForPack = (packId: string | null): ScenePackUnlockPayload => {
    let packMeta: ScenePackUnlockPayload["pack"] = null;
    if (packId) {
      const pack = bundle.packs.find((p) => p.id === packId);
      if (pack) packMeta = { id: pack.id, name: pack.name, icon: pack.icon };
    }

    const targetPackId = packId ?? "base";
    const targetPack = bundle.packs.find((p) => p.id === targetPackId);
    const chips: ScenePackUnlockPayload["new_chips"] = [];
    if (targetPack) {
      for (const sub of targetPack.chips) {
        if (sub.requires &&
          (sub.requires as { petInCanon?: boolean }).petInCanon && !hasPet) continue;
        // Spicy chips never surface on cards (they land in chat history and
        // stay visible across surfaces — keep the card consistent).
        if (sub.category === "spicy") continue;
        chips.push({
          id: sub.id,
          label: sub.label,
          category: sub.category as "selfie" | "outfit" | "place" | "mood",
        });
      }
    }

    return {
      level,
      pack: packMeta,
      new_chips: chips,
      cta: { action: "open_photo_menu", label: "Open photo menu" },
    };
  };

  if (photoPackRewards.length === 0) {
    // feature_unlock / ritual_unlock alone → one card with pack=null + base chips.
    return [buildPayloadForPack(null)];
  }

  // One card per photo_pack reward. Two packs at the same level (Mariam Lv 4)
  // → two cards.
  const out: ScenePackUnlockPayload[] = [];
  for (const r of photoPackRewards) {
    const pid = (r.payload as { pack_id?: string } | null)?.pack_id ?? null;
    out.push(buildPayloadForPack(pid));
  }
  return out;
}

/**
 * @deprecated Use buildScenePackPayloads (returns array, one per pack).
 * Kept as a single-payload shim for legacy callers / tests until they migrate.
 */
export function buildScenePackPayload(
  level: number,
  rewards: CatalogRow[],
  characterCanon: CharacterCanon | null,
  personalityType: string | null,
): ScenePackUnlockPayload | null {
  const list = buildScenePackPayloads(level, rewards, characterCanon, personalityType);
  return list[0] ?? null;
}

// ─── mode_unlock payload builder ───────────────────────────────────────

/**
 * Build a mode_unlock card payload for ONE mode.
 *
 * Caller invokes this once per mode in classifyRewards.modeRewards
 * (each unlocked mode at this level gets its own card with its own CTA).
 *
 * Mode metadata comes from the JSON catalog bundle (per personality).
 * Edit `_shared/progression/{personality}.json` and redeploy to add or
 * change a mode — no code change.
 *
 * Returns null if mode_id is not in this personality's bundle (e.g. wrong
 * personality emitted the event) — caller logs and skips.
 */
export function buildModePayload(
  level: number,
  modeReward: CatalogRow,
  personalityType: string | null,
): ModeUnlockPayload | null {
  const modeId = (modeReward.payload as { mode_id?: string } | null)?.mode_id;
  if (!modeId) return null;

  const bundle = getProgressionCatalog(personalityType);
  const meta = bundle.modes.find((m) => m.id === modeId);
  if (!meta) return null;

  const changes: string[] = [
    meta.card_bullets.voice,
    meta.card_bullets.photos,
    meta.card_bullets.ui,
  ];

  return {
    level,
    mode: { id: modeId, name: meta.display_name, icon: meta.icon },
    changes,
    cta: {
      action: "apply_mode",
      label: `Try ${meta.display_name}`,
      mode_id: modeId,
    },
  };
}

// ─── Emit orchestrator ─────────────────────────────────────────────────

interface EmitArgs {
  userId: string;
  characterId: string;
  level: number;
  rewardIds: string[];
  conversationId: string;
  userTier: SubscriptionTier;
}

/**
 * Build and insert level-up cards for ONE level event.
 *
 * Call this AFTER record_level_up_event RPC has succeeded. Idempotent
 * via the `notified_at IS NULL` precondition: if another concurrent
 * caller already marked the event notified, we exit without writing.
 */
export async function emitLevelUpCardsForLevel(
  supabase: SupabaseClient,
  args: EmitArgs,
): Promise<void> {
  const { userId, characterId, level, rewardIds, conversationId, userTier } = args;

  if (rewardIds.length === 0) {
    return;
  }

  // 1. Has this event already been notified? Skip if so.
  const { data: eventRow, error: eventErr } = await supabase
    .from("user_level_up_events")
    .select("notified_at")
    .eq("user_id", userId)
    .eq("character_id", characterId)
    .eq("level", level)
    .maybeSingle();

  if (eventErr) {
    console.error("[level_up_cards] event lookup failed", eventErr);
    return;
  }
  if (!eventRow) {
    // Race: RPC fire-and-forget hasn't landed yet. Skip; next call retries.
    console.warn(
      `[level_up_cards] no event row yet for (${userId}, ${characterId}, ${level}); skipping`,
    );
    return;
  }
  if (eventRow.notified_at != null) {
    return; // already emitted by an earlier path
  }

  // 2. Load character row (personality_type for bundle pick + life_details for pet).
  const { data: charRow, error: charErr } = await supabase
    .from("characters")
    .select("personality_type, life_details")
    .eq("id", characterId)
    .maybeSingle();
  if (charErr) {
    console.warn("[level_up_cards] character lookup failed", charErr);
  }
  const personalityType =
    (charRow as { personality_type?: string | null } | null)?.personality_type ?? null;

  // 3. Resolve the reward_ids against this character's bundle. Bundle is
  //    JSON; no DB roundtrip. If a reward_id isn't in the bundle (mismatch
  //    between an old level-up event and the current catalog), it's silently
  //    skipped — no card emitted for an obsolete reward.
  const bundle = getProgressionCatalog(personalityType);
  const rewardLookup = new Map(bundle.rewards.map((r) => [r.id, r]));
  const catalogRows: CatalogRow[] = rewardIds
    .map((id) => rewardLookup.get(id))
    .filter((r): r is NonNullable<typeof r> => r !== undefined)
    .map((r) => ({
      id: r.id,
      type: r.type as CatalogRow["type"],
      tier_required: r.tier_required as SubscriptionTier,
      payload: r.payload,
      flavor_key: r.flavor_key,
    }));

  // 4. Classify (with tier filter).
  const classified = classifyRewards(catalogRows, userTier);

  // 5. Pet hint for chip filtering on selfie_pet.
  let canon: CharacterCanon | null = null;
  if (classified.scenePackRewards.length > 0) {
    const life = (charRow as { life_details?: { pet?: unknown } | null } | null)?.life_details;
    canon = { pet: life?.pet };
  }

  // 6. Build payloads.
  const payloadRows: Array<{ card_kind: CardKind; payload: unknown }> = [];

  if (classified.scenePackRewards.length > 0) {
    const spList = buildScenePackPayloads(
      level,
      classified.scenePackRewards,
      canon,
      personalityType,
    );
    for (const sp of spList) {
      payloadRows.push({ card_kind: "scene_pack_unlock", payload: sp });
    }
  }
  for (const modeReward of classified.modeRewards) {
    const mp = buildModePayload(level, modeReward, personalityType);
    if (mp) payloadRows.push({ card_kind: "mode_unlock", payload: mp });
    else console.warn(
      `[level_up_cards] missing mode metadata for ${modeReward.id}; skipping card`,
    );
  }

  // 6. Insert messages rows (one per card). content is NOT NULL → empty string.
  if (payloadRows.length > 0) {
    const messageRows = payloadRows.map((pr) => ({
      conversation_id: conversationId,
      role: "assistant",
      content: "",
      metadata: {
        kind: "card",
        card_kind: pr.card_kind,
        version: 1,
        payload: pr.payload,
      },
    }));
    const { error: insErr } = await supabase.from("messages").insert(messageRows);
    if (insErr) {
      console.error("[level_up_cards] messages insert failed", insErr);
      return; // do NOT mark notified; next call retries.
    }
  }

  // 7. Mark event notified (even if 0 cards — we processed it).
  const { error: notifyErr } = await supabase
    .from("user_level_up_events")
    .update({ notified_at: new Date().toISOString() })
    .eq("user_id", userId)
    .eq("character_id", characterId)
    .eq("level", level)
    .is("notified_at", null);
  if (notifyErr) {
    console.warn("[level_up_cards] notified_at update failed", notifyErr);
  }
}
