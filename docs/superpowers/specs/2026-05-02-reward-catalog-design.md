# Reward Catalog (Sub-spec A) — Design

**Status:** binding contract for sub-project A. Sub-projects B–E (photo credits, mode gating, level-up messages, Pulse feed) are separate specs that consume this one.
**Source of truth:** `docs/persona-overview-v2.md` § 5–7, § 13, § 16–17, § 19, § 22.
**Date:** 2026-05-02.

## 1. Purpose

Single global source of truth for level-gated rewards in Persona V1: which mode/photo-pack/milestone-credit unlocks at which level for which tier, plus per-character flavor copy. Stateless catalog + small per-user level-up events log. Powers four downstream consumers (sub-specs B–E) without coupling them to each other.

Anchors against three product locks from `persona-overview-v2.md` § 14:
- #1 "Progress opens actions, not archives" — the catalog defines the actions.
- #2 "Every reward has a CTA" — each reward type maps to a chat-actionable surface (apply mode, generate photo, spend credits).
- #16 "Claude writes the voice; deterministic systems own the facts" — catalog rows are the deterministic facts; per-character flavor is the Claude-generated voice.

## 2. Scope locked in brainstorming

| Decision | Choice |
|---|---|
| Per-character flavor strategy | Claude-generated via `generate-rewards-flavor` (matches project pattern) |
| V1 reward inventory | Modes + photo packs + milestone credits (no style customizations in V1) |
| State model | Hybrid: stateless catalog + small per-user `user_level_up_events` log |
| Tier-upgrade celebration | Synthetic event row with `level = -1` for premium-tier upgrades |
| `feature_unlock_levels` (00045) | Migrate `photo@5` into catalog as `feature_unlock` type; drop the old table |
| `character.milestones` JSONB | Keep as fallback through V1, deprecate in V1.5 |

Total catalog size for V1: 17 rows.
- 5 level-gated modes (Poetic@6, Nerd@11, Vampire@18, Noir@28, Samurai@38)
- 3 premium-tier modes (Rockstar/Royalty for `plus`, Astrology for `unlimited`)
- 6 photo packs (window_view@3, outdoor@9, cafe@16, night_out@24, cozy_home@32, travel@42)
- 2 milestone credit gifts (lv25 = +15 credits, lv50 = +30 credits)
- 1 feature unlock (`feature_photos@5` — migrated from `feature_unlock_levels`)

## 3. Data model

### 3.1 `rewards_catalog` table (universal, stateless)

```sql
CREATE TABLE public.rewards_catalog (
  id              text PRIMARY KEY,                 -- e.g. 'mode_vampire'
  level           int  NOT NULL,                    -- 1..50, or 1 for tier-only
  tier_required   text NOT NULL DEFAULT 'free',     -- 'free' | 'plus' | 'unlimited'
  category        text NOT NULL,                    -- 'photo' | 'voice' | 'style'
  type            text NOT NULL,                    -- 'mode_unlock' | 'photo_pack' | 'milestone_credits' | 'feature_unlock'
  payload         jsonb NOT NULL DEFAULT '{}'::jsonb,
  flavor_key      text NOT NULL,                    -- usually = id; kept distinct so two rows can share flavor
  display_order   int  NOT NULL DEFAULT 0           -- tiebreak when same level
);

CREATE INDEX idx_rewards_catalog_level ON rewards_catalog (level);

-- Public reference data — anonymous SELECT allowed (matches feature_unlock_levels precedent).
ALTER TABLE rewards_catalog ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Anyone can read rewards_catalog" ON rewards_catalog FOR SELECT USING (true);
```

CHECK constraints:
- `tier_required IN ('free', 'plus', 'unlimited')`
- `category IN ('photo', 'voice', 'style')`
- `type IN ('mode_unlock', 'photo_pack', 'milestone_credits', 'feature_unlock')`
- `level >= 1 AND level <= 50`

