# Sub-specs A + B + C — Unified Flutter Client Handoff

**Status:** server-side shipped to production on 2026-05-02. Client integration pending.
**Branch:** `main`. **Last server commit:** `6481487` (sub-spec C hotfix `00148_fix_poet_slug`).
**Migrations applied to remote:** `00133`–`00137` (Memory V1, prior), `00138`–`00139` (Reward Catalog), `00140`–`00143` (Photo Credits + legacy drop), `00144`–`00148` (Mode/Tier Gating).
**Edge functions deployed:** chat-stream `v378`, generate-photo, generate-diary-entry (now returns 410), all 24 functions on the new code path.

This document consolidates the contract between the server and the Flutter client across the three server-side sub-specs that landed today and are not yet integrated:

- **Sub-spec A — Reward Catalog V1** (full handoff: `docs/reward-catalog-v1-client-handoff.md`)
- **Sub-spec B — Photo Credits V1** (full handoff: `docs/photo-credits-v1-client-handoff.md`)
- **Sub-spec C — Mode/Tier Gating Cleanup** (this is the new one — covered inline below)

The per-sub-spec handoffs above are the authoritative contracts for **how** to integrate. This unified doc focuses on **what to do first**, what's at risk, and how to verify everything works together. Read this doc, then drop into the linked per-spec handoffs for code shapes.

---

## TL;DR — priority order

| # | Priority | What | Why | Effort |
|---|---|---|---|---|
| 1 | 🚨 Critical | Remove any reads of the dropped `feature_unlock_levels` table | Table no longer exists; reads will 4xx/5xx | S |
| 2 | 🚨 Critical | Hide `generate-diary-entry` UI surface entirely | Function returns HTTP 410 — feature is paused | XS |
| 3 | 🟡 Important | Stop relying on `unlocked_features` SSE field for memory/diary/secret | Field is now always `[]` (or omitted) | S |
| 4 | 🟡 Important | Smoke Photo Credits V1 — 8-step checklist | Verifies the credit ledger replaces the old monthly cap | M |
| 5 | 🟡 Important | Verify Reward Catalog V1 wiring (`user_level_up_events` stream + `rewards_catalog` cache) | New unlock-celebration source | M |
| 6 | 🟢 Bonus | Mode picker — render lock icons + tier badges using `rewards_catalog` | New metadata for `mode_anime` / `mode_gen_z`; existing modes too | M |

If you only have one afternoon: do **#1, #2, #3** (critical fixes) and run **#4** (photo smoke). The rest can land in a follow-up.

---

## § 1 — 🚨 Critical: `feature_unlock_levels` table is gone

### What changed

Migration `00144_drop_feature_unlock_levels.sql` dropped the table entirely. Any Flutter code reading from it will fail.

### Where to look

Most likely call sites in the Flutter app (per project memory, 2026-04-27 snapshot):
- `FeatureUnlockRepository` — loaded at app startup; provided via `RepositoryProvider`. **High probability this reads `feature_unlock_levels`.**
- Any direct `supabase.from('feature_unlock_levels').select(...)` call.
- Any place that expected `unlocked_features` from chat-stream SSE to drive a "🎉 Memory unlocked at Lv 10" celebration.

### What to do

1. **Replace `FeatureUnlockRepository` with a `RewardCatalogRepository`.** The new source is `rewards_catalog` (public read, anonymous-safe, 19 rows after sub-spec C). Cache at app startup; refresh on foreground. See sub-spec A handoff § "Read APIs" for code shape.

2. **Map old `feature` slugs to catalog `id`s** if any UI hardcoded the old names:

   | Old `feature_unlock_levels.feature` | New catalog row | Lv |
   |---|---|---|
   | `photo` (5) | `feature_photos_unlock` | 5 |
   | `memory` (10) | **No catalog row** — Memory is now drip per V1 spec | — |
   | `diary` (25) | **No catalog row** — diary feature is paused | — |
   | `secret` (50) | **No catalog row** — not migrated to catalog yet | — |
   | `quest` (15) | already deleted in migration 00119 | — |

   Memory / diary / secret lost their unlock-celebration source. If the UI surfaces "memory unlocks at Lv 10" today, replace the level lookup with the constant `10` (or remove the surface entirely if Memory V1 already drips memories from the start). Same for secret-photos at Lv 50 — it's still a real game-loop reward, just no longer announced via `unlocked_features` SSE; if you want to keep it celebrated, request that the server team adds a `feature_secret_photos_unlock` row to the catalog.

