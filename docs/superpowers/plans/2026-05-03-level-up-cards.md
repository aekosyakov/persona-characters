# Level-Up Cards in Chat Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Materialize level-up reward cards (`scene_pack_unlock`, `mode_unlock`) as `messages` rows in the chat thread when a user crosses a level. Reuses existing realtime delivery; no new tables, no new endpoints.

**Architecture:** New `_shared/level_up_cards.ts` helper holds types, payload builders for the 6 card kinds (2 ship in V1, 4 defined for sub-spec H), and the emit orchestrator. Hook into `xp_engine.ts` after `record_level_up_event` RPC succeeds — emit cards, then mark `user_level_up_events.notified_at`. Inserts are fire-and-forget (chained after the RPC) so chat-stream response time is unaffected.

**Tech Stack:** TypeScript / Deno (edge functions), Postgres / Supabase (DB).

**Spec:** `docs/superpowers/specs/2026-05-03-level-up-cards-design.md` (sub-spec G).

---

## Task 1: `_shared/level_up_cards.ts` — types + envelope + classification

**Files:**
- Create: `supabase/functions/_shared/level_up_cards.ts`

Ship the file scaffold + the unified envelope types (covering both G's 2 kinds and H's 4 kinds, per spec § 6) + the classification helper that decides which cards to emit from a list of `reward_ids`.

- [ ] **Step 1: Create the file**

Write `supabase/functions/_shared/level_up_cards.ts`:

```ts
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

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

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
```

- [ ] **Step 2: Verify TS compile**

Run: `/Users/alexk/.deno/bin/deno check supabase/functions/_shared/level_up_cards.ts`
Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add supabase/functions/_shared/level_up_cards.ts
git commit -m "$(cat <<'EOF'
_shared/level_up_cards.ts: envelope + payload contracts + classifier

Six card_kind values (G ships scene_pack_unlock + mode_unlock;
H ships daily_look/weekly_playlist/friday_watchlist/city_radar)
locked at the envelope level so sub-spec H reuses the same
messages.metadata shape with no schema work.

classifyRewards applies a defensive tier filter (free user never
sees Plus/Pro mode unlock cards) and groups by card target:
photo_pack + feature_unlock → scene_pack_unlock card; mode_unlock
→ one mode_unlock card per mode; milestone_credits + style →
silent in V1.

Subsequent tasks add buildScenePackPayload, buildModePayload,
emitLevelUpCardsForLevel, and the xp_engine wiring.

Sub-spec G — docs/superpowers/specs/2026-05-03-level-up-cards-design.md
EOF
)"
```

Plus the standard `Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>` footer.

---

## Task 2: `_shared/level_up_cards.ts` — `buildScenePackPayload`

**Files:**
- Modify: `supabase/functions/_shared/level_up_cards.ts` — append the scene-pack payload builder

- [ ] **Step 1: Verify SCENE_PACKS + PHOTO_MENU exports**

```bash
grep -n "^export const SCENE_PACKS\|^export const PHOTO_MENU\|^export interface ScenePack\|^export interface PhotoSubcategory" supabase/functions/_shared/photo_menu.ts | head
```

Note their shape. `SCENE_PACKS: readonly ScenePack[]` has `{ id, name, icon, unlockLevel, ... }`. `PHOTO_MENU: PhotoCategory[]` has `subcategories: PhotoSubcategory[]`, each with `{ id, label: { ru }, packId, category, ... }`.

- [ ] **Step 2: Append imports + the builder**

At the top of `_shared/level_up_cards.ts`, add:

```ts
import { SCENE_PACKS, PHOTO_MENU, type PackId, type PhotoSubcategory }
  from "./photo_menu.ts";
```

After `classifyRewards`, append:

```ts
// ─── scene_pack_unlock payload builder ─────────────────────────────────

interface CharacterCanon {
  pet?: unknown;
  // Other fields not needed for chip filtering.
}

/**
 * Build the scene_pack_unlock card payload for one level.
 *
 * `rewards` are the photo-eligible CatalogRow entries at this level
 * (already filtered by tier in classifyRewards). Typical input: 1 photo_pack
 * row, optionally also 1 feature_photos_unlock row (Lv 5 case). The card
 * groups them — pack metadata is the headline, feature_unlock is implicit
 * (the chips become accessible).
 */
