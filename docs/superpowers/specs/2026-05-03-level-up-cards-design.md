# Sub-spec G — Level-Up Cards in Chat — Design

**Status:** Approved 2026-05-03 (brainstorm). Implementation plan pending.
**Owner:** server side (this repo).
**Spec sources:**
- `persona_overview_v2.md` § 13 (level-up moment in chat)
- `photo-packs-and-rituals-v1-spec.md` § 11 (Pulse unlock cards — Scene Pack + Mode), § 18 (ritual outputs)

---

## 1. Intent

When a user crosses a level for a character, materialize a structured "card" message in the chat thread for level-up rewards that have a CTA. The card sits in chat history forever, the user can tap when convenient, and the existing realtime subscription on conversations surfaces it without new client plumbing.

Two card kinds ship in V1 (sub-spec G):
- **`scene_pack_unlock`** — emitted when a level unlocks a photo pack or the photos feature. Lists the new chips, CTA opens the photo menu.
- **`mode_unlock`** — emitted per mode when a level unlocks a mode. CTA applies the mode.

Four additional card kinds are **defined here but shipped later in sub-spec H (Rituals)**: `daily_look`, `weekly_playlist`, `friday_watchlist`, `city_radar`. Locking their envelope and payload shapes now means sub-spec H needs zero schema work — only emitter logic.

Closes spec § 22 next-step #4 ("Implement level-up custom messages в чате") for the 2 in-scope patterns. Drops the 2 legacy patterns (Quick prompt unlock, Memory pin) and postpones the standalone Style category reward entirely.

---

## 2. UX summary (informative; client owns rendering)

### Scene Pack unlock (per `photo-packs-and-rituals-v1-spec.md` § 11.1)

```text
JUST UNLOCKED · Lv 5

🌙 Night Pack

New photo requests:
Ночная прогулка · Позднее селфи · Ночная улица · Не спится

[Open photo menu]
```

Tap CTA → opens photo menu, highlights newly unlocked chips.

### Mode unlock (per § 11.2)

```text
JUST UNLOCKED · Lv 18

🧛 Vampire Mode

Changes:
• voice gets darker
• photos get gothic night styling
• chat gets crimson/violet accents

[Try Vampire Mode]
```

Tap CTA → sets `user_character_styles.roleplay_id = 'vampire'` for this user × character.

Server returns the data; client renders the cards.

---

## 3. Architecture

### 3.1 Trigger — inline at chat-stream time

```
User sends message
  → chat-stream / xp_engine processes XP
  → If level cross: record_level_up_event RPC creates user_level_up_events row
  → After event recorded: classify reward_ids → emit cards
     • For each level event with photo-eligible rewards → 1 scene_pack_unlock card
     • For each mode_unlock reward at that level → 1 mode_unlock card
  → Insert messages row(s) with role='assistant', metadata={kind:"card", ...}
  → Mark user_level_up_events.notified_at = now()
  → Existing realtime subscription on conversations surfaces the row(s) to the client
```

xp_engine already detects level cross and writes to `user_level_up_events` via the existing `record_level_up_event` RPC (current behavior). The new step is: after the RPC returns, look at the `reward_ids[]` and emit one or more cards.

Cards land in the same chat-stream response cycle. No new endpoint. No client polling.

### 3.2 Card envelope — unified across level-up and rituals

Every card row in `messages` has this `metadata` shape:

```ts
{
  kind: "card",                    // marker for "this row is a card"
  card_kind: CardKind,             // discriminator
  version: 1,
  payload: { /* shape per card_kind */ }
}
```

```ts
type CardKind =
  // Sub-spec G (this spec) — ships now
  | "scene_pack_unlock"
  | "mode_unlock"
  // Sub-spec H (Rituals) — defined here, shipped later, no schema change required
  | "daily_look"
  | "weekly_playlist"
  | "friday_watchlist"
  | "city_radar";
```

The `version` field is a forward-compatibility hatch: future schema revisions bump the integer; clients render `version: 1` payloads only.

### 3.3 Persistence — `messages.metadata`, no new tables

Cards are real `messages` rows:

```sql
INSERT INTO public.messages
  (conversation_id, role, content, metadata)
VALUES
  ($conversation_id, 'assistant', '', $metadata_jsonb);
```

- `role = 'assistant'` — visually sits in the assistant column.
- `content = ''` — empty string. Implementer should verify the column's nullability (`SELECT is_nullable FROM information_schema.columns WHERE table_schema='public' AND table_name='messages' AND column_name='content'`); if NULL is allowed, `content = NULL` is also acceptable. Either way, renderable content lives in `metadata.payload`.
- `metadata` — the envelope from § 3.2.