Per-type payload contracts (enforced by validator at seed time, not by SQL):
- `mode_unlock` / premium tier mode: `{ "mode_id": "<communication_styles.slug>" }`
- `photo_pack`: `{ "pack_id": "<string>" }`
- `milestone_credits`: `{ "amount": <integer> }`
- `feature_unlock`: `{ "feature": "<string>" }`

### 3.2 Source of truth: `characters/_shared/rewards_catalog.json`

Checked into the repo. Generated into seed.sql by `generate_seed_sql.py` (project pattern — matches how `characters` and `communication_styles` rows are produced).

Initial content:

```json
[
  {"id": "feature_photos_unlock",  "level": 5,  "tier_required": "free", "category": "photo", "type": "feature_unlock",     "payload": {"feature": "photos"},        "flavor_key": "feature_photos_unlock"},

  {"id": "mode_poetic",            "level": 6,  "tier_required": "free", "category": "voice", "type": "mode_unlock",        "payload": {"mode_id": "poetic"},        "flavor_key": "mode_poetic"},
  {"id": "mode_nerd",              "level": 11, "tier_required": "free", "category": "voice", "type": "mode_unlock",        "payload": {"mode_id": "nerd"},          "flavor_key": "mode_nerd"},
  {"id": "mode_vampire",           "level": 18, "tier_required": "free", "category": "voice", "type": "mode_unlock",        "payload": {"mode_id": "vampire"},       "flavor_key": "mode_vampire"},
  {"id": "mode_noir",              "level": 28, "tier_required": "free", "category": "voice", "type": "mode_unlock",        "payload": {"mode_id": "noir"},          "flavor_key": "mode_noir"},
  {"id": "mode_samurai",           "level": 38, "tier_required": "free", "category": "voice", "type": "mode_unlock",        "payload": {"mode_id": "samurai"},       "flavor_key": "mode_samurai"},

  {"id": "mode_rockstar",          "level": 1,  "tier_required": "plus",      "category": "voice", "type": "mode_unlock",   "payload": {"mode_id": "rockstar"},      "flavor_key": "mode_rockstar"},
  {"id": "mode_royalty",           "level": 1,  "tier_required": "plus",      "category": "voice", "type": "mode_unlock",   "payload": {"mode_id": "royalty"},       "flavor_key": "mode_royalty"},
  {"id": "mode_astrology",         "level": 1,  "tier_required": "unlimited", "category": "voice", "type": "mode_unlock",   "payload": {"mode_id": "astrology"},     "flavor_key": "mode_astrology"},

  {"id": "pack_window_view",       "level": 3,  "tier_required": "free", "category": "photo", "type": "photo_pack",         "payload": {"pack_id": "window_view"},   "flavor_key": "pack_window_view"},
  {"id": "pack_outdoor",           "level": 9,  "tier_required": "free", "category": "photo", "type": "photo_pack",         "payload": {"pack_id": "outdoor"},       "flavor_key": "pack_outdoor"},
  {"id": "pack_cafe",              "level": 16, "tier_required": "free", "category": "photo", "type": "photo_pack",         "payload": {"pack_id": "cafe"},          "flavor_key": "pack_cafe"},
  {"id": "pack_night_out",         "level": 24, "tier_required": "free", "category": "photo", "type": "photo_pack",         "payload": {"pack_id": "night_out"},     "flavor_key": "pack_night_out"},
  {"id": "pack_cozy_home",         "level": 32, "tier_required": "free", "category": "photo", "type": "photo_pack",         "payload": {"pack_id": "cozy_home"},     "flavor_key": "pack_cozy_home"},
  {"id": "pack_travel",            "level": 42, "tier_required": "free", "category": "photo", "type": "photo_pack",         "payload": {"pack_id": "travel"},        "flavor_key": "pack_travel"},

  {"id": "milestone_lv25",         "level": 25, "tier_required": "free", "category": "photo", "type": "milestone_credits",  "payload": {"amount": 15},               "flavor_key": "milestone_lv25"},
  {"id": "milestone_lv50",         "level": 50, "tier_required": "free", "category": "photo", "type": "milestone_credits",  "payload": {"amount": 30},               "flavor_key": "milestone_lv50"}
]
```

### 3.3 Per-character flavor