export function buildScenePackPayload(
  level: number,
  rewards: CatalogRow[],
  characterCanon: CharacterCanon | null,
): ScenePackUnlockPayload | null {
  if (rewards.length === 0) return null;

  // Find the photo_pack row (if any). feature_unlock alone produces a card
  // with pack=null and chips drawn from base.
  const packReward = rewards.find((r) => r.type === "photo_pack");
  const packId = (packReward?.payload as { pack_id?: string } | null)?.pack_id;

  const packMeta: ScenePackUnlockPayload["pack"] = packId
    ? (() => {
        const pack = SCENE_PACKS.find((p) => p.id === packId);
        if (!pack) return null;
        return { id: pack.id, name: pack.name, icon: pack.icon };
      })()
    : null;

  // Resolve chips that belong to this pack. If pack is null
  // (feature_unlock-only path), draw from base chips at level 1.
  const targetPackId = packId ?? "base";
  const hasPet = characterCanon?.pet != null;

  const chips: ScenePackUnlockPayload["new_chips"] = [];
  for (const cat of PHOTO_MENU) {
    for (const sub of cat.subcategories) {
      if (sub.packId !== targetPackId) continue;
      // Filter pet chips for petless characters.
      if (sub.requires?.petInCanon && !hasPet) continue;
      // Skip spicy on mobile rendering — caller decides; we always include
      // them in the payload and let the client filter. Actually, the spec
      // says "spicy hidden on mobile" — but cards land in chat history and
      // stay visible. Not surfacing spicy here keeps the card consistent
      // across surfaces.
      if (sub.category === "spicy") continue;
      chips.push({
        id: sub.id,
        label: sub.label.ru,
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
}
```

- [ ] **Step 3: Verify TS compile**

Run: `/Users/alexk/.deno/bin/deno check supabase/functions/_shared/level_up_cards.ts`
Expected: no errors.

If `PhotoSubcategory.label.ru` doesn't match the actual interface (verify by reading `photo_menu.ts:97-117`), adjust the field accessor. Don't invent fields.

- [ ] **Step 4: Commit**

```bash
git add supabase/functions/_shared/level_up_cards.ts
git commit -m "$(cat <<'EOF'
_shared/level_up_cards.ts: buildScenePackPayload

Resolve packId → ScenePack metadata (name + icon); walk PHOTO_MENU
to collect chips with matching packId. Filter selfie_pet for petless
characters (per spec § 7 edge case). Skip spicy category in card
output (chat-history persistence; spec § 3.4 hides spicy on mobile
surfaces but this is per-character independent — we just don't
surface spicy in cards).

Defensive: if packReward is missing but feature_unlock fired,
default to "base" chips so the card is never shape-broken.

Sub-spec G — docs/superpowers/specs/2026-05-03-level-up-cards-design.md
EOF
)"
```

---

## Task 3: `_shared/level_up_cards.ts` — `buildModePayload`

**Files:**
- Modify: `supabase/functions/_shared/level_up_cards.ts` — append the mode payload builder

- [ ] **Step 1: Verify MODE_METADATA shape**

```bash
grep -n "^export const MODE_METADATA\|^export interface ModeMetadata\|card_bullets" supabase/functions/_shared/mode_metadata.ts | head
```

Confirm `MODE_METADATA: Record<string, ModeMetadata>` and `ModeMetadata.card_bullets`. The existing file (sub-spec D) has 10 entries: vampire / noir / samurai / poetic / nerd / rockstar / royalty / astrology / anime / gen_z. Note the exact `card_bullets` shape — likely either `{ ru: string[]; en: string[] }` or `string[]`. The plan uses RU-primary; adjust if needed.

- [ ] **Step 2: Append imports + the builder**

Add to existing import line at the top of `_shared/level_up_cards.ts`:

```ts
import { MODE_METADATA, getModeMetadata } from "./mode_metadata.ts";
```

After `buildScenePackPayload`, append:

```ts
// ─── mode_unlock payload builder ───────────────────────────────────────

/**
 * Build a mode_unlock card payload for ONE mode.
 *
 * Caller invokes this once per mode in classifyRewards.modeRewards
 * (each unlocked mode at this level gets its own card with its own CTA).
 *
 * Returns null if mode metadata is missing — caller logs and skips.
 */
export function buildModePayload(
  level: number,
  modeReward: CatalogRow,
): ModeUnlockPayload | null {
  const modeId = (modeReward.payload as { mode_id?: string } | null)?.mode_id;
  if (!modeId) return null;

  const meta = getModeMetadata(modeId);
  if (!meta) return null;

  // card_bullets is { ru: string[]; en: string[] } in mode_metadata.ts.
  // Pick the RU bullets — character voice in this product is RU-primary.
  // If the actual shape is just string[] (no language split), use it directly.
  const bullets = (meta.card_bullets as unknown);
  let changes: string[];
  if (Array.isArray(bullets)) {
    changes = bullets as string[];
  } else if (
    bullets && typeof bullets === "object" &&
    Array.isArray((bullets as { ru?: unknown }).ru)
  ) {
    changes = (bullets as { ru: string[] }).ru;
  } else {
    changes = [];
  }

  return {
    level,
    mode: { id: modeId, name: meta.name, icon: meta.icon },
    changes,
    cta: {
      action: "apply_mode",
      label: `Try ${meta.name}`,
      mode_id: modeId,
    },
  };
}
```

- [ ] **Step 3: Verify TS compile**

Run: `/Users/alexk/.deno/bin/deno check supabase/functions/_shared/level_up_cards.ts`
Expected: no errors.

If `ModeMetadata.name` or `.icon` are different field names (e.g. `display_name` / `emoji`), inspect the actual interface and adjust. Don't invent fields.

- [ ] **Step 4: Commit**

```bash
git add supabase/functions/_shared/level_up_cards.ts
git commit -m "$(cat <<'EOF'
_shared/level_up_cards.ts: buildModePayload

One card per unlocked mode. Pulls name/icon/card_bullets from
MODE_METADATA via getModeMetadata helper (sub-spec D). RU bullets
preferred; falls back to plain array or empty array if the shape
shifts. Defensive null return when mode_id is missing or metadata
absent — caller logs and skips that mode's card.

CTA label is "Try {ModeName}" so the existing "apply_mode" handler
on the client maps directly to user_character_styles.roleplay_id
write.

Sub-spec G — docs/superpowers/specs/2026-05-03-level-up-cards-design.md
EOF
)"
```

---

## Task 4: `_shared/level_up_cards.ts` — `emitLevelUpCardsForLevel` orchestrator

**Files:**
- Modify: `supabase/functions/_shared/level_up_cards.ts` — append the orchestrator

The orchestrator: load catalog rows for the rewards in the event, classify, build payloads, INSERT messages rows, mark `notified_at`. Fully idempotent — re-running on an already-notified event is a no-op.

- [ ] **Step 1: Append the orchestrator**

Append to `_shared/level_up_cards.ts`:

```ts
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
    return; // nothing to emit; mark notified anyway? No — let chat-stream's
            // RPC alread record the event. We only mark notified_at when we
            // actually emitted (or determined nothing to emit) below.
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

  // 2. Load catalog rows for the reward_ids.
  const { data: catalogRows, error: catErr } = await supabase
    .from("rewards_catalog")
    .select("id, type, tier_required, payload, flavor_key")
    .in("id", rewardIds);

  if (catErr || !catalogRows) {
    console.error("[level_up_cards] catalog lookup failed", catErr);
    return;
  }

  // 3. Classify (with tier filter).
  const classified = classifyRewards(catalogRows as CatalogRow[], userTier);

  // 4. Load character canon for selfie_pet filtering (only if scene pack triggers).
  let canon: CharacterCanon | null = null;
  if (classified.scenePackRewards.length > 0) {
    const { data: charRow, error: charErr } = await supabase
      .from("characters")
      .select("life_details")
      .eq("id", characterId)
      .maybeSingle();
    if (charErr) {
      console.warn("[level_up_cards] character lookup failed", charErr);
    } else if (charRow) {
      const life = (charRow as { life_details?: { pet?: unknown } | null }).life_details;
      canon = { pet: life?.pet };
    }
  }

  // 5. Build payloads.
  const payloadRows: Array<{ card_kind: CardKind; payload: unknown }> = [];

  if (classified.scenePackRewards.length > 0) {
    const sp = buildScenePackPayload(level, classified.scenePackRewards, canon);
    if (sp) payloadRows.push({ card_kind: "scene_pack_unlock", payload: sp });
  }
  for (const modeReward of classified.modeRewards) {
    const mp = buildModePayload(level, modeReward);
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
    // Cards are inserted; next call re-emits and creates duplicates. Rare.
    // Acceptable risk for V1 — production calls are not concurrent for the
    // same event in steady state.
  }
}
```

- [ ] **Step 2: Verify TS compile**

Run: `/Users/alexk/.deno/bin/deno check supabase/functions/_shared/level_up_cards.ts`
Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add supabase/functions/_shared/level_up_cards.ts
git commit -m "$(cat <<'EOF'
_shared/level_up_cards.ts: emitLevelUpCardsForLevel orchestrator

Idempotent emit: notified_at IS NULL precondition guards against
re-emission. Loads catalog rows by id, classifies (tier filter
applied), conditionally fetches character.life_details when a
scene_pack card is in flight (selfie_pet gate), builds payloads,
INSERTs one messages row per card with the spec § 3.2 envelope,
then UPDATEs notified_at.

Failure modes: lookup miss → skip with warn; insert fail →
return without marking notified (next call retries); update fail
after insert succeeded → rare duplicate cards on retry, accepted
risk.

Sub-spec G — docs/superpowers/specs/2026-05-03-level-up-cards-design.md
EOF
)"
```

---

## Task 5: Wire into `xp_engine.ts` after `record_level_up_event`

**Files:**
- Modify: `supabase/functions/_shared/xp_engine.ts` — chain the emitter after the level-up RPC

There are two callsites (line ~239 in `processXpAndProgression`, and line ~518 in `recordTierUpgradeEvents`). Both need the emit hook so cards fire from chat-stream-driven level crosses AND from future tier-upgrade events.

- [ ] **Step 1: Add the import**

At the top of `supabase/functions/_shared/xp_engine.ts` (with the other relative imports), add:

```ts
import {
  emitLevelUpCardsForLevel,
  type SubscriptionTier as CardSubscriptionTier,
} from "./level_up_cards.ts";
```

If `xp_engine.ts` already has its own `SubscriptionTier` type alias, alias the import to avoid collision (as shown above).

- [ ] **Step 2: Replace the `processXpAndProgression` callsite**

Find the existing block around line 237-247:

```ts
        // Fire-and-forget event log write.
        void Promise.resolve(
          supabase.rpc("record_level_up_event", {
            p_user_id: userId,
            p_character_id: characterId,
            p_level: newLevel,
            p_reward_ids: fired.map((r) => r.id),
          }),
        ).catch((err: Error) =>
          console.warn("[rewards] record_level_up_event failed", err),
        );
```

Replace it with:

```ts
        // Fire-and-forget event log write + card emit. Card emit is chained
        // after the RPC so the event row exists before we look it up.
        const rewardIds = fired.map((r) => r.id);
        const tierForCard = (tier === "free" || tier === "plus" || tier === "pro")
          ? (tier as CardSubscriptionTier)
          : "free";
        void (async () => {
          try {
            await supabase.rpc("record_level_up_event", {
              p_user_id: userId,
              p_character_id: characterId,
              p_level: newLevel,
              p_reward_ids: rewardIds,
            });
            await emitLevelUpCardsForLevel(supabase, {
              userId,
              characterId,
              level: newLevel,
              rewardIds,
              conversationId,
              userTier: tierForCard,
            });
          } catch (err) {
            console.warn(
              "[rewards] record_level_up_event or card emit failed",
              err,
            );
          }
        })();
```

`conversationId` is already destructured from `ctx` at the top of `processXpAndProgression` (verify by checking around line 108).

- [ ] **Step 3: Replace the `recordTierUpgradeEvents` callsite**

Find the block around line 517-526:

```ts
    void Promise.resolve(
      supabase.rpc("record_level_up_event", {
        p_user_id: userId,
        p_character_id: characterId,
        p_level: tierLevel,
        p_reward_ids: upgradeRewards.map((r) => r.id),
      }),
    ).catch((err: Error) =>
      console.warn("[rewards] tier-upgrade event failed", err),
    );
```

Replace it with:

```ts
    const upgradeRewardIds = upgradeRewards.map((r) => r.id);
    const tierForCard = (newTier === "free" || newTier === "plus" || newTier === "pro")
      ? (newTier as CardSubscriptionTier)
      : "free";

    // For tier-upgrade events we have no chat conversation in scope. Look up
    // the user's most recent conversation for this character, or skip card
    // emit entirely if none exists. Tier-upgrade card emit is best-effort.
    void (async () => {
      try {
        await supabase.rpc("record_level_up_event", {
          p_user_id: userId,
          p_character_id: characterId,
          p_level: tierLevel,
          p_reward_ids: upgradeRewardIds,
        });

        const { data: convo } = await supabase
          .from("conversations")
          .select("id")
          .eq("user_id", userId)
          .eq("character_id", characterId)
          .order("updated_at", { ascending: false })
          .limit(1)
          .maybeSingle();

        if (convo?.id) {
          await emitLevelUpCardsForLevel(supabase, {
            userId,
            characterId,
            level: tierLevel,
            rewardIds: upgradeRewardIds,
            conversationId: convo.id as string,
            userTier: tierForCard,
          });
        }
      } catch (err) {
        console.warn(
          "[rewards] tier-upgrade event or card emit failed",
          err,
        );
      }
    })();
```

If `conversations` table column is named differently (e.g. `last_message_at` instead of `updated_at`), adjust the order column. Verify with:

```bash
grep -hn "conversations\|order\|last_message_at\|updated_at" supabase/functions/_shared/chat_core.ts | head
```

- [ ] **Step 4: Verify TS compile**

Run: `/Users/alexk/.deno/bin/deno check supabase/functions/_shared/xp_engine.ts`
Expected: no errors.

- [ ] **Step 5: Commit**

```bash
git add supabase/functions/_shared/xp_engine.ts
git commit -m "$(cat <<'EOF'
xp_engine.ts: emit level-up cards after record_level_up_event

Chain emitLevelUpCardsForLevel after the existing RPC so cards
land in chat history right after the bot reply that earned the XP.
Both callsites updated:
  - processXpAndProgression (chat-stream level cross): uses
    conversationId from XpContext directly.
  - recordTierUpgradeEvents (future IAP webhook): looks up the
    user's most recent conversation for that character; skips
    card emit if no conversation exists yet.

Both keep fire-and-forget semantics (no await on the IIFE) so
chat-stream response time is unaffected.

Sub-spec G — docs/superpowers/specs/2026-05-03-level-up-cards-design.md
EOF
)"
```

---

## Task 6: Coordinator-only — deploy + smoke

**Files:** none modified.

This task is **not subagent-implementable** — it requires:
- `supabase` CLI authenticated to the project
- A test user account who can be made to cross a level
- Ability to inspect `messages` rows and `user_level_up_events` rows on remote

No migration to apply (sub-spec G adds no schema). Just deploy `chat-stream` (which now imports the updated `xp_engine.ts` + new `level_up_cards.ts`) and smoke-test.

- [ ] **Step 1: Deploy chat-stream**

```bash
supabase functions deploy chat-stream --no-verify-jwt
```

`chat-stream` is the user-facing chat endpoint and uses `--no-verify-jwt` per repo convention (`CLAUDE.md` rule: "ALWAYS deploy edge functions with `--no-verify-jwt`"). This is in line with sub-spec D's deployment of `chat-stream`.

- [ ] **Step 2: Smoke check 1 — fresh deploy doesn't crash**

Send any chat message as a test user (Flutter dev build). Expected: chat reply lands normally; no `[rewards]` or `[level_up_cards]` errors in logs.

```bash
supabase functions logs chat-stream --tail
```

- [ ] **Step 3: Smoke check 2 — level cross emits scene_pack_unlock card**

Pick a test user × character pair where current level is just below a pack-unlocking level (e.g. Lv 4, where Lv 5 unlocks `pack_night` + `feature_photos_unlock`).

Send chat messages until XP crosses the level. Then query:

```sql
SELECT
  conversation_id,
  role,
  metadata->>'card_kind' AS card_kind,
  metadata->>'version' AS version,
  metadata->'payload'->'pack'->>'id' AS pack_id,
  metadata->'payload'->>'level' AS level,
  jsonb_array_length(metadata->'payload'->'new_chips') AS chip_count,
  created_at
FROM public.messages
WHERE conversation_id IN (
  SELECT id FROM public.conversations
  WHERE user_id = '<test_user>' AND character_id = '<character>'
)
AND metadata->>'kind' = 'card'
ORDER BY created_at DESC
LIMIT 5;
```

Expected: 1 row with `card_kind='scene_pack_unlock'`, `version='1'`, `pack_id='night'`, `level='5'`, `chip_count` matching the count of `pack_night` chips in `_shared/photo_menu.ts`.

Verify `user_level_up_events.notified_at` is set:
```sql
SELECT level, notified_at FROM public.user_level_up_events
WHERE user_id = '<test_user>' AND character_id = '<character>'
ORDER BY created_at DESC LIMIT 5;
```

- [ ] **Step 4: Smoke check 3 — mode_unlock card**

Cross a mode-unlock level (e.g. Lv 11 → unlocks `mode_nerd`). Query messages as in Step 3. Expected: 1 row with `card_kind='mode_unlock'`, `payload.mode.id='nerd'`, `payload.changes` matches the `card_bullets.ru` from `_shared/mode_metadata.ts`.

- [ ] **Step 5: Smoke check 4 — milestone_credits is silent**

Cross Lv 25 (`milestone_lv25`). Expected: NO new card row in messages; `user_level_up_events.notified_at` IS still set (we processed the event with 0 cards emitted).

- [ ] **Step 6: Smoke check 5 — multi-level cross**

If a test user can be set up to cross two levels in one chat (via direct XP injection or rapid messaging), verify each level emits its own cards independently. E.g. Lv 9 → Lv 11 should produce: 1 scene_pack_unlock (Lv 10 / pack_weather) + 1 mode_unlock (Lv 11 / nerd).

If you can't trigger multi-cross naturally, simulate by manually clearing `notified_at` for a recent event:
```sql
UPDATE public.user_level_up_events SET notified_at = NULL
WHERE user_id = '<test_user>' AND level = <recent_level>;
```
Send a chat. Expected: card re-emitted (this creates a duplicate card row by design — production never does this manually).

Restore:
```sql
UPDATE public.user_level_up_events SET notified_at = now()
WHERE user_id = '<test_user>' AND level = <recent_level> AND notified_at IS NULL;
```

- [ ] **Step 7: Smoke check 6 — petless character + selfie_pet filter**

Pick a character whose canon `life_details.pet` is null (e.g. Marcus, Maya, or Nadia per sub-spec D's chip flavor generation log). Cross Lv 28 (Active Pack which includes `selfie_pet`). Query the card payload:

```sql
SELECT metadata->'payload'->'new_chips' FROM public.messages
WHERE metadata->>'card_kind' = 'scene_pack_unlock'
ORDER BY created_at DESC LIMIT 1;
```

Expected: `new_chips` array does NOT contain `selfie_pet`. Other Lv 28 chips present.

- [ ] **Step 8: Smoke check 7 — tier filter (free user, Lv 1)**

Find a free-tier test user × character at Lv 0 (no relationship). Send a first chat. They cross to Lv 1. Catalog has at Lv 1: `pack_base` (free), `mode_rockstar` (plus), `mode_royalty` (plus), `mode_astrology` (pro).

Expected cards: 1 `scene_pack_unlock` (Base) + 0 mode_unlock cards. Plus/Pro modes are filtered by `classifyRewards`.

If the test user is Plus tier: 1 scene_pack + 2 mode cards (rockstar, royalty).
If Pro: 1 scene_pack + 3 mode cards (rockstar, royalty, astrology).

- [ ] **Step 9: Smoke check 8 — chat-stream latency unchanged**

Time chat-stream calls before and after deploy on a non-leveling chat (no XP cross). Expected: no measurable latency change. The fire-and-forget IIFE around the RPC + emit means card insertion never blocks the response.

```bash
time curl -X POST "$SUPABASE_URL/functions/v1/chat-stream" \
  -H "Authorization: Bearer $REAL_USER_JWT" \
  -H "Content-Type: application/json" \
  -d '<chat_payload>'
```

- [ ] **Step 10: Tail logs during real traffic**

```bash
supabase functions logs chat-stream --tail
```

Watch for ~10 minutes. Expected: clean, no `[level_up_cards] ... failed` errors except expected "no event row yet" warnings (rare race during fire-and-forget RPC).

- [ ] **Step 11: Status report**

After smoke completes, note:
- Number of cards emitted in the first hour of real traffic
- Distribution by `card_kind` (mode_unlock vs scene_pack_unlock)
- Any `[level_up_cards] missing mode metadata` warnings (would indicate a catalog ↔ MODE_METADATA gap)
- Any `[level_up_cards] no event row yet` warnings (race condition rate)

---

## Self-Review

Fresh-eyes pass against `docs/superpowers/specs/2026-05-03-level-up-cards-design.md`:

**Spec coverage:**
- § 3.1 inline trigger after `record_level_up_event`: Task 5. ✅
- § 3.2 unified envelope (kind="card", card_kind, version, payload): Task 1. ✅
- § 3.3 `messages` row, role='assistant', content='': Task 4 (insert path). ✅
- § 3.4 future ritual kinds reuse the envelope: Task 1 (CardKind union has all 6). ✅
- § 4 read paths (rewards_catalog, character_rewards_flavor, photo_menu.ts, mode_metadata.ts): Tasks 2, 3, 4. ✅
- § 4.2 write paths (messages INSERT, notified_at UPDATE): Task 4. ✅
- § 4.3 no new schema: confirmed (no migration in any task). ✅
- § 5.1 tier filter applied at emit time: Task 1's `classifyRewards`. ✅
- § 5.2 example table (Lv 1 / Lv 5 / Lv 18 / Lv 25 / multi-level / milestone): covered by smoke checks 2, 3, 4, 5, 7. ✅
- § 5.3 `feature_photos_unlock` merged with `pack_night` at Lv 5: Task 2's builder treats them together (only one card emitted by classifyRewards lumping `photo_pack` + `feature_unlock`). ✅
- § 5.4 multi-level cross: Task 5's xp_engine wiring runs once per level naturally (the existing per-level loop is unchanged). ✅
- § 5.5 backfill: not needed; events table empty on remote. ✅
- § 6.1 / 6.2 payload shapes: Task 1 (interface) + Tasks 2/3 (builders). ✅
- § 6.3-6.6 ritual payloads: Task 1 defines interfaces only (no builders ship in G; sub-spec H ships them). ✅
- § 7 edge cases: covered by builder logic + smoke checks 5/6/7. ✅
- § 8 out-of-scope items: nothing in any task implements them. ✅
- § 9 smoke checks 1-10: Task 6 steps 2-10. ✅
- § 10 mapping: Tasks 1-5 + Task 6 (deploy). ✅

**Placeholder scan:** No "TBD" / "TODO" / "implement later". Every code step has complete code. Every command is exact. Smoke checks have real SQL.

**Type consistency:**
- `SubscriptionTier` defined in Task 1, imported in Task 5 (aliased to `CardSubscriptionTier` to avoid xp_engine's local alias collision). Consistent.
- `CardKind` defined Task 1, used in Task 4's `payloadRows` typing. Consistent.
- `CardEnvelope`, payload interfaces in Task 1; builders in Tasks 2-3 return them; orchestrator in Task 4 packs them under `metadata`. Consistent.
- `emitLevelUpCardsForLevel` function name used identically in Tasks 4 and 5. Consistent.
- `classifyRewards`, `buildScenePackPayload`, `buildModePayload` referenced consistently across Tasks 1-4.
- `messages.role='assistant'`, `content=''` (NOT NULL verified via the 2026-05-03 schema query). Consistent.
- Spec § 5.1 tier filter (free=0/plus=1/pro=2) matches Task 1's `TIER_RANK` map exactly.

No gaps. No drift.
