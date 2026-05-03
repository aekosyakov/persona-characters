# Pulse — UGC Fallback Titles + Milestone Inclusion Handoff

**Status:** server-side fix bundle. Two related issues in the `pulse` Edge Function surfaced together on real device. Both are fixed in `_shared/pulse.ts` + a redeploy of the `pulse` function. Client work covered in §4 ("Out of scope but coordinated") is separate.

**Date:** 2026-05-03

**Context:** Reported on real device. Two issues:

1. **UGC characters render raw flavor keys.** The "Что впереди" feed shows `pack_night`, `mode_poetic`, `feature_photos_unlock` instead of human-readable titles. Built-in characters render correctly because they have curated rows in `character_rewards_flavor`; UGC characters have none, so the fallback path returns the raw key.
2. **Photo credit rewards (`milestone_credits`) never reach the client.** `FEED_LIMIT = 10` truncates the catalog at the first 10 rows ordered by level. Milestones are at Lv 25 + 50, so for any user below Lv ~16 they are dropped. The user expects them visible in the feed alongside packs and modes.

---

## 1. Root cause — UGC titles

`supabase/functions/_shared/pulse.ts` — `flavorTitle()`:

```ts
function flavorTitle(flavorKey: string, flavor: Record<string, unknown>): string {
  if (typeof flavor.title === "string" && flavor.title.length > 0) {
    return flavor.title;
  }
  // Fallback for missing flavor rows (UGC chars or fresh seeds).
  return flavorKey;
}
```

For UGC characters there is no row in `character_rewards_flavor` for the `(character_id, flavor_key)` pair, so `flavor` is `{}` and the function falls back to the raw `flavor_key`. The level numbers in the feed are correct — only the titles need fixing.

---

## Fix (1) — title fallback dictionary

Add a static dictionary covering every `flavor_key` shipped in `rewards_catalog` today, and consult it before falling back to the raw key.

```ts
// Catalog-wide default titles. Used when no per-character flavor row exists
// (UGC characters and fresh seeds). English only for V1; per-character
// Russian + voice intros still come from character_rewards_flavor.
const DEFAULT_TITLES: Record<string, string> = {
  // Photo packs — keep in sync with chip_catalog.dart SCENE_PACKS
  'pack_base':       'Base Pack',
  'pack_night':      'Night Pack',
  'pack_weather':    'Weather Pack',
  'pack_style':      'Style Pack',
  'pack_cozy':       'Cozy Pack',
  'pack_date':       'Date Pack',
  'pack_vibe':       'Vibe Pack',
  'pack_real':       'Real Pack',
  'pack_active':     'Active Pack',
  'pack_daily_life': 'Daily Life Pack',
  'pack_party':      'Party Pack',
  'pack_cinematic':  'Cinematic Pack',

  // Modes — keep in sync with chip_catalog.dart MODE_METADATA
  'mode_vampire':    'Vampire Mode',
  'mode_noir':       'Noir Mode',
  'mode_samurai':    'Samurai Mode',
  'mode_nerd':       'Nerd Mode',
  'mode_poetic':     'Poetic Mode',
  'mode_rockstar':   'Rockstar Mode',
  'mode_royalty':    'Royalty Mode',
  'mode_astrology':  'Astrology Mode',
  'mode_anime':      'Anime Mode',
  'mode_gen_z':      'Gen Z Mode',

  // Feature unlocks
  'feature_photos_unlock': 'Photos unlock',

  // Milestone credits — see Fix (2) below for inclusion logic
  'milestone_lv25': '+15 Photo Credits',
  'milestone_lv50': '+30 Photo Credits',
};

function flavorTitle(
  flavorKey: string,
  flavor: Record<string, unknown>,
): string {
  if (typeof flavor.title === "string" && flavor.title.length > 0) {
    return flavor.title;
  }
  return DEFAULT_TITLES[flavorKey] ?? flavorKey;
}
```

Optional: also extend `flavorDescription()` with a parallel `DEFAULT_DESCRIPTIONS` map so UGC cards aren't blank under the title. Lower priority — the title is what looks broken in screenshots; descriptions empty-string degrade cleanly.

---

## 2. Root cause — milestone credits never visible

`fetchFeed()` in `_shared/pulse.ts`:

```ts
const { data: catalogRows } = await supabase
  .from("rewards_catalog")
  .select(...)
  .gte("level", ctx.level)
  .order("level", { ascending: true })
  .order("display_order", { ascending: true });
// ...
const capped = eligible.slice(0, PULSE.FEED_LIMIT);  // PULSE.FEED_LIMIT = 10
```

The catalog has 23 rows. Milestones (`milestone_lv25`, `milestone_lv50`) are deep in the level-ordered list. For a Lv 4 user, the first 10 rows are at levels 5/5/6/10/11/13/16/18/19/22 — milestone_lv25 (row 11) is the first to fall off the cap, milestone_lv50 (row 19) never appears until the user reaches Lv ~41.

Result: the user has zero visibility into upcoming photo-credit grants until they're nearly at the milestone level. That's the opposite of what these rewards are for.

## Fix (2) — always include the next milestone

Two acceptable shapes:

**Option A (simplest — preferred):** raise `FEED_LIMIT` to 20.
- `_shared/config.ts`: `FEED_LIMIT: 10` → `FEED_LIMIT: 20`.
- The full catalog is 23 rows; for a level-1 user we'd return 20. The longest-realistic feed (level-1 free user) lists 20 items, ~600B JSON. No perf concern.
- Client cell rendering already supports milestone rows (`PulseRewardType.milestoneCredits` arm exists in `pulse_reward_feed_cell.dart`, currently a defensive no-op for CTA — the cell still renders title + level row, which is what we want).