New file per character: `characters/<id>/rewards_flavor.json`. Keyed by `flavor_key`; per-type field schema:

```json
{
  "mode_vampire": {
    "title": "Vampire Mode",
    "character_voice_intro": "<character-specific 1-2 line announcement>",
    "sample_line": "<character-specific example line in that mode>"
  },
  "pack_window_view": {
    "title": "Window View",
    "character_desc": "<1 line: what she'd send from her own window>",
    "scene_hint": "<1 line: visual hint for photo-gen prompt>"
  },
  "milestone_lv25": {
    "title": "25 levels in",
    "character_voice_intro": "<character-specific celebratory line>"
  },
  "feature_photos_unlock": {
    "title": "Photos unlock",
    "character_voice_intro": "<character-specific 'I can send you photos now' line>"
  }
}
```

Generated by Claude via a new pipeline command:

```bash
python characters/scripts/generate_text.py generate-rewards-flavor --characters all
```

The command consumes each character's `taste_profile.json` and `personality_type` to ground the voice. Output is committed to the repo so generation is deterministic at runtime — no Claude calls in the chat path.

**Default fallback:** A `_shared/rewards_default_flavor.json` provides a generic version of every flavor key. Per-character files override individual keys; missing keys fall back to default. New characters work immediately at default flavor; per-character polish is incremental.

### 3.4 `character_rewards_flavor` DB table

```sql
CREATE TABLE public.character_rewards_flavor (
  character_id  text REFERENCES characters(id) ON DELETE CASCADE,
  flavor_key    text REFERENCES rewards_catalog(flavor_key),
  flavor        jsonb NOT NULL,
  PRIMARY KEY (character_id, flavor_key)
);

ALTER TABLE character_rewards_flavor ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Anyone can read character_rewards_flavor" ON character_rewards_flavor FOR SELECT USING (true);
```

Populated by `generate_seed_sql.py` from each character's `rewards_flavor.json` plus the default fallback. Public-read like the catalog.

### 3.5 `user_level_up_events` table (per-user log)

```sql
CREATE TABLE public.user_level_up_events (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  character_id  text REFERENCES characters(id),
  level         int  NOT NULL,                          -- positive = level cross; -1 = tier upgrade
  reward_ids    text[] NOT NULL,                        -- catalog ids that fired
  notified_at   timestamptz NULL,                       -- client marks when level-up message rendered
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, character_id, level)                 -- one row per level cross per pair
);

CREATE INDEX idx_level_up_events_user_char_unnotified
  ON user_level_up_events (user_id, character_id)
  WHERE notified_at IS NULL;

ALTER TABLE user_level_up_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users read their own events"   ON user_level_up_events FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY "Users update their own events" ON user_level_up_events FOR UPDATE USING (auth.uid() = user_id);
-- INSERT path is via RPC (SECURITY DEFINER); no direct INSERT policy needed.
```

**Tier-upgrade `level` values.** A free → plus → unlimited progression must produce two distinct celebration events (one per tier step), not one. Encoding:

- `level = -1` — free → plus upgrade
- `level = -2` — plus → unlimited upgrade
- `level = -3` — direct free → unlimited upgrade (skipping plus, e.g. one-step IAP); reward_ids cover both the plus and unlimited tier rewards in one row

This keeps the UNIQUE (user, character, level) invariant clean: each distinct tier transition produces its own row. Sub-spec D's level-up message renderer treats negative levels as tier-upgrade variants and reads the row's `reward_ids` to show the right copy.

## 4. Auto-unlock pipeline

### 4.1 Pure helper module `_shared/rewards_catalog.ts`

