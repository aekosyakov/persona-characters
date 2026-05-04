# Daily Look — Photo Embedding Handoff (server-side)

**Status:** ready to implement.
**Date:** 2026-05-04.
**Driver:** client (persona_ai) shipped a redesigned `DailyLookCard` that hides itself when `payload.photo_url` is null. This doc specifies the server work to populate the field so cards become visible to users.
**Client commit:** `1cc1900` (`chat: redesign DailyLookCard — photo + tap-reveal blur + Like button`).

---

## 1. Problem

`daily_look` cards have shipped to production (16 deliveries on remote as of 2026-05-03), but the payload only carries text + `photo_request` (the *prompt*) — no actual photo. The client therefore renders nothing useful: the original handoff doc (`docs/ritual-cards-client-handoff.md` § 4) describes daily_look as text + buttons only, but the product spec (`photo-packs-and-rituals-v1-spec.md` § 13.1) is unambiguous that the character "sends one look/photo", with an Output of "photo card / chat message".

The client has been redesigned to render: ✦ Daily Look header → square photo (blurred until tapped) → caption → ♥ Нравится button. **It hides itself when `payload.photo_url` is null** so the current 16 in-flight cards remain invisible until this server work lands.

---

## 2. Required payload changes

Add two fields to `daily_look.payload`:

```jsonc
{
  "card_kind": "daily_look",
  "version": 1,
  "payload": {
    "title": "Daily Look",
    "text": "<RU character voice 80-220 chars>",
    "photo_url": "https://....supabase.co/storage/.../signed-url",   // NEW
    "photo_storage_path": "<bucket>/<path>/<file>.jpg",              // NEW (recommended)
    "photo_request": { ... },                                         // unchanged
    "actions": [...]                                                   // unchanged but ignored by V1 client
  }
}
```

### Field semantics

| Field | Type | Purpose |
|---|---|---|
| `photo_url` | `string` | Signed URL the client renders directly via `Image.network`. Long TTL recommended (24h+) since cards persist in chat history. |
| `photo_storage_path` | `string` (optional but recommended) | Bucket + path so the client can re-sign when the URL expires. Mirrors the existing `metadata.storage_path` pattern used by `ai_generated` photos. |

The client already handles re-signing for `ai_generated` photos via `_cachedSignedUrl('generated-selfies', storagePath, 3600)` in `chat_repository.dart:550-570`. Using the same bucket lets the daily_look path reuse that codepath if you wire it through.

---

## 3. Implementation plan (server)

### 3.1 Touchpoints

| File | Change |
|---|---|
| `supabase/functions/_shared/ritual_emit.ts` — `runDailyLookForUser` | Generate photo via existing pipeline before inserting the card row; populate `payload.photo_url` and `payload.photo_storage_path` from the gen result. |
| `supabase/functions/_shared/level_up_cards.ts` — `DailyLookPayload` type | Add `photo_url?: string` and `photo_storage_path?: string` (kept optional in the type so degradation is graceful if generation fails — see § 5). |
| `supabase/functions/generate-photo/...` (or wherever the generator lives) | Reuse for the daily_look path. The `photo_request` already carries `category`, `subcategory`, `scene_hint`, `mode` — feed through unchanged. |

### 3.2 Generation flow

```
runDailyLookForUser(user, character)
  ↓
  1. Build photo_request (existing logic)
  2. Call generate-photo with photo_request payload
     ↓
     - bypass user photo-credit deduction (this initial gen is free)
     - mark the storage object as a daily-look gen if you want to filter later
  3. Receive { signedUrl, storagePath } from the generator
  4. Build DailyLookPayload with photo_url=signedUrl, photo_storage_path=storagePath
  5. Insert messages row with role='assistant', metadata.kind='card', metadata.card_kind='daily_look', metadata.payload=DailyLookPayload
```

### 3.3 Credit handling

Per `photo-packs-and-rituals-v1-spec.md` § 13.1: **"Initial Daily Look image should not consume user-initiated photo quota."** The `generate-photo` codepath today deducts a credit; this call needs a flag (or a sibling internal entry point) that bypasses the deduction. Suggested:

- Add a `chargeUser: boolean` parameter to the generator's internal call shape.
- Daily look passes `chargeUser: false`.
- "More" / regenerate via the `photo_more` action passes `chargeUser: true` (per spec, regeneration consumes a credit).

Audit/log it as a "daily_look_initial" event so it shows up in usage reports without polluting the user-facing credit ledger.