The `messages` table is already realtime-replicated (per migration 00098 `enable_realtime_conversations`); clients with a subscription on the conversation see the new row immediately.

No new table, no new migration.

### 3.4 Sub-spec H (Rituals) plugs in without schema change

The future ritual scheduler (sub-spec H) will:
- Run as a cron (per `photo-packs-and-rituals-v1-spec.md` § 16).
- For each due ritual, build the appropriate card payload.
- Insert into `messages` with the same envelope (`kind: "card"`, `card_kind: "daily_look" | …`).

Same persistence mechanism, same realtime delivery, same client renderer. The only sub-spec-H-specific work is the scheduler logic + payload generation per ritual type.

---

## 4. Data — read paths and write paths

### 4.1 Read paths (during card emission)

| Source | Used for |
|---|---|
| `user_level_up_events.reward_ids[]` (just-written row) | classify which cards to emit |
| `rewards_catalog` rows for each reward_id | get `type`, `payload`, `flavor_key` |
| `character_rewards_flavor` for the relevant `flavor_key` | get per-character `title` / `character_voice_intro` strings |
| `_shared/photo_menu.ts` (in code, not DB) | resolve `pack_id` → list of new chips |
| `_shared/mode_metadata.ts` (in code, sub-spec D) | resolve `mode_id` → name / icon / `card_bullets` |

### 4.2 Write paths

- `INSERT INTO public.messages` — one row per card emitted
- `UPDATE public.user_level_up_events SET notified_at = now()` — one update per level event after all its cards are inserted (idempotency: if `notified_at IS NOT NULL`, skip emission)

### 4.3 No new schema

No migration. No new table. No new RPC. The only DB writes are inserts into existing `messages` and updates on existing `user_level_up_events`.

---

## 5. Classification rules (which reward → which card)

For each `user_level_up_events` row with `notified_at IS NULL`:

```text
Step 1: For each reward_id in the row, look up rewards_catalog.type.

Step 2: Group by type.
  - photo_pack rewards     → 1 scene_pack_unlock card grouping all of them
  - feature_photos_unlock  → 1 scene_pack_unlock card (or merged into above if same level)
  - mode_unlock rewards    → 1 mode_unlock card per mode
  - milestone_credits      → no card in V1 (silent ledger update)
  - feature_unlock other   → no card in V1
  - style category future  → no card in V1 (category is empty)

Step 3: For each card, build its payload (§ 6).

Step 4: Insert card rows into messages.

Step 5: UPDATE user_level_up_events.notified_at = now().
```

### 5.1 Tier filter — defensive, applied at emit time

If `user_level_up_events.reward_ids[]` contains a reward whose `tier_required` exceeds the user's current `profiles.subscription_tier` (rank: free=0, plus=1, pro=2), the emitter MUST filter it out before emitting a card. Free users never see a `mode_unlock` card for a Plus mode, even if upstream code accidentally bundled it.

This is a belt-and-suspenders check — the upstream `record_level_up_event` may already filter, but the spec doesn't promise it does, so we filter here. Verify upstream behavior during implementation; if it already filters, this step is a no-op fast path.

### 5.2 Examples