```ts
export interface CatalogRow {
  id: string;
  level: number;
  tier_required: 'free' | 'plus' | 'unlimited';
  category: 'photo' | 'voice' | 'style';
  type: 'mode_unlock' | 'photo_pack' | 'milestone_credits' | 'feature_unlock';
  payload: Record<string, unknown>;
  flavor_key: string;
  display_order: number;
}

const TIER_RANK = { free: 0, plus: 1, unlimited: 2 } as const;

export function tierRank(tier: string): number {
  return TIER_RANK[tier as keyof typeof TIER_RANK] ?? 0;
}

export function availableNow(
  reward: CatalogRow,
  userLevel: number,
  userTier: string,
): boolean {
  return userLevel >= reward.level
      && tierRank(userTier) >= tierRank(reward.tier_required);
}

export function getRewardsAtLevel(
  catalog: CatalogRow[],
  level: number,
): CatalogRow[] {
  return catalog
    .filter(r => r.level === level)
    .sort((a, b) => a.display_order - b.display_order || a.id.localeCompare(b.id));
}

export function getCatalogTransitions(
  catalog: CatalogRow[],
  prevLevel: number,
  newLevel: number,
  userTier: string,
): CatalogRow[] {
  if (newLevel <= prevLevel) return [];
  return catalog
    .filter(r =>
      r.level > prevLevel &&
      r.level <= newLevel &&
      tierRank(userTier) >= tierRank(r.tier_required)
    )
    .sort((a, b) => a.level - b.level || a.display_order - b.display_order);
}

export function getTierUpgradeRewards(
  catalog: CatalogRow[],
  prevTier: string,
  newTier: string,
  userLevel: number,
): CatalogRow[] {
  const prevRank = tierRank(prevTier);
  const newRank = tierRank(newTier);
  if (newRank <= prevRank) return [];
  return catalog.filter(r =>
    tierRank(r.tier_required) > prevRank &&
    tierRank(r.tier_required) <= newRank &&
    userLevel >= r.level
  );
}

/** Encode a tier transition into the negative level value used in user_level_up_events.
 *  Returns 0 if no upgrade (newRank <= prevRank). */
export function tierTransitionToLevel(prevTier: string, newTier: string): number {
  const prev = tierRank(prevTier);
  const next = tierRank(newTier);
  if (next <= prev) return 0;
  if (prev === 0 && next === 1) return -1;  // free → plus
  if (prev === 1 && next === 2) return -2;  // plus → unlimited
  if (prev === 0 && next === 2) return -3;  // free → unlimited (skip plus)
  return 0;  // unreachable given current 3-tier system
}
```

All functions pure, no IO, no `Date.now()`. Unit-testable in isolation (matches `memory_recall.ts` pattern from the Memory V1 work).

### 4.2 `record_level_up_event` RPC

```sql
CREATE OR REPLACE FUNCTION public.record_level_up_event(
  p_user_id      uuid,
  p_character_id text,
  p_level        int,
  p_reward_ids   text[]
) RETURNS uuid
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  INSERT INTO user_level_up_events (user_id, character_id, level, reward_ids)
  VALUES (p_user_id, p_character_id, p_level, p_reward_ids)
  ON CONFLICT (user_id, character_id, level) DO NOTHING
  RETURNING id;
$$;

REVOKE ALL ON FUNCTION public.record_level_up_event(uuid, text, int, text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_level_up_event(uuid, text, int, text[]) TO authenticated, service_role;
```

ON CONFLICT makes xp_engine retries idempotent. RETURNING NULL on conflict — caller treats both NULL and uuid as success.

### 4.3 `mark_level_up_event_notified` RPC

```sql
CREATE OR REPLACE FUNCTION public.mark_level_up_event_notified(
  p_user_id  uuid,
  p_event_id uuid
) RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE user_level_up_events
  SET notified_at = now()
  WHERE id = p_event_id AND user_id = p_user_id;
$$;

REVOKE ALL ON FUNCTION public.mark_level_up_event_notified(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mark_level_up_event_notified(uuid, uuid) TO authenticated, service_role;
```

Ownership enforced via `WHERE user_id = p_user_id` (same pattern as Memory V1 RPCs from migration 00134/00135).

### 4.4 `xp_engine.ts` integration

Existing branch around line 184:

```ts
let levelUpData: { new_level: number; milestone: string | null } | null = null;
if (newLevel > prevLevel) {
  // existing milestone work...
  levelUpData = { new_level: newLevel, milestone: milestoneDesc };
}
```