**Option B (more surgical):** keep `FEED_LIMIT = 10`, but slice the result so it always includes the next 1–2 `milestone_credits` rows. Requires a two-pass slice in `fetchFeed`. More code, harder to reason about. Avoid unless you have a perf reason to keep the cap tight.

Recommend A. One-line change.

---

## 3. Hero "Next" card title — already covered by Fix (1)

The `pulse_next_card` slot picks the first row of the feed (lowest-level eligible reward). For UGC users this currently shows `pack_night` raw — once `flavorTitle()` returns "Night Pack" via the fallback dictionary, the hero card renders correctly without further changes.

---

## Deploy

```bash
cd persona-characters
supabase functions deploy pulse --no-verify-jwt
```

`_shared/pulse.ts` and `_shared/config.ts` are bundled inline by the deploy; no other functions import `flavorTitle` so no fan-out beyond `pulse`.

---

## Verify

After deploy, a UGC character at any level should return human titles:

```bash
curl -X POST "$SUPABASE_URL/functions/v1/pulse" \
  -H "Authorization: Bearer $USER_JWT" \
  -H "Content-Type: application/json" \
  -d '{"character_id":"<ugc_char_id>"}' \
  | jq '.feed[] | {level, title}'
```

Expected for a Lv 4 UGC character — full feed up to Lv 50:
```json
{ "level":  5, "title": "Night Pack" }
{ "level":  5, "title": "Photos unlock" }
{ "level":  6, "title": "Poetic Mode" }
{ "level": 10, "title": "Weather Pack" }
{ "level": 11, "title": "Nerd Mode" }
{ "level": 13, "title": "Style Pack" }
{ "level": 16, "title": "Cozy Pack" }
{ "level": 18, "title": "Vampire Mode" }
{ "level": 19, "title": "Date Pack" }
{ "level": 22, "title": "Vibe Pack" }
{ "level": 25, "title": "+15 Photo Credits" }      ← formerly truncated by FEED_LIMIT
{ "level": 25, "title": "Real Pack" }
{ "level": 28, "title": "Noir Mode" }
…
{ "level": 50, "title": "+30 Photo Credits" }      ← also formerly truncated
```
Not raw `pack_night` / `feature_photos_unlock` / `mode_poetic` / `milestone_lv25`.

Also re-confirm a built-in character still gets its curated title (the `flavor.title` branch is unchanged):
```bash
curl ... -d '{"character_id":"lena"}' | jq '.feed[] | {level, title}'
# expect "Astrology Mode", "Night Pack", etc. exactly as before
```

---

## Out of scope but coordinated — client-side `relationship_card.dart`

Separate surface, **client-only fix**, lives in this repo's sibling `persona_ai/lib/core/widgets/relationship_card.dart` (lines 322–343):

```dart
static int nextMilestoneLevel(int currentLevel) {
  const milestones = [5, 10, 15, 25, 40, 60, 80, 100];
  …
}

static String nextMilestoneReward(int currentLevel) {
  const rewards = {
    5:   'New photos',
    10:  'Photo unlock',
    15:  'Secret memory',     // ← V2 bible removed Secrets surface
    25:  'Diary access',      // ← V2 bible removed Diary
    40:  'Exclusive photos',
    60:  'Quest unlock',      // ← no Quest system
    80:  'New photos',
    100: 'Exclusive photos',
  };
  …
}
```

This was hardcoded before `rewards_catalog` existed and renders the chip "Lv 5 → New photos" on the character detail page header even when the user is at Lv 0 with rewards available at Lv 1.

Fix shape (does not block this server PR):
- Either read `rewards_catalog` directly via Supabase (one query at character-detail open), or wait for `RewardCatalogRepository` (foundation work in `docs/superpowers/specs/2026-05-03-pulse-and-rewards-kickoff.md`) and consume its cache.
- Display the lowest-level row > `currentLevel`, with title sourced exactly the way Pulse does (`flavor.title` if present, else `DEFAULT_TITLES[flavor_key]`).
- Drop the dead labels (`Secret memory`, `Diary access`, `Quest unlock`).

This belongs in the next client session that wires the catalog cache; mentioned here only so the server engineer doesn't add the same `DEFAULT_TITLES` map twice when the client side lands.

---

## Out of scope (deferred)

- **Russian / per-locale fallback titles.** V1 ships English only; per-character Russian still flows through `character_rewards_flavor.flavor.title_ru` for built-ins. UGC + RU is a separate decision: either a `DEFAULT_TITLES_RU` map keyed on Accept-Language, or universal fallback flavor rows under `character_id = '_universal'`. Document only — do not ship in this PR.
- **Voice intros for UGC** (`character_rewards_flavor.flavor.voice_intro_url`) — same gap, separate question. Probably stays empty for UGC.
- **Catalog drift detection.** If `rewards_catalog` ever adds a new `flavor_key` and `DEFAULT_TITLES` isn't updated, UGC will silently regress to the raw-key fallback. Consider a startup assertion or a unit test that reads `rewards_catalog` and fails when a key is missing from the dictionary.

---

## File map

| File | Change |
|---|---|
| `supabase/functions/_shared/pulse.ts` | Add `DEFAULT_TITLES` const + update `flavorTitle()` |
| `supabase/functions/_shared/config.ts` | `PULSE.FEED_LIMIT: 10` → `20` |
| `supabase/functions/pulse/` | Redeploy (no source changes — picks up `_shared` update) |

No migration. No new env vars. Client work for `relationship_card.dart` is a separate task tracked above (§ "Out of scope but coordinated") — not part of this PR.
