# Photo Credits V1 — Flutter Client Handoff

**Status:** server-side shipped to production on 2026-05-02.
**Deploy:** migrations 00141 (schema), 00142 (data), 00143 (drop legacy) applied; 7 ledger rows seeded for existing Plus/unlimited users (~1500 credits granted); chat-stream + generate-photo redeployed on the credit-aware path.
**Spec:** `docs/superpowers/specs/2026-05-02-photo-credits-design.md`. **Plan:** `docs/superpowers/plans/2026-05-02-photo-credits.md`. **Product bible:** `docs/persona-overview-v2.md` § 7 (Photo credits) and § 14 lock #6.
**Depends on:** Reward Catalog V1 (sub-spec A) — `rewards_catalog`, `user_level_up_events`, xp_engine integration. Already shipped.

This document is the contract between the server and the Flutter client for sub-spec B (photo credits ledger). The credit ledger replaces `monthly_image_usage` + `image_boosters` (both dropped). All photo gen now goes through one balance.

---

## TL;DR — what the client must do

1. **Read balance** from `get_photo_credits_balance` RPC (or directly `SUM(delta)` from `photo_credits_ledger` via PostgREST).
2. **Render paywall when balance ≤ 0** (server gate refuses photo gen, client shows upsell).
3. **Render history** (optional) from `photo_credits_ledger` rows — RLS limits to own rows.
4. **No client-side writes.** All ledger inserts happen server-side via `grant_photo_credits` (chat-stream / generate-photo for spends; xp_engine for grants on level-ups; pg_cron for monthly grants).

The chat reply already carries `image_quota_remaining` and `image_quota_limit` (computed by `quota_service.resolveImageQuota`). Those existing fields now reflect the credit balance and the tier monthly grant. **Existing Flutter code that reads them keeps working without changes** — the meaning shifted from "monthly cap remaining" to "credits remaining," but the field names and types are identical.

---

## Architecture (one paragraph)

> A signed-delta ledger (`photo_credits_ledger`) is the single source of truth for photo economy. Balance = `SUM(delta) WHERE user_id = ?`. Grants come from four sources: monthly tier auto-grant (Rule Y refill on the 1st of each month — Plus = 100, Pro/`unlimited` = 250, Free = 0), level-up drip (1/2/3 by level band on "empty" levels), milestone gifts (+15 at Lv 25, +30 at Lv 50), and IAP packs (helper signature ready; no live caller yet). Spends are charge-on-success — the `generate-photo` path pre-flights on balance ≥ 1, generates, and only writes a `-1 photo_spend` ledger row if generation succeeds. Failures don't deduct.

---

## Data model

### `photo_credits_ledger` row shape

```dart
class PhotoCreditsLedgerEntry {
  final String id;             // uuid
  final String userId;         // uuid
  final int delta;             // signed: positive = grant, negative = spend
  final String reason;         // see enum below
  final String? referenceId;   // see conventions below
  final DateTime createdAt;
}
```

`reason` enum values:

| Value | Meaning | Sign |
|---|---|---|
| `monthly_grant` | Tier auto-grant on 1st of month (Rule Y refill) | + |
| `level_drip` | Per-empty-level credit (1/2/3 by band) | + |
| `milestone` | Lv 25 / Lv 50 milestone gifts | + |
| `iap_pack` | In-app purchase pack | + |
| `photo_spend` | Cost of a successfully-generated photo | − |
| `admin` | Manual grant or adjustment (support tooling) | + or − |

`reference_id` conventions:

| `reason` | Format | Example |
|---|---|---|
| `monthly_grant` | `'YYYY-MM'` | `'2026-05'` |
| `level_drip` | `'lvl_N'` | `'lvl_17'` |
| `milestone` | catalog row id | `'milestone_lv25'` |
| `iap_pack` | IAP purchase id | `'pi_abc123'` (Stripe) / App Store transactionId |
| `photo_spend` | photo job id (UUID, the message id of the photo) | the generation's `messageId` |
| `admin` | free-form | support ticket id |

### Tier monthly grants

| Tier | Monthly auto-grant | Pin slots (Memory V1) |
|---|---|---|
| `free` | **0** (no recurring grant; relies on drip) | 3 |
| `plus` | **+100/mo** | 10 |
| `unlimited` | **+250/mo** | 30 |

Mirrors `IMAGE_LIMITS` in `_shared/config.ts`. Cron fires at `0 0 1 * *` UTC.

### Rule Y refill semantics

On the 1st of each month, for Plus/`unlimited` users:

```
new_balance = max(current_balance, tier_monthly_grant)
```