After the existing block, insert:

```ts
if (newLevel > prevLevel) {
  const fired = getCatalogTransitions(catalogCache, prevLevel, newLevel, tier);
  if (fired.length > 0) {
    void supabase
      .rpc('record_level_up_event', {
        p_user_id: userId,
        p_character_id: characterId,
        p_level: newLevel,
        p_reward_ids: fired.map(r => r.id),
      })
      .catch(err => console.warn('[rewards] record_level_up_event failed', err));
  }
}
```

Fire-and-forget pattern matches `bump_memory_usage` in Memory V1's `chat_core.ts:531`. Catalog cache is populated at function cold-start (single SELECT against `rewards_catalog`, ~17 rows).

### 4.5 IAP webhook integration (tier upgrade)

Wherever `profiles.subscription_tier` is updated by IAP receipt verification (Apple/Google/Stripe webhook handler — TBD location during planning), append:

```ts
const upgradeRewards = getTierUpgradeRewards(catalogCache, prevTier, newTier, userLevel);
if (upgradeRewards.length > 0) {
  // Encode tier transition into a negative level (see § 3.5):
  //   free → plus       => -1
  //   plus → unlimited  => -2
  //   free → unlimited  => -3
  const tierEventLevel = tierTransitionToLevel(prevTier, newTier);

  // Tier is global; level-up messages render per-character. Write one event
  // per (user, character) the user has a relationship_levels row for.
  const { data: chars } = await supabase
    .from('relationship_levels')
    .select('character_id')
    .eq('user_id', userId);

  for (const { character_id } of (chars ?? [])) {
    void supabase.rpc('record_level_up_event', {
      p_user_id: userId,
      p_character_id: character_id,
      p_level: tierEventLevel,
      p_reward_ids: upgradeRewards.map(r => r.id),
    }).catch(err => console.warn('[rewards] tier-upgrade event failed', err));
  }
}
```

`tierTransitionToLevel(prev, new)` is added to `_shared/rewards_catalog.ts` and unit-tested. A single tier upgrade fires one celebration row per (user, character). Pulse "Что впереди" feed (sub-spec E) and inline level-up renderer (sub-spec D) treat negative levels as tier-upgrade variants.

## 5. Query API for sub-specs B–E

| Surface | Caller | API |
|---|---|---|
| Full catalog (cacheable) | Flutter on startup | `SELECT * FROM rewards_catalog ORDER BY level, display_order, id` (anon SELECT allowed) |
| Available rewards for user | Client | computes from cached catalog + `relationship_levels.level` + `profiles.subscription_tier` via `availableNow()` |
| Pending unlock events | Flutter on chat open + on chat-stream response | `SELECT * FROM user_level_up_events WHERE user_id = $1 AND character_id = $2 AND notified_at IS NULL ORDER BY created_at` |
| Mark event rendered | Flutter | RPC `mark_level_up_event_notified(p_user_id, p_event_id)` |
| Character flavor for a reward | Server level-up generator (D); Flutter Pulse feed (E) | `SELECT flavor FROM character_rewards_flavor WHERE character_id = $1 AND flavor_key = $2` |
| Mode availability | Server `system_prompt_builder` (C) | catalog row matching mode_id; compares vs user level + tier |
| Catalog row for level-up event | Server (D) | catalog rows matching the event's reward_ids |

Flutter cache invalidation: a `catalog_version` timestamp pushed back via `chat-stream` reply payloads triggers a refetch on app foreground or version mismatch.

## 6. Integration with existing systems

### 6.1 `feature_unlock_levels` (00045)

Three of five entries invalid (memory@10, quest@15, secret@50, diary@25 — all per `persona-overview-v2.md` § 15). Only `photo@5` semantically valid.

Migration plan:
1. New migration adds `feature_photos_unlock` row to `rewards_catalog` (already in § 3.2 above).
2. Sub-spec C (mode gating + client work) updates Flutter to read from `rewards_catalog` for feature unlocks.
3. Follow-up migration (in sub-spec C) drops `feature_unlock_levels` table.

