# Reward Catalog V1 — Flutter Client Handoff

**Status:** server-side shipped to production on 2026-05-02.
**Deploy:** migration 00138 applied; 17 catalog rows + 544 flavor rows seeded; chat-stream redeployed.
**Spec:** `docs/superpowers/specs/2026-05-02-reward-catalog-design.md`. **Plan:** `docs/superpowers/plans/2026-05-02-reward-catalog.md`. **Product bible:** `docs/persona-overview-v2.md` § 5–7, § 13, § 16–17, § 19, § 22.

This document is the contract between the server and the Flutter client for sub-spec A (catalog data + auto-unlock engine). Sub-specs B–E are explicitly **out of scope** here — those will get their own handoff docs once each is implemented.

---

## TL;DR — what the client must do

1. **Cache the catalog** at app startup (`SELECT * FROM rewards_catalog`). Public read; no JWT needed. Refresh on app foreground.
2. **Compute "available now"** client-side from `catalog + relationship_levels.level + profiles.subscription_tier`. The server uses the same formula via `_shared/rewards_catalog.ts` — answers will match.
3. **On chat reply**, query `user_level_up_events` for unread rows and render them as inline level-up cards. After rendering, call the `mark_level_up_event_notified` RPC.
4. **Look up per-character flavor** for any reward you display via `character_rewards_flavor` (`character_id, flavor_key`).

That's it for sub-spec A. The actual Pulse "Что впереди" feed UI, the level-up custom message rendering shapes (4 patterns from § 13), the photo credits balance UI, and the mode picker lock states are sub-specs D, E, B, C respectively. They consume A's data; A doesn't ship UI.

---

## Architecture (one paragraph)

> A 17-row global catalog declares what unlocks at each level for each tier. The server's `xp_engine` watches level crosses on every chat turn and inserts a `user_level_up_events` row when a user crosses a level that has catalog content (or when the user upgrades tier — encoded with a negative `level` value: `-1` for free→plus, `-2` for plus→unlimited, `-3` for free→unlimited). The client reads the catalog (cacheable), reads pending events (per chat turn), and marks them rendered. **There is no per-user "what's unlocked" table** — unlocks are computed stateless from `catalog + level + tier`. Only **notifications** are persisted, so the catalog can be edited without retroactively unlocking/relocking things for existing users.

---

## Data model

### `rewards_catalog` (universal, anonymous-read)

```dart
class CatalogRow {
  final String id;              // e.g. 'mode_vampire'
  final int level;              // 1..50; for premium-tier modes that have no level gate, level=1
  final String tierRequired;    // 'free' | 'plus' | 'unlimited'
  final String category;        // 'photo' | 'voice' | 'style'
  final String type;            // 'mode_unlock' | 'photo_pack' | 'milestone_credits' | 'feature_unlock'
  final Map<String, dynamic> payload;  // type-specific (see below)
  final String flavorKey;       // usually = id; occasionally shared between catalog rows
  final int displayOrder;       // tiebreak when multiple rewards at same level
}
```

Per-type payload contracts:

| `type` | `payload` |
|---|---|
| `mode_unlock` | `{"mode_id": "<communication_styles.slug>"}` |
| `photo_pack` | `{"pack_id": "<string>"}` (sub-spec B owns pack metadata) |
| `milestone_credits` | `{"amount": <integer>}` |
| `feature_unlock` | `{"feature": "<string>"}` (e.g. `"photos"`) |

V1 catalog (17 rows):