So:
- A user with 50 credits at month-end → bumps to tier_limit (100 for Plus, 250 for Pro).
- A user with 100 credits → stays at 100 (already at limit).
- A user with 230 credits (e.g. unspent IAP pack credits) → stays at 230 (above limit; no grant inserted, earned credits carry).

The grant is implemented as a **single ledger insert** of `delta = tier_limit - current_balance` (positive only). If `current_balance >= tier_limit`, no insert. The `idx_photo_credits_ledger_grants_unique` partial unique index makes the cron idempotent within a month.

---

## Read API

### 1. Get current balance

```dart
final balance = await supabase.rpc('get_photo_credits_balance', params: {
  'p_user_id': userId,
}) as int;
```

`SECURITY DEFINER`; caller passes `p_user_id` explicitly because edge functions invoke via service-role client. From the Flutter side (authenticated client), pass the current user's id.

For the chat tab: the existing `chat-stream` reply payload's `image_quota_remaining` field IS this balance. No second round-trip needed during chat flow.

### 2. List history (optional, for receipts UI)

```dart
final history = await supabase
  .from('photo_credits_ledger')
  .select()
  .eq('user_id', userId)
  .order('created_at', ascending: false)
  .limit(50);
```

RLS allows the user to see only their own rows. No ownership check needed client-side — Postgres enforces it.

### 3. Tier limit (for "8/100 used" display)

```dart
final limitForTier = {
  'free': 0,
  'plus': 100,
  'unlimited': 250,
}[user.subscriptionTier] ?? 0;
```

The chat-stream reply also carries `image_quota_limit` (same value, server-computed). Either source works.

---

## What the client does NOT do

- **No client-side writes to `photo_credits_ledger`.** All grants and spends are server-driven. Even IAP packs, when wired, will route through a server webhook → `grant_photo_credits` RPC.
- **No client-side balance arithmetic for grant decisions.** Don't try to predict drip on level-up — read the new balance from the chat-stream reply or the RPC after the level cross.
- **No retry-on-spend logic.** The server is charge-on-success: failures don't deduct. If a photo gen fails, the user can retry — they still have their credits.

---

## Spend semantics — what the client sees

When the user requests a photo (chat-stream tag detection or "More" button):

1. **Server pre-flight gate**: `imageQuotaRemaining > 0` (= ledger balance > 0). If false, the chat reply doesn't include a photo and the client should render the paywall.
2. **Server kicks off async gen** (placeholder `[photo]` message inserted, real photo arrives via Realtime later).
3. **Server writes `-1 photo_spend` only on success** inside `runPhotoGenJob`. The next chat-stream response or the realtime balance update reflects the new balance.

If the photo gen FAILS (Atlas/Gemini timeout, content policy, network blip): the placeholder message is marked failed and **no credit is deducted**. The user keeps their balance and can retry.

### Concurrent gens (rare)