(Assume tier filter from § 5.1 has been applied. Examples show what's left after filtering.)

| Level | reward_ids (post-filter) | Cards emitted |
|---|---|---|
| Lv 1 (free user) | `pack_base` | 1× `scene_pack_unlock` (Base) |
| Lv 1 (Plus user) | `pack_base`, `mode_rockstar`, `mode_royalty` | 1× `scene_pack_unlock` (Base) + 2× `mode_unlock` (Rockstar + Royalty) |
| Lv 1 (Pro user) | `pack_base`, `mode_rockstar`, `mode_royalty`, `mode_astrology` | 1× `scene_pack_unlock` + 3× `mode_unlock` |
| Lv 5 | `feature_photos_unlock`, `pack_night` | 1× `scene_pack_unlock` (groups both — see § 5.2) |
| Lv 6 | `mode_poetic` | 1× `mode_unlock` |
| Lv 11 | `mode_nerd` | 1× `mode_unlock` |
| Lv 18 | `mode_vampire` | 1× `mode_unlock` |
| Lv 25 | `milestone_lv25` | 0 cards (silent) |
| Lv 28 | `mode_noir`, `pack_active` | 1× `scene_pack_unlock` (Active) + 1× `mode_unlock` (Noir) |
| Lv 50 | `milestone_lv50` | 0 cards (silent) |

### 5.3 `feature_photos_unlock` at Lv 5 — merged or separate?

Both `feature_photos_unlock` and `pack_night` unlock at Lv 5. The card emitter groups them into **one `scene_pack_unlock` card** (the pack is the headline; the feature unlock is implicit — if the user is seeing the pack's chips, they obviously have photos). The card payload's `pack` field references `pack_night`; `feature_photos_unlock` is consumed silently.

If `feature_photos_unlock` ever moves to a level where no pack also unlocks (it doesn't today), the emitter still creates a `scene_pack_unlock` card with `pack: null` and the chip list = the Lv 1 base chips that just became visible. Defensive default; never expected to fire under the current catalog.

### 5.4 Multi-level cross

If the user's XP gain crosses multiple levels in a single chat turn (e.g. Lv 9 → Lv 11), `record_level_up_event` writes one row per level (the unique constraint enforces this). The emitter processes all unnotified events in level-ascending order, emitting cards per level. Two level crosses can produce up to 2 + 2N cards (where N is number of modes that unlock).

### 5.5 Backfill of pre-existing unnotified events

The `user_level_up_events` table is currently empty on remote (verified 2026-05-03). No backfill needed. If pre-existing unnotified events did exist, the first chat after deploy would trigger card emission for all of them — acceptable.

---

## 6. Payload shapes — all 6 card kinds locked here

### 6.1 `scene_pack_unlock` (sub-spec G ships)

```ts
{
  card_kind: "scene_pack_unlock",
  version: 1,
  payload: {
    level: number,                          // e.g. 5
    pack: {
      id: string,                           // ScenePack id, e.g. "night"
      name: string,                         // "Night Pack"
      icon: string,                         // "🌙"
    } | null,                               // null only in defensive `feature_photos_unlock`-alone case
    new_chips: Array<{
      id: string,                           // chip id, e.g. "selfie_night_out"
      label: string,                        // RU label, "Ночная прогулка"
      category: "selfie" | "outfit" | "place" | "mood",
    }>,
    cta: {
      action: "open_photo_menu",
      label: string,                        // "Open photo menu"
    },
  }
}
```

The `new_chips` list is built at emit time by reading `_shared/photo_menu.ts` for the chips whose `packId` matches the unlocked pack. Chip labels come from the `label.ru` field in `PhotoSubcategory`. If the character has no canonical pet (`character.life_details.pet IS NULL`), `selfie_pet` is filtered out.

### 6.2 `mode_unlock` (sub-spec G ships)

```ts
{
  card_kind: "mode_unlock",
  version: 1,
  payload: {
    level: number,                          // e.g. 18
    mode: {
      id: string,                           // mode slug, e.g. "vampire"
      name: string,                         // "Vampire Mode"
      icon: string,                         // "🧛"
    },
    changes: string[],                      // 1-3 short bullets, e.g.
                                            // ["voice gets darker",
                                            //  "photos get gothic night styling",
                                            //  "chat gets crimson/violet accents"]
    cta: {
      action: "apply_mode",
      label: string,                        // "Try Vampire Mode"
      mode_id: string,                      // "vampire" — duplicates mode.id for client convenience
    },
  }
}
```

The `changes` bullets come from `_shared/mode_metadata.ts` `card_bullets` field (sub-spec D shipped this) for the mode being unlocked. Mode `name` and `icon` come from the same source.

### 6.3 `daily_look` (sub-spec H ships)

```ts
{
  card_kind: "daily_look",
  version: 1,
  payload: {
    title: string,                          // "Daily Look"
    text: string,                           // character voice intro
    photo_request: {                        // structured payload for "More" CTA
      category: "selfie" | "outfit" | "place" | "mood",
      subcategory: string,                  // chip id
      scene_hint: string,                   // English, server-side prompt fragment
      mode: string | null,                  // e.g. "vampire" or null
    },
    actions: Array<{
      label: string,
      type: "photo_more" | "chat",
      content?: string,                     // for type="chat"
    }>,
  }
}
```

### 6.4 `weekly_playlist` (sub-spec H ships)

```ts
{
  card_kind: "weekly_playlist",
  version: 1,
  payload: {
    title: string,                          // "Weekly Playlist"
    text: string,                           // character voice intro
    tracks: Array<{
      title: string,
      artist: string,
      why: string,                          // 1-line rationale
    }>,
    actions: Array<{
      label: string,
      type: "music" | "chat",
      content?: string,
    }>,
  }
}
```

### 6.5 `friday_watchlist` (sub-spec H ships)

```ts
{
  card_kind: "friday_watchlist",
  version: 1,
  payload: {
    title: string,                          // "Friday Watchlist"
    text: string,                           // character voice intro
    shows: Array<{
      title: string,
      reason: string,                       // 1-line rationale
    }>,
    actions: Array<{
      label: string,
      type: "tv" | "chat",
      content?: string,
    }>,
  }
}
```

### 6.6 `city_radar` (sub-spec H ships)

```ts
{
  card_kind: "city_radar",
  version: 1,
  payload: {
    title: string,                          // "City Radar"
    text: string,                           // character voice intro
    event: {
      name: string,
      date: string,                         // ISO date
      venue: string,
      city: string,
      ticket_url: string,
    },
    actions: Array<{
      label: string,
      type: "events" | "reminder" | "chat",
      content?: string,
    }>,
  }
}
```

---

## 7. Edge cases and failure modes

| Case | Behavior |
|---|---|
| User levels up but the level has no card-eligible rewards (e.g. Lv 25 / milestone_credits only) | No cards inserted. `notified_at` still set to `now()` on the event row (we processed it; produced 0 cards). |
| User levels up multiple levels in one turn | One event row per level, one (or more) card per level, all emitted in level-ascending order. |
| User has a relationship at Lv 100 (above catalog cap) | xp_engine already gates at LEVEL_CAP=50; no events for cap-exceeding levels. No cards. |
| Photo pack unlocks but the character canon has no pet | `selfie_pet` filtered from `new_chips` list at emit time. Other chips unaffected. |
| Mode unlocks but `_shared/mode_metadata.ts` has no entry for the mode_id | Card emitter logs `[level_up_card] missing mode metadata for X`, skips emitting that mode card, continues with the rest. Defensive. |
| `record_level_up_event` succeeds but card insertion fails | `notified_at` stays NULL. Next chat-stream call retries emission. Idempotent via PK on `user_level_up_events`. |
| Multiple chat-stream calls process the same event concurrently | First to UPDATE `notified_at` wins. Second sees `notified_at IS NOT NULL` and skips. |
| User opens chat after a long offline period and crosses Lv 5 → Lv 6 in one turn | Two cards emitted (scene_pack_unlock for Lv 5 + mode_unlock for Lv 6). Both visible after the bot reply. |
| User on Plus tier crosses Lv 1 (Plus modes unlock retroactively) | At first interaction, xp_engine processes the XP and may issue catch-up events. Events fire cards. |
| `messages` insert fails (disk full, RLS misconfig) | `notified_at` stays NULL, retried next chat. Error logged. |
| `chat-stream` returns success to client but card-emit step crashed silently | Next chat-stream call retries. Worst case: card lands one turn late. |

---

## 8. Out of V1 scope

| Deferred | Reason |
|---|---|
| **Standalone Style category reward** (originally spec § 5 third category) | User decision 2026-05-03: postponed or removed entirely. Per-mode chat tints (e.g. "crimson/violet accents") are part of the Mode unlock card's `changes` list, not a separate reward. Catalog has 0 `style` rows; can stay that way or rename the category enum later. |
| Pattern 2 "Quick prompt unlock" | Legacy. Modes already cover the "new ways to talk" affordance; no need for a separate card. |
| Pattern 4 "Memory pin Lena bubble" | Legacy. Pin slots are always-on with tier limits, not a per-level reward. If we ever add a Lena-says-pin-this nudge, it's a separate feature, not a level-up card. |
| Cards for `milestone_credits` (Lv 25, Lv 50) | Spec § 11 doesn't define a credits-gift card pattern. Credits land silently in `photo_credits_ledger`; client surfaces the new balance the next time the user opens the photo sheet. |
| Cards for `feature_unlock` types other than `feature_photos_unlock` | The catalog has only `feature_photos_unlock` today. If future feature unlocks land, define their card kind then. |
| Cron / background materialization | Inline emission at chat-stream time covers V1. The future ritual scheduler will use cron, but it writes the same `messages` row shape. |
| Backfill of historical level events into cards | `user_level_up_events` is empty on remote; no backfill needed. |
| Edit / dismiss / re-emit a card | One-shot. Cards are immutable rows once written. |
| Card analytics dashboard | Use the `metadata.card_kind` index later if needed. Not V1. |
| Catalog → mode metadata reverse lookup table | Use the existing in-code `mode_metadata.ts` directly. No DB join. |
| Per-character flavor inside card text (Lena's specific Vampire intro vs Maya's) | V1 uses universal mode bullets from `mode_metadata.ts`. Per-character flavor for cards is a § 17 V2 feature. |

---

## 9. Smoke checks (informative — for the implementation plan)

1. **User crosses Lv 5 (Night Pack)** → 1 `scene_pack_unlock` card row appears in `messages`, payload contains `pack.id="night"`, `new_chips` lists exactly the chips whose `packId="night"`. `user_level_up_events.notified_at` set.
2. **User crosses Lv 18 (Vampire mode)** → 1 `mode_unlock` card row, `payload.mode.id="vampire"`, `changes` matches `mode_metadata.vampire.card_bullets`. `notified_at` set.
3. **User crosses Lv 25 (milestone credits)** → 0 card rows. `notified_at` set (event processed, 0 cards is valid).
4. **Plus user at Lv 1** → 1 `scene_pack_unlock` (Base) + 2 `mode_unlock` cards (rockstar + royalty), 3 messages rows total.
5. **User crosses Lv 9 → Lv 11 in one chat turn** → events for Lv 10 + Lv 11. Lv 10 has `pack_weather` → 1 scene_pack_unlock. Lv 11 has `mode_nerd` → 1 mode_unlock. 2 cards total.
6. **Re-emission idempotency** — manually clear one `notified_at`, send another chat. The card is re-inserted; original card is still in messages. Two card rows for the same level. (Acceptable because manual intervention; production never clears `notified_at`.)
7. **Concurrent chat-stream calls for the same level cross** — first writes `notified_at`, second sees it set and skips. Only 1 card row.
8. **Character with no pet** crosses Lv 28 (Active Pack which includes `selfie_pet`) → `new_chips` list excludes `selfie_pet`. Other Active chips present.
9. **Mode with missing metadata** — synthetic test: insert a level event with reward_ids=`['mode_doesnotexist']` → no card emitted, error logged, `notified_at` still set.
10. **Card row visible in chat history** — query `messages` for the conversation; the card row sits between regular messages with `metadata.kind='card'`. Realtime subscription delivers it to clients without polling.

---

## 10. Mapping to existing code

| Touchpoint | Action |
|---|---|
| `supabase/functions/_shared/level_up_cards.ts` | NEW helper — classifyRewards, buildScenePackPayload, buildModePayload, emitCards |
| `supabase/functions/_shared/xp_engine.ts` | MODIFY — after `record_level_up_event` RPC succeeds, call `emitCards()` for the just-written event |
| `supabase/functions/_shared/photo_menu.ts` | REUSE — read `PhotoSubcategory` array to build `new_chips` list per pack |
| `supabase/functions/_shared/mode_metadata.ts` | REUSE — read `MODE_METADATA[mode_id]` for `name`, `icon`, `card_bullets` |
| `supabase/functions/_shared/config.ts` | NO change — the emitter has no tunable constants in V1 (no enable flag, no rate limit, no length budgets needed). Add a block later if a tunable surfaces. |
| `supabase/migrations/` | NO new migration |
| `messages` table | NO schema change; add rows via existing INSERT path |
| `user_level_up_events` table | NO schema change; UPDATE existing column `notified_at` |

The card emitter is invoked from `xp_engine.ts` only. `chat-stream/index.ts` itself is not modified — xp_engine is already called by chat-stream as part of the post-reply flow.

---

## 11. Why this is the right shape

- **No new tables or migrations** — riding existing `messages` and `user_level_up_events` infrastructure.
- **One persistence path for both level-up cards and future ritual cards** — sub-spec H needs zero schema work; only emitter logic + scheduler.
- **Inline at chat-stream time** — card lands right after the bot reply that earned the XP. No client polling, no realtime fallback ambiguity, no race with the chat-stream response.
- **`role='assistant'` with empty `content`** — uses existing visual rendering slot; client distinguishes cards from text by checking `metadata.kind === 'card'`.
- **Six `card_kind` values defined upfront** — payload contracts locked here, never revisited when sub-spec H builds rituals.
- **`milestone_credits` silently land in ledger** — matches spec § 7 where photo credits are surfaced only at spending moments, not as celebration cards.
- **Style category dropped, per-mode UI tints stay inside Mode unlock card** — keeps the Mode promise honest ("voice + photos + chat tint, all reversible") without standing up an empty reward category.