| ID | Level | Tier | Type | Notes |
|---|---|---|---|---|
| `feature_photos_unlock` | 5 | free | feature_unlock | photos start arriving |
| `mode_poetic` | 6 | free | mode_unlock | first unlocked mode |
| `pack_window_view` | 3 | free | photo_pack | earliest pack |
| `pack_outdoor` | 9 | free | photo_pack | |
| `mode_nerd` | 11 | free | mode_unlock | |
| `pack_cafe` | 16 | free | photo_pack | |
| `mode_vampire` | 18 | free | mode_unlock | signature wow mode |
| `pack_night_out` | 24 | free | photo_pack | |
| `milestone_lv25` | 25 | free | milestone_credits | +15 credits |
| `mode_noir` | 28 | free | mode_unlock | |
| `pack_cozy_home` | 32 | free | photo_pack | |
| `mode_samurai` | 38 | free | mode_unlock | late-game |
| `pack_travel` | 42 | free | photo_pack | |
| `milestone_lv50` | 50 | free | milestone_credits | +30 credits |
| `mode_rockstar` | 1 | **plus** | mode_unlock | tier-gated, no level requirement |
| `mode_royalty` | 1 | **plus** | mode_unlock | tier-gated |
| `mode_astrology` | 1 | **unlimited** | mode_unlock | tier-gated |

### `character_rewards_flavor` (per-character × flavor_key, anonymous-read)

```dart
class CharacterRewardFlavor {
  final String characterId;
  final String flavorKey;
  final Map<String, dynamic> flavor;  // shape varies by reward type
}
```

Per-type flavor shape (matches the validator at `scripts/validate_rewards_flavor.ts`):

| Reward type | Required flavor fields |
|---|---|
| `mode_unlock` | `title`, `character_voice_intro`, `sample_line` |
| `photo_pack` | `title`, `character_desc`, `scene_hint` |
| `milestone_credits` | `title`, `character_voice_intro` |
| `feature_unlock` | `title`, `character_voice_intro` |

Coverage: every (character, flavor_key) pair has a row. 32 characters × 17 flavor_keys = 544 rows. Per-character files override per-key; missing keys fall back to the default flavor (already merged on the server before INSERT).

### `user_level_up_events` (per-user log; auth-aware)

```dart
class LevelUpEvent {
  final String id;
  final String userId;
  final String characterId;
  final int level;          // >= 1 = chat-driven cross; < 0 = tier upgrade
  final List<String> rewardIds;  // catalog ids fired at this transition
  final DateTime? notifiedAt;    // null until client renders
  final DateTime createdAt;
}
```

`level` encoding:
- `>= 1` — chat turn crossed this level. `rewardIds` lists the catalog rows whose `level` is in `(prevLevel, newLevel]` AND that pass the user's tier gate.
- `-1` — free → plus tier upgrade celebration.
- `-2` — plus → unlimited.
- `-3` — free → unlimited (one-step IAP).

The unique constraint on `(user_id, character_id, level)` makes the `record_level_up_event` RPC idempotent: a chat-turn retry that re-detects the same level cross doesn't double-fire the celebration.

Tier-upgrade events: tier is global, but level-up cards render per-character. So **one row per (user, character)** fires for each tier transition the user makes — across all characters the user has a relationship with. The IAP webhook handler is the only future caller of `recordTierUpgradeEvents` — it has no live caller in V1 yet.

---

## Read APIs

### 1. Full catalog (cacheable)

```dart
final catalog = await supabase
  .from('rewards_catalog')
  .select()
  .order('level')
  .order('display_order')
  .order('id');
```

Cache it client-side. Refresh:
- On app cold-start.
- On app foreground (cheap — 17 rows).
- When a future `catalog_version` mismatch flag arrives in chat-stream replies (deferred until needed; not part of V1).

### 2. Available rewards for the current user (compute client-side)

No round-trip needed once catalog is cached. Mirror the server's `availableNow`:

```dart
bool availableNow(CatalogRow reward, int userLevel, String userTier) {
  return userLevel >= reward.level
      && _tierRank(userTier) >= _tierRank(reward.tierRequired);
}

int _tierRank(String tier) {
  switch (tier) {
    case 'plus': return 1;
    case 'unlimited': return 2;
    default: return 0;
  }
}
```

The server uses the exact same formula in `_shared/rewards_catalog.ts:availableNow`. If you ever see disagreement, treat it as a bug, not a difference of opinion.

### 3. Pending unlock events to render

After every chat-stream response (or on chat-screen open), query:

```dart
final pending = await supabase
  .from('user_level_up_events')
  .select()
  .eq('user_id', userId)
  .eq('character_id', characterId)
  .filter('notified_at', 'is', null)
  .order('created_at');
```

Render each as the inline level-up card type appropriate to its `rewardIds[0]` category (per spec § 13's 4 patterns: photo / voice / style / memory — but those renderers are sub-spec D's territory; for V1 you can render a single generic card and refine later).

### 4. Mark event rendered

After rendering each card:

```dart
await supabase.rpc('mark_level_up_event_notified', params: {
  'p_user_id': userId,
  'p_event_id': event.id,
});
```

The RPC is `SECURITY DEFINER` with an internal ownership check — even if a user passes someone else's event id, the UPDATE silently affects 0 rows.

### 5. Per-character flavor

When you display any reward to the user (in the level-up card, the Pulse feed, the mode picker, etc.), look up the flavor:

```dart
final flavor = await supabase
  .from('character_rewards_flavor')
  .select('flavor')
  .eq('character_id', characterId)
  .eq('flavor_key', reward.flavorKey)
  .maybeSingle();

// flavor is Map<String, dynamic>
final title = flavor?['flavor']?['title'] as String?;
final intro = flavor?['flavor']?['character_voice_intro'] as String?;
```

Cache aggressively — flavor changes only on server deploy. A simple `Map<(characterId, flavorKey), Map>` in memory is fine.

---

## Tier-aware constants (mirror these client-side)

| Tier | Pin slots (for Memory tab — see Memory V1 handoff) | Catalog access |
|---|---|---|
| `free` | 3 | All `tier_required = 'free'` rows |
| `plus` | 10 | + `tier_required = 'plus'` |
| `unlimited` | 30 | + `tier_required = 'unlimited'` |

Pin slots are part of Memory V1 (separate concern). Catalog access scales by tier rank.

---

## Behavior the client should be aware of

### 1. Chat reply may contain a level-up message

The server's `xp_engine` already inserts a chat message (the existing `levelUpData` flow) when a user crosses a level. That `milestone` field is now populated from per-character flavor (`character_voice_intro`) when a catalog row fires at that level. The legacy `character.milestones` lookup is still the fallback for level crosses that don't have a catalog row — keep rendering it as before; the only difference is the text source.

### 2. Tier upgrade fires N celebration events at once

When IAP processes a free→plus upgrade for a user with 3 active relationships, the server (sub-spec, not yet implemented) will fire 3 `user_level_up_events` rows with `level = -1`. The client should render one celebration card per character, on whichever chat the user opens next. Don't assume one tier upgrade = one card.

### 3. Catalog reads are public

Both `rewards_catalog` and `character_rewards_flavor` allow anonymous SELECT. Cache without auth headers. (User-specific data — `user_level_up_events` — does require auth.)

### 4. Idempotency is handled server-side

The `record_level_up_event` RPC has `ON CONFLICT (user_id, character_id, level) DO NOTHING`. A chat-stream retry that re-runs xp_engine for the same turn won't double-celebrate.

---

## Error handling cookbook

```dart
// Pending events query — auth required, cheap
final pending = await supabase
  .from('user_level_up_events')
  .select()
  .eq('user_id', userId)
  .eq('character_id', characterId)
  .filter('notified_at', 'is', null);
// On error: show no celebration cards. Don't block the chat reply.

// Mark notified — fire-and-forget OK
try {
  await supabase.rpc('mark_level_up_event_notified', params: {
    'p_user_id': userId,
    'p_event_id': event.id,
  });
} catch (_) {
  // The card will show again on next query. Acceptable degradation.
}

// Catalog cache miss — fall back to a SELECT
if (cachedCatalog.isEmpty) {
  cachedCatalog = await supabase.from('rewards_catalog').select();
}
```

---

## What V1 does NOT include (deferred to sub-specs B–E or later)

These are explicitly out of scope:

- **Photo credits ledger and balance** (sub-spec B). The catalog has `milestone_credits` rows declaring "+15 at Lv 25, +30 at Lv 50", but the actual user balance, the empty-level credits drip (1/2/3 by band), and the spend-on-photo-gen path are in B.
- **Mode picker lock state, system_prompt_builder enforcement** (sub-spec C). Today the mode picker can let a user select a gated mode; the chat path will silently fall back to Natural. C will refuse the selection.
- **Inline level-up custom message rendering — 4 patterns from § 13** (sub-spec D). For V1 you can render a single generic "Lv N — <flavor.title>" card; D adds the photo / quick-prompt / style / memory variants.
- **Pulse "Что впереди" feed UI** (sub-spec E). The catalog + events tables provide the data; E builds the chronological list (`just_unlocked → next → locked`).
- **IAP webhook integration**. The server has a staged `recordTierUpgradeEvents(supabase, userId, prevTier, newTier)` helper, but no live caller. When IAP lands, the integration is a one-line import + call.
- **`catalog_version` field in chat-stream replies** to invalidate the Flutter cache on hot edits. Trivial to add when a use case appears.
- **Style customizations** (bubble color / ring / font / background) — V1.5+, requires new client UI.
- **Per-character exclusive modes / packs** — V2.

---

## Server reference paths

For client engineers who want to dig in:

| Concept | Server file |
|---|---|
| Schema | `supabase/migrations/00138_reward_catalog_schema.sql` |
| Catalog source | `characters/_shared/rewards_catalog.json` |
| Default flavor | `characters/_shared/rewards_default_flavor.json` |
| Per-character flavor | `characters/<id>/rewards_flavor.json` |
| Pure scoring/selection | `supabase/functions/_shared/rewards_catalog.ts` |
| xp_engine integration | `supabase/functions/_shared/xp_engine.ts` (look for `loadCatalog`, `getCatalogTransitions`, `recordTierUpgradeEvents`) |
| Tier-rank logic | `_shared/rewards_catalog.ts:tierRank` |
| Schema validator | `scripts/validate_rewards_flavor.ts` |
| Generation pipeline | `characters/scripts/generate_text.py` (`generate-rewards-flavor` subcommand) |
| Seed pipeline | `characters/scripts/generate_seed_sql.py` (`emit_rewards_catalog`, `emit_character_rewards_flavor`) |
| Spec | `docs/superpowers/specs/2026-05-02-reward-catalog-design.md` |
| Plan | `docs/superpowers/plans/2026-05-02-reward-catalog.md` |
| Product bible | `docs/persona-overview-v2.md` § 5–7, § 13, § 16–17 |

---

## Smoke checklist for the client team

When wiring this into Flutter, smoke-test these scenarios against the deployed prod:

1. **Catalog read.** App startup → `SELECT * FROM rewards_catalog` → 17 rows in <50ms.
2. **availableNow correctness.** Fixture: a free user at Lv 17 in the Lena chat sees Vampire as `availableNow == false`. Same user at Lv 18 sees `true`. Plus user at Lv 1 sees Rockstar `true`. Free user at Lv 50 sees Rockstar `false`.
3. **Pending events on chat open.** Trigger a level cross by chatting (or insert a fixture event row via test tools). After chat-stream returns, the client's pending query returns the event. After `mark_level_up_event_notified`, subsequent queries return empty.
4. **Per-character flavor lookup.** For Lena, `flavor[mode_vampire].character_voice_intro` should contain something Lena-specific (3am coding, Berlin) — NOT the generic default. For another character, the same key should contain something character-specific to THAT character.
5. **Idempotency.** Re-firing the same chat-stream call (network retry) should NOT produce a duplicate celebration card. The unique constraint catches it.
6. **Tier-upgrade rendering.** Manually insert a `user_level_up_events` row with `level = -1` and `reward_ids = ['mode_rockstar', 'mode_royalty']` for a test user. The client should render one celebration card showing both Plus modes.

---

## Contact

Server-side questions → this repo's CLAUDE.md + the spec/plan docs.
Future server changes → check `git log` after the 9 commits on `feat/reward-catalog-v1`.