3. **Remove any `await supabase.from('feature_unlock_levels')...` calls** entirely. They'll silently fail at runtime; better to error at compile time.

### Smoke

After the fix:
- App startup with no network → no crash.
- Cold-start with a Lv 10 user → no error toast about missing table.
- Memory tab on a Lv 10 user → still loads, still shows Pinned/Active/Archive (Memory V1 contract is unchanged).

---

## § 2 — 🚨 Critical: Diary feature is paused (HTTP 410)

### What changed

`generate-diary-entry` now returns:

```http
HTTP/1.1 410 Gone
Content-Type: application/json

{"error":"Diary feature is currently disabled"}
```

Any UI button, scheduled trigger, or background pre-fetch that calls this endpoint will get a 410.

### What to do

- **Hide the entire diary feature surface.** No button, no menu entry, no settings toggle. Per the spec, diary will return as a different shape (special-message surface) when product re-prioritizes it; treat this as feature flag = OFF.
- **Cancel any client-side scheduled invocations** of generate-diary-entry. If the Flutter app has its own retry-on-error logic for diary calls, suppress it for 410 responses.
- **Server-side cron job in migration 00027 still fires nightly at 03:00 UTC** and will get 410s indefinitely. That's harmless server noise, not a client concern.

### Smoke

- Curl `POST /functions/v1/generate-diary-entry` with a user JWT → 410 with the body above.
- App: no diary button visible anywhere.

---

## § 3 — 🟡 Important: `unlocked_features` SSE field is now empty

### What changed

The chat-stream SSE response still includes `unlocked_features: string[]` for backward-compat schema reasons, but the array is always empty after sub-spec C. The legacy `feature_unlock_levels` → `unlocked_features` pipeline that produced `["photos"]` / `["memory"]` / `["diary"]` / `["secret"]` celebrations is gone.

### What to do

Two options:

**Option A (recommended) — switch to `user_level_up_events`.** Sub-spec A shipped a richer per-character event stream that's polled after every chat turn:

```dart
final pending = await supabase
  .from('user_level_up_events')
  .select()
  .eq('user_id', userId)
  .eq('character_id', characterId)
  .filter('notified_at', 'is', null)
  .order('created_at');
```

Each row carries `reward_ids: string[]` referencing `rewards_catalog.id` — strictly richer than the old `unlocked_features` strings. After rendering, mark notified via `mark_level_up_event_notified` RPC. Full code in sub-spec A handoff § "Read APIs" (3) and (4).

**Option B (minimum work) — just stop reading `unlocked_features`.** If the client doesn't currently render unlock celebrations, do nothing — the empty field is harmless.

### Smoke

- Cross a level by chatting → catalog-driven celebration card appears (if Option A is wired).
- Catch a chat turn at Lv 10 (or any non-catalog level) → no orphaned "memory unlocked" toast (was previously sourced from `unlocked_features`).

---

## § 4 — 🟡 Photo Credits V1 smoke (sub-spec B)

The full contract is in `docs/photo-credits-v1-client-handoff.md`. Architecturally:

- **Single ledger** (`photo_credits_ledger`) replaces `monthly_image_usage` + `image_boosters` (both dropped).
- **`image_quota_remaining` / `image_quota_limit` SSE fields keep their names and shapes** — semantics shifted from "monthly cap remaining" to "credits remaining," but the existing Flutter paywall code reading these fields keeps working.
- **Charge-on-success**: failed photo gens don't deduct.

### 8-step smoke checklist

Run against deployed prod with a real user:

1. **Balance read.** App startup → `supabase.rpc('get_photo_credits_balance', params: {'p_user_id': userId})` → returns int ≥ 0.