### 3.4 Primary companion only

Per `photo-packs-and-rituals-v1-spec.md` § 13.1: **"Run for Primary companion only."** Today `runDailyLookForUser` is dispatched per (user, character) for every active relationship. Narrow it to `WHERE characters.is_primary = true` (or whatever the canonical "primary companion" predicate is in this codebase — check `characters` table or character bundle definition).

### 3.5 Inactive-user pending state (optional, V1.5)

Spec § 13.1 also says:

> "If user active in last 48h: generate/send image. If inactive >48h: create lightweight pending card, generate lazily when opened."

V1: ignore this. Always generate. Lazy generation with pending card is V1.5+ and adds complexity (pending state in the row metadata, lazy gen trigger on chat open).

---

## 4. Wire-format compatibility

The new fields are **optional on the type** for forward-compat, but **on the server side they're hard-required**. Server contract:

- **Photo gen succeeds** → emit card with `photo_url` + `photo_storage_path` populated. Both always present in real payloads.
- **Photo gen fails** (generator returns null, upload fails, network throws) → **NO CARD EMITTED**. The `ritual_runs` row is marked `status='failed', skip_reason='photo_gen_failed'`. The user sees nothing for that day; tomorrow's daily_look retries.
- Pre-deploy in-flight cards (the existing 16) remain unchanged. Client null-hide path stays as defensive scaffolding but should never trigger going forward.
- Old client builds reading the new payload won't break — they just don't render the photo.

Once this server change ships, the existing 16 production cards remain photo-less (they were generated before the schema change). The client null-hide path takes care of them; they age out of chat history naturally. No backfill needed — daily_look fires daily, so users see fresh ones within 24h.

---

## 5. Smoke checks

After deploy:

1. **Force a daily_look fire** for a primary-companion user via the existing smoke harness pattern (the `daily-take` smoke harness at `scripts/smoke_*` is a good template — file `scripts/smoke_daily_look.ts` if needed).
2. Inspect the inserted `messages` row:
   ```sql
   SELECT m.metadata FROM messages m
   WHERE m.metadata->>'kind' = 'card'
     AND m.metadata->>'card_kind' = 'daily_look'
   ORDER BY m.created_at DESC LIMIT 1;
   ```
   Expected: `payload.photo_url` is a non-null signed URL, `payload.photo_storage_path` is `generated-selfies/...` or wherever you stored it.
3. **Check storage**: object exists at `photo_storage_path` and is publicly accessible via `photo_url` (HTTP 200).
4. **Check credit ledger**: no `photo_spend` row was created for the daily_look generation. The user's `image_quota_remaining` should be unchanged.
5. **Client smoke**: open chat with the affected character on the iOS simulator. The daily_look card should render the new design (✦ Daily Look header → blurred photo → tap reveals → caption → Like button). Tapping the photo un-blurs it. Tapping ♥ Нравится sends "нравится твой лук" as a user message.
6. **Non-primary character smoke**: verify no daily_look fires for non-primary characters. Should not appear in their `messages`.

---

## 6. Out of scope (V1)

| Deferred | Reason |
|---|---|
| `photo_more` regeneration with credit deduction | Client doesn't surface the action button for daily_look in V1 (only the Like button is rendered). When V1.5 adds it, server-side already supports it via the existing photo_more dispatch. |
| Lazy generation for inactive users | V1.5+. V1 always generates eagerly. |
| Per-character photo style customization (mode-aware prompts) | Already handled by `photo_request.mode` field. Client passes through the active Mode if set. |
| Backfilling the 16 in-flight production cards | Not required; new daily_look fires daily and will populate. |
| Photo URL re-signing on client load | Not required if `photo_url` has a long TTL (24h+). Add `photo_storage_path` for future re-signing if observed expiry becomes a problem. |

---

## 7. Client integration verified ahead of server

- Model: `lib/data/models/cards/daily_look_payload.dart` carries optional `photoUrl` + `photoStoragePath`.
- Renderer: `lib/features/chat/widgets/cards/daily_look_card.dart` renders the photo when present, hides when null.
- Dispatch: `lib/features/chat/widgets/cards/card_renderer.dart` routes `CardKind.dailyLook` to the renderer.
- Test: `test/features/chat/widgets/cards/daily_look_card_test.dart` — 4 widget tests including null-photo hide path.

When server lands the photo URL, no client work is required.