This sub-spec adds the catalog row but does NOT drop the old table — preserves backward-compat through V1 rollout window.

### 6.2 `character.milestones` JSONB column

Currently consumed by `chat_core.ts:495` to populate `levelUpData.milestone` (free-text per level). Replaced by catalog flavor.

Bridge during rollout — the resolution order in `xp_engine` for `levelUpData.milestone`:

1. If `getCatalogTransitions(...)` returned at least one catalog row at this level cross: take the highest-priority row (defined as: lowest `display_order`, then lexicographically lowest `id`) and use its per-character `flavor.character_voice_intro` as the milestone string.
2. Otherwise, fall back to the legacy `character.milestones[branch][level].name` lookup as today.

Once Flutter renders inline level-up cards from `user_level_up_events` (sub-spec D), the legacy `milestone` string in chat-stream replies becomes vestigial. V1.5 drops both the column and the fallback branch.

### 6.3 `communication_styles` (modes)

Modes like Vampire / Noir live as `communication_styles` rows with `axis='roleplay'` and a `slug`. Catalog `mode_unlock.payload.mode_id === slug`.

This sub-spec adds NO rows to `communication_styles` (modes already exist). Sub-spec C enforces gating in `system_prompt_builder` and the Flutter mode picker.

### 6.4 Photo packs

No `photo_packs` table exists today. Pack ids in catalog (`window_view`, `outdoor`, etc.) are opaque strings — sub-spec B owns photo-pack content (scene prompts, mode-aware variants per § 9). For sub-spec A, pack ids merely need to exist in the catalog and have flavor entries.

## 7. Out of scope for sub-spec A

Handled by other sub-specs:

- **B (photo credits):** `user_photo_credits` ledger; balance grant on `milestone_credits` event; spend on photo gen; paywall surface; empty-level credits drip rule (1/2/3 by band per § 7).
- **C (mode gating):** `system_prompt_builder` refuses gated styles below requirement; mode picker UI shows lock + tier badge; drops legacy `feature_unlock_levels` table.
- **D (level-up custom messages):** the 4 inline message patterns (§ 13: photo unlock / quick prompt / style upgrade / memory pin); insertion as message rows in conversation; `notified_at` update via the RPC defined here.
- **E (Pulse "Что впереди" feed):** UI list (just_unlocked → next → locked, single chronological per § 3); colored category dot.

Out of scope for V1 entirely:

- Style customizations (bubble color, ring, font, background) — V1.5+.
- Per-character exclusive modes (Brent → Celtic Druid) — V2.
- Per-character exclusive photo packs (B variant flavor per § 17) — V2.
- Keys / perk shop — V1.5+ (product lock #8: "no keys until auto-unlock proves itself").
- Drop `character.milestones` column — V1.5.

## 8. Test plan

### 8.1 Pure unit tests

`supabase/functions/_shared/rewards_catalog.test.ts`:

- `availableNow(reward, level, tier)` — boundary cases:
  - `level === reward.level` returns true.
  - `level === reward.level - 1` returns false.
  - Premium reward with free user returns false; with plus user returns true; with unlimited user returns true.
  - Free reward with any tier returns true (when level satisfies).
- `getRewardsAtLevel(catalog, level)` — exact-match filter.
- `getCatalogTransitions(catalog, prev, new, tier)`:
  - `prev === new` returns `[]`.
  - `new < prev` returns `[]`.
  - Multi-level cross (prev=17, new=19) returns rewards at levels 18 AND 19.
  - Tier filter: cross from Lv 17 → 18 with free user returns Vampire; with plus user adds nothing extra (Vampire is free-tier).
- `getTierUpgradeRewards(catalog, prev, new, level)`:
  - free → plus returns Plus-tier modes (Rockstar, Royalty), no Pro modes.
  - plus → unlimited returns only the new (Astrology), not the previously-unlocked.
  - Filtered by user's level — premium mode at level=1 always satisfies; future tier-locked rewards at higher levels respect the level requirement.
- `tierTransitionToLevel(prev, new)`:
  - free → plus returns -1.
  - plus → unlimited returns -2.
  - free → unlimited returns -3.
  - Same-tier or downgrade returns 0.

Pin specific numeric outputs (matches Memory V1 test posture — see `memory_recall.test.ts:75-92`).

### 8.2 DB / migration tests

- Seed produces 17 catalog rows with correct types and payloads.
- Seed produces character_rewards_flavor rows for every (character × flavor_key) covered, with default fallback for missing per-character entries.
- `record_level_up_event` ON CONFLICT path: insert twice for same (user, character, level), second is no-op (RETURNING NULL).
- `mark_level_up_event_notified` ownership check: user A cannot mark user B's events.
- RLS read policies allow anon SELECT on `rewards_catalog` and `character_rewards_flavor`; authenticated SELECT on `user_level_up_events` only for own rows.

### 8.3 Integration tests (postgres@17 fixture, like Memory V1's pin RPCs)

- xp_engine cross 17 → 18: event row created with `reward_ids = ['mode_vampire']`.
- xp_engine cross 5 → 6: event row with `reward_ids = ['mode_poetic']`.
- xp_engine multi-level cross 17 → 19: single row at level=19 with both reward ids in array.
- xp_engine retry (same call twice): one row, idempotent.
- Tier upgrade free → plus for a user with 3 active relationships: 3 synthetic event rows (one per character) at `level = -1` with `reward_ids = ['mode_rockstar', 'mode_royalty']`.
- Tier upgrade plus → unlimited: synthetic row at `level = -2` with `reward_ids = ['mode_astrology']` only.
- Direct tier upgrade free → unlimited (one-step IAP): synthetic row at `level = -3` with `reward_ids = ['mode_rockstar', 'mode_royalty', 'mode_astrology']`.
- A user who upgrades free → plus, then plus → unlimited: TWO rows (level=-1 and level=-2), distinct ON CONFLICT keys.
- Mode availability: free user at Lv 17 sees Vampire as `availableNow == false`. Same user at Lv 18 sees `true`. Plus user at Lv 1 sees Rockstar `true`. Free user at Lv 50 sees Rockstar `false`.

### 8.4 Content authoring tests

- `generate-rewards-flavor --character lena` produces a valid JSON file matching the per-type schema.
- Schema validator (Deno script in `scripts/validate_rewards_flavor.ts` or python check) runs in pre-commit on `characters/*/rewards_flavor.json` to catch drift.
- Default flavor (`characters/_shared/rewards_default_flavor.json`) covers every catalog `flavor_key` so new characters work without per-character authoring.

### 8.5 Smoke checklist (post-deploy)

1. Insert a test user at Lv 17 with character Lena, send a chat message that crosses Lv 18 → verify `user_level_up_events` row exists with `reward_ids = ['mode_vampire']`.
2. Free test user upgrades to Plus → verify synthetic event row per character with `level = -1` and Plus mode ids.
3. Flutter cache: app startup `SELECT *` on `rewards_catalog` returns 17 rows in <50ms; `availableNow` computed client-side matches server-side enforcement (catch any drift).

## 9. Deploy order

1. Migration `<NN>_rewards_catalog_schema.sql` — `rewards_catalog`, `character_rewards_flavor`, `user_level_up_events` tables + RLS + RPCs.
2. `python characters/scripts/generate_text.py generate-rewards-flavor --characters all` — author flavor for all 16 characters.
3. `python characters/scripts/generate_seed_sql.py` + `./scripts/deploy_remote.sh --seed-only` — seed catalog rows + per-character flavor.
4. `supabase functions deploy chat-stream --no-verify-jwt` (xp_engine integration lives here).
5. Smoke-test chat with a real account: cross a level threshold, verify the event row appears.

## 10. Open items deferred to writing-plans

- Exact location of the IAP webhook handler (need to grep for `subscription_tier` writers during planning).
- Exact pre-commit script for flavor schema validation.
- `catalog_version` propagation through `chat-stream` reply payload — small, but needs a one-line addition to the reply schema in `chat_reply_schema.ts`.
- Migration filename numbering (next available after the Memory V1 sequence — likely `00138`).