2. **Plus/Pro user balance after deploy.** Existing Plus user → ≥ 100 credits (Rule Y bootstrap from migration 00142). Existing Pro user → ≥ 250.

3. **Free user balance.** Most → 0 (no monthly grant for free). Some may have small drip credits.

4. **Photo gen success → -1 credit.** Trigger a photo via chat. After ~30s, balance decreases by 1; a `photo_spend` row appears in `photo_credits_ledger` with `reference_id = <photo job uuid>`.

5. **Photo gen failure → no deduction.** Force a content-policy decline scenario. Balance unchanged.

6. **Insufficient credits → existing paywall fires.** Spend down to 0 → next photo request returns no photo, `image_quota_remaining: 0` in chat-stream reply, **existing "out of quota" UI fires unchanged** (no new code needed on Flutter side).

7. **Level drip on empty levels.** Cross a level NOT in `[1, 3, 5, 6, 8, 9, 11, 14, 16, 18, 24, 25, 28, 32, 38, 42, 50]` → balance increases by 1/2/3 by band (1-15: 1/level, 16-30: 2/level, 31+: 3/level). A `level_drip` row appears with `reference_id = 'lvl_N'`. Filled-level set source: any catalog row's `level` value — verify via `SELECT DISTINCT level FROM rewards_catalog ORDER BY level`. (Note: this list grew from the older `[3, 6, 9, 11, 16, 18, 24, 25, 28, 32, 38, 42, 50]` because sub-spec C added `mode_gen_z` Lv 8 and `mode_anime` Lv 14, and the original list also missed Lv 1 — three Plus/Pro tier-gated modes — and Lv 5 — `feature_photos_unlock`.)

8. **Milestone gifts.** Cross Lv 25 → balance +15, `reason = 'milestone'`, `reference_id = 'milestone_lv25'`. Cross Lv 50 → +30, `reference_id = 'milestone_lv50'`.

### Read APIs the client may need

- `supabase.rpc('get_photo_credits_balance', params: {'p_user_id': userId})` → int
- `supabase.from('photo_credits_ledger').select().eq('user_id', userId)` → history list (RLS-safe)

No client-side writes anywhere. All grants/spends are server-driven.

---

## § 5 — 🟡 Reward Catalog V1 wiring (sub-spec A)

The full contract is in `docs/reward-catalog-v1-client-handoff.md`. The architecturally-load-bearing parts:

### Cache the catalog at startup

```dart
final catalog = await supabase
  .from('rewards_catalog')
  .select()
  .order('level').order('display_order').order('id');
```

19 rows total after sub-spec C (was 17, +`mode_gen_z`, +`mode_anime`). Public read; refresh on app foreground; cache aggressively — only changes on server deploy.

### Mirror server's `availableNow` formula

```dart
bool availableNow(CatalogRow r, int userLevel, String userTier) {
  return userLevel >= r.level && _tierRank(userTier) >= _tierRank(r.tierRequired);
}
int _tierRank(String t) => switch (t) { 'plus' => 1, 'unlimited' => 2, _ => 0 };
```

### Stream level-up events per chat turn

After every chat-stream response (or on chat-screen open), poll:

```dart
final pending = await supabase
  .from('user_level_up_events')
  .select()
  .eq('user_id', userId)
  .eq('character_id', characterId)
  .filter('notified_at', 'is', null)
  .order('created_at');
```

Render each as an inline level-up card. Then:

```dart
await supabase.rpc('mark_level_up_event_notified', params: {
  'p_user_id': userId,
  'p_event_id': event.id,
});
```

### 6-step verification checklist