If a user fires two photo gens in parallel from two devices and both pass the gate, both generate, both succeed → balance briefly goes negative by 1 (the server doesn't atomically reserve credits upfront). This is documented in spec § 7 and accepted; the next monthly grant or earned credit smooths it. The client doesn't need to handle this — the balance just decrements past 0.

---

## Insufficient-credits response

When balance < 1 and the user requests a photo, the chat-stream response contains:

```json
{
  "image_quota_remaining": 0,
  "image_quota_limit": 100,
  // ... rest of normal reply ...
}
```

The same shape as today's "you're at the monthly cap" response — the field name and zero-balance indicator are identical to the pre-credit-system shape. The Flutter client's existing paywall/upsell logic should fire on `image_quota_remaining == 0` exactly as it did before.

The `image_quota_limit` field still indicates what the user's tier "should" provide (100/250/0). The client can render "0/100 used" or "Upgrade for 100/mo" etc.

---

## Behavior changes the client should be aware of

### 1. Booster packs are gone

The `image_boosters` table is dropped. Any UI that referenced "booster pack" / "time-based pass" / "count-based pack" is now stale. IAP purchases will migrate to the credit grant model (deferred — no live caller yet). For now, treat all credits as fungible — no separate "monthly" vs "pack" buckets in the UI.

### 2. Free tier: no monthly grant

Free users don't get a recurring monthly grant. They earn drip credits via gameplay (1 per "empty" level in the 1-15 band). Per the product team: free users hit the message paywall (100 messages) before they could spend many credits, so the photo economy for free is essentially "trial mode."

The client should NOT render "X / 10 photos this month" for free users — the new shape is "X credits earned." Display as a simple integer balance.

### 3. Earned credits carry across months

If a user earns +30 from the Lv 50 milestone and only spends 10 by month-end, the +20 earned credits **carry over** — Rule Y only affects the recurring monthly grant, not earned credits. The balance might be higher than `tier_limit` between grants; that's normal.

### 4. Insufficient-credits fires earlier

A free user used to get 10 photos/mo before being blocked. Post-credits, they get however many drip credits they've earned (~5 in early levels). The paywall fires sooner. Per the message-paywall product call, this is intentional — most free users will hit the message wall before noticing.

---

## Smoke checklist for Flutter QA

When wiring against the deployed prod:

1. **Balance read.** App startup → call `get_photo_credits_balance` → returns an int ≥ 0.
2. **Plus/Pro user balance after deploy.** A Plus user that existed before the migration sees ≥ 100 credits (Rule Y bootstrap from migration 00142). A Pro user sees ≥ 250.
3. **Free user balance after deploy.** Most free users see 0 (they had nothing in `image_boosters`). Some may have small drip credits from prior level-ups.
4. **Photo gen success → -1.** Trigger a photo gen via chat. After ~30s, balance decreases by 1 and a `photo_spend` row appears in `photo_credits_ledger`.
5. **Photo gen failure → no deduction.** Force a failure (e.g., a content-policy-decline scenario). Balance unchanged.
6. **Insufficient credits → paywall.** Spend down to 0 (or use a fixture user with 0 balance). Photo request returns no photo and the existing "out of quota" UI fires. The client should NOT need new code — the response shape matches today's.
7. **Level drip.** Trigger a level cross on an "empty" level (one not at 1/3/5/6/8/9/11/14/16/18/24/25/28/32/38/42/50 — i.e., any level NOT in the catalog). Balance increases by 1/2/3 depending on band. A `level_drip` row appears with `reference_id = 'lvl_N'`. Verify the live filled-level set with `SELECT DISTINCT level FROM rewards_catalog ORDER BY level` — sub-spec C added Lv 8 (`mode_gen_z`) and Lv 14 (`mode_anime`); the original list also missed Lv 1 (the three premium-tier-gated modes) and Lv 5 (`feature_photos_unlock`).
8. **Milestone.** Cross Lv 25 → balance increases by 15 with `reason = 'milestone'`. Cross Lv 50 → +30.

---

## Server reference paths

For client engineers who want to dig in:

| Concept | Server file |
|---|---|
| Schema | `supabase/migrations/00141_photo_credits_ledger_schema.sql` |
| Data migration | `supabase/migrations/00142_photo_credits_data_migration.sql` |
| Legacy drop | `supabase/migrations/00143_drop_legacy_photo_systems.sql` |
| Drip rule | `supabase/functions/_shared/credits_drip.ts` (`dripAmountForLevel`) |
| xp_engine grants | `supabase/functions/_shared/xp_engine.ts` (drip + milestone loop) |
| Pre-flight gate | `supabase/functions/_shared/photo_pipeline.ts` (`imageQuotaRemaining > 0` check) |
| Spend write | `supabase/functions/_shared/photo_gen_job.ts` (`grant_photo_credits(-1)` before success return) |
| Balance read | `supabase/functions/_shared/quota_service.ts` (`resolveImageQuota` → `get_photo_credits_balance`) |
| Tier-limit constants | `supabase/functions/_shared/config.ts` (`IMAGE_LIMITS`) |
| Spec | `docs/superpowers/specs/2026-05-02-photo-credits-design.md` |
| Plan | `docs/superpowers/plans/2026-05-02-photo-credits.md` |
| Product bible | `docs/persona-overview-v2.md` § 7, § 14 lock #6 |

---

## Out of scope for this handoff

These will get their own handoffs when sub-specs C / D / E / IAP land:

- **Mode level/tier gating** (sub-spec C): preventing premium modes from being applied below their level/tier.
- **Level-up custom messages** (sub-spec D): the 4 inline message patterns in chat (photo/voice/style/memory).
- **Pulse "Что впереди" feed** (sub-spec E): chronological reward feed.
- **IAP webhook integration**: when IAP lands, calls `grant_photo_credits(userId, +N, 'iap_pack', purchaseId)` server-side. Flutter side: the receipt verification flow doesn't change for credit accounting — the server will reflect the new balance in the next `get_photo_credits_balance` read.
- **Per-user advisory lock for concurrent spend** (only if abuse appears).
- **Tier-aware drip multipliers** (only if economics need them).
- **Signup grant for free tier** (only if free funnel needs a photo demo).

---

## Contact

Server-side questions → this repo's CLAUDE.md + the spec/plan docs.
Future server changes → check `git log` for commits tagged `Photo credits:`.