1. **Catalog read.** App startup → 19 rows in <50ms.
2. **`availableNow` correctness.** Free user at Lv 17 sees Vampire as `false`; same user at Lv 18 → `true`. Plus user at Lv 1 sees Rockstar `true`.
3. **Pending events on chat open.** Trigger a level cross; pending query returns the event; after `mark_level_up_event_notified`, subsequent queries return empty.
4. **Per-character flavor lookup.** For Lena, `flavor[mode_vampire].character_voice_intro` is Lena-specific (3am coding, Berlin) — NOT the generic default.
5. **Idempotency.** Network-retry the same chat-stream call → no duplicate celebration card (server's unique constraint catches it).
6. **Tier-upgrade rendering.** Manually insert a `user_level_up_events` row with `level = -1, reward_ids = ['mode_rockstar', 'mode_royalty']` for a test user → renders one celebration card per character.

---

## § 6 — 🟢 Bonus: Mode picker lock icons + tier badges (sub-spec C)

This is the user-facing payoff for sub-spec C's catalog work. Current picker (per the screenshot reviewed during brainstorm) shows all chips without unlock metadata. The catalog now supplies the data to render them.

### What to render

For each roleplay chip in the picker:

1. Look up the catalog row whose `payload['mode_id'] == style.slug`.

   ⚠️ **Slug naming caveat from sub-spec C:** mostly the catalog `payload['mode_id']` matches `communication_styles.slug` directly (`vampire`, `nerd`, `noir`, `samurai`, `astrology`, `gen_z`, `anime`, `rockstar` — all clean). Two exceptions:

   - **`mode_id: "poetic"` does NOT match any slug.** The actual DB slug for the "Poetic" picker chip is `poet` (display name `Poetic`). Sub-spec C left this naming mismatch intentionally because the catalog mode_id is decorative — the client's mode-picker writes by `style.id` (uuid), not by slug. To find the row that backs `mode_poetic`, look it up by display name (`name = 'Poetic'`).
   - **`mode_id: "royalty"` DOES match a real slug** (`royalty`, added in migration 00124, display name `Royalty`). There is also a separate, soft-deactivated row with slug `royal` (display name `Royal Court`, sort_order 16) which is the legacy predecessor — currently `is_active = false` per migration 00145. The client should ignore the `royal` row entirely; the active "Royalty" chip is backed by `royalty`.

   Net effect: don't try to JOIN catalog payload to `communication_styles.slug` for `mode_poetic` (the join misses); for everything else, including `mode_royalty`, the slug match works.

2. If `userLevel < row.level` → render with **🔒 lock overlay** + hint `Lv {row.level}`.

3. If `tierRank(userTier) < tierRank(row.tierRequired)` → render with **tier badge** (`Plus` / `Unlimited`).

4. If no catalog row exists for that slug → free-for-all chip, no badge. (Covers `natural`, the four tones, and `intimate`/legacy slugs that never made it into catalog.)

5. **Tap on locked chip** → toast "Unlocks at Lv {N}" / "Plus only" — do not apply the style.

### New catalog rows worth surfacing

| Catalog id | Lv | Tier | Picker chip |
|---|---|---|---|
| `mode_gen_z` | 8 | free | "Gen Z" — was previously ungated |
| `mode_anime` | 14 | free | "Anime" — was previously ungated |

### Existing rows (already in catalog before sub-spec C)

| Catalog id | Lv | Tier | Slug in DB | Display name |
|---|---|---|---|---|
| `mode_poetic` | 6 | free | `poet` ⚠️ (mode_id mismatch) | Poetic |
| `mode_nerd` | 11 | free | `nerd` | Nerd |
| `mode_vampire` | 18 | free | `vampire` | Vampire |
| `mode_noir` | 28 | free | `noir` | Noir |
| `mode_samurai` | 38 | free | `samurai` | Samurai |
| `mode_rockstar` | 1 | plus | `rockstar` | Rockstar |
| `mode_royalty` | 1 | plus | `royalty` | Royalty |
| `mode_astrology` | 1 | unlimited | `astrology` | Astrology |

### Tones — leave ungated

The 4 tone chips (`natural`, `sarcastic`, `flirty`, `chill`) are explicitly NOT in the catalog. They're delivery registers, always available, never reward. Don't render badges on them.

### Server enforcement note (don't add it)

Sub-spec C's explicit non-goal: server does NOT refuse a user-submitted style that's outside their level/tier. The client is authoritative for picker UI. If the client hides locked chips, server applies whatever the client wrote. So **picker lock icons are the gate** — there's no server fallback to catch a bypassed pick.

---

## § 7 — End-to-end smoke (after all integration lands)

Once §§ 1–6 ship in the client, run this sequence on a real device against prod:

1. **Cold-start the app** as a Plus user with relationships at Lv 1, 17, 30.
2. **Memory tab on the Lv 30 character** → loads cleanly, shows Pinned/Active/Archive sections (Memory V1 still works).
3. **Open mode picker** → see Vampire as locked on the Lv 17 character (Lv 18 needed) with a 🔒 + "Lv 18" hint. See it unlocked on the Lv 30 character.
4. **Chat with the Lv 17 character until you cross to Lv 18** → inline level-up card appears for Vampire unlock with Lena-specific flavor text. Tap "Got it" → card disappears, `notified_at` set in DB.
5. **Tap on the now-unlocked Vampire chip** → applies. Send a message → response is in Vampire register.
6. **Request a photo** → gen succeeds, balance decrements by 1 in Photo Credits HUD.
7. **Force a content-policy decline** (e.g. send a borderline NSFW prompt) → photo fails, balance unchanged.
8. **Cross Lv 25** on a different character → +15 credits granted, milestone celebration card renders.
9. **Open settings → search for "diary"** → no diary feature visible. Try sending `POST /functions/v1/generate-diary-entry` directly via a debug tool → 410 response.

If all 9 pass, the three sub-specs are integrated end-to-end.

---

## § 8 — Server reference paths (cheat sheet)

| Concept | File |
|---|---|
| Sub-spec A spec | `docs/superpowers/specs/2026-05-02-reward-catalog-design.md` |
| Sub-spec A plan | `docs/superpowers/plans/2026-05-02-reward-catalog.md` |
| Sub-spec A full handoff | `docs/reward-catalog-v1-client-handoff.md` |
| Sub-spec B spec | `docs/superpowers/specs/2026-05-02-photo-credits-design.md` |
| Sub-spec B plan | `docs/superpowers/plans/2026-05-02-photo-credits.md` |
| Sub-spec B full handoff | `docs/photo-credits-v1-client-handoff.md` |
| Sub-spec C spec | `docs/superpowers/specs/2026-05-02-mode-tier-gating-design.md` |
| Sub-spec C plan | `docs/superpowers/plans/2026-05-02-mode-tier-gating.md` |
| Memory V1 handoff | `docs/memory-system-v1-client-handoff.md` |
| Product bible | `docs/persona-overview-v2.md` |

---

## § 9 — Out of scope (deferred)

These are NOT part of this client integration pass:

- **Sub-spec D — level-up custom message rendering (4 patterns).** When it lands, it adds inline cards per category (photo / voice / style / memory) instead of one generic card. For now, render a single generic "Lv N — {flavor.title}" card.
- **Sub-spec E — Pulse "Что впереди" feed.** A chronological reward feed (`just_unlocked → next → locked`). Not built yet on server.
- **IAP webhook integration.** When IAP lands, tier-upgrade celebration events fire (`level = -1` / `-2` / `-3`). Helper signature is ready on server; no live caller in V1.
- **Renaming `mode_poetic` → `mode_poet` / `mode_royalty` → `mode_royal` in the catalog payload to align with DB slugs.** Cosmetic. Defer until there's a reason. (Per user during brainstorm: "поэт работает нормально на клиенте, значит отсылаем правильно.")
- **Soft-deactivated style cleanup.** ~13 styles in `communication_styles` have `is_active = false` after sub-spec C. They're hidden from the picker via `WHERE is_active = true` filter. If client reads styles WITHOUT this filter, those rows leak into the UI — **add the filter if missing**. Otherwise no client work needed.

---

## § 10 — Contact

Server-side questions → this repo's `CLAUDE.md` + the spec/plan docs in `docs/superpowers/`.
Future server changes → `git log --grep "Sub-spec"` for the commit trail.
Production smoke failures → `mcp__supabase__get_logs` (service: `edge-function`) for the last 24h of edge function calls.
