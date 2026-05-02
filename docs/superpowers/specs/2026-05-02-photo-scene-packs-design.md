# Sub-spec D: Photo Scene Packs + Mode Integration + Pulse Cards — Design

**Status:** Approved
**Date:** 2026-05-02
**Owner:** Server (this repo) — primarily; client work tracked separately
**Depends on:** Sub-spec A (Reward Catalog V1), B (Photo Credits V1), C (Mode/Tier Gating Cleanup) — all shipped 2026-05-02
**Source spec:** Photo Scene Packs + Rituals V1 Spec (shared 2026-05-02 by user) — § 1-11 cover photo system; § 12-19 cover rituals which are deferred to sub-spec F

---

## 1. Goal & Philosophy

Server-side implementation of Scene Pack progression (12 packs, 1-50 levels), per-character chip flavor for curated companions, mode photo integration, and Pulse unlock cards data. Replace the existing 6 thematic photo packs (`pack_window_view`, `pack_outdoor`, etc.) with the 12-pack progression-based catalog. Refactor the photo chip catalog with metadata (packId, unlockLevel, visibility, requires, modeAffinity). Add server-side validation gating chips by user level + platform + character canon.

**Out of scope (sub-spec F):**
- Rituals (Daily Look, Weekly Playlist, Friday Watchlist, City Radar) — separate sub-spec with its own tables, scheduler, resolvers
- Server-driven photo menu endpoint (Option B from source spec § 10) — V2 territory
- "Photo Pair" format from Cinematic Pack (Lv 40) — V1.5 territory
- Mode-specific special chips — V2
- UGC character photo flavor generation — V1.5 (UGC chars use universal labels in V1)

**Principles** (from source spec § 3):
- Photo menu stays action-first (no lock walls; one compact "Next unlock" card)
- Packs are unlock metadata for chip groups, not galleries
- No existing users — clean cut, no data preservation
- Mode = global aesthetic patch, not photo category

---

## 2. Current State

### 2.1 Photo chip catalog

`supabase/functions/_shared/photo_menu.ts` (799 lines):
- 5 categories: `selfie` (20 chips), `outfit` (18), `place` (15), `mood` (14), `spicy` (10)
- ~77 chips total
- Each chip: `{ id, emoji, label, user_message, photo_type, scene_hint }`
- Scene hint pools: `SELFIE_SCENES`/`OUTFIT_SCENES`/`PLACE_SCENES`/`MOOD_SCENES` — each chip has 4-6 universal variants, `getSceneHint(chip_id)` picks one randomly
- **No metadata for level gating, visibility, or character canon dependency**
- **No server-side validation** — any chip request goes through to photo gen

### 2.2 Reward catalog photo_pack rows

After sub-spec C: 6 thematic packs in `rewards_catalog`:
- `pack_window_view` (Lv 3), `pack_outdoor` (Lv 9), `pack_cafe` (Lv 16), `pack_night_out` (Lv 24), `pack_cozy_home` (Lv 32), `pack_travel` (Lv 42)

These don't match the 12-pack progression of the source spec.

### 2.3 Tier naming drift

DB / config / catalog uses `unlimited` for the top tier (constraints `tier_required IN ('free','plus','unlimited')`). Source spec and persona-overview-v2.md call it `pro`. Sub-spec D includes a full rename pass.

### 2.4 Mode photo composition

`photo_pipeline.ts` resolves chip → scene_hint → outfit hint → safety. **No mode visual patch is composed today.** Setting Vampire mode does not affect photos.

---

## 3. Decisions

### 3.1 Photo chip catalog refactor — 12 Scene Packs

Replace `_shared/photo_menu.ts` chip catalog with new metadata-rich shape:

```ts
export type PackId =
  | 'base'      | 'night'      | 'weather'  | 'style'
  | 'cozy'      | 'date'       | 'vibe'     | 'real'
  | 'active'    | 'daily_life' | 'party'    | 'cinematic';

export interface PhotoSubcategory {
  id: string;
  emoji: string;
  label: string;
  user_message: string;
  photo_type: "selfie" | "scene";
  scene_hint: string;          // empty in catalog; actual hints in SCENE_HINTS pools

  packId: PackId;
  unlockLevel: number;
  category: "selfie" | "outfit" | "place" | "mood" | "spicy";
  visibility: { mobile: "visible" | "hidden"; web?: "visible" | "hidden" };
  availability: "base" | "level" | "plus" | "pro" | "contextual";
  requires?: { petInCanon?: boolean; cityKnown?: boolean; integration?: string };
  modeAffinity?: string[];     // boost-in-picker hint for client; not used in photo gen
  secondaryPackIds?: PackId[]; // chip belongs to multiple packs (e.g. mood_lonely_hours)
}

export interface ScenePack {
  id: PackId;
  name: string;        // "Night Pack" — display name (universal default)
  nameRu: string;      // "Ночной пак"
  icon: string;        // emoji
  unlockLevel: number;
  description: string;
  descriptionRu: string;
}
```

12 Scene Packs (per source spec § 6):

| Pack | Level | Theme |
|---|---|---|
| `base` | 1 | Universal starter set, no card on unlock |
| `night` | 5 | After-dark, insomnia, night city |
| `weather` | 10 | Atmosphere, light, rain |
| `style` | 13 | Fashion and self-expression |
| `cozy` | 16 | Home, low-energy, soft domestic |
| `date` | 19 | Romance, getting ready (no spicy) |
| `vibe` | 22 | Expressive moods, energy |
| `real` | 25 | Real, vulnerable, no sexualization |
| `active` | 28 | Movement, outdoors |
| `daily_life` | 32 | Their world, everyday spaces |
| `party` | 36 | Events, going out |
| `cinematic` | 40 | Capstone (photo_pair deferred to V1.5) |

Default pack `name` and `nameRu` from source spec § 6 stay as-is for V1 ("Night Pack", "Weather Pack", "Cozy Pack", etc.). User explicitly noted these are placeholders — cosmetic rename is a separate later pass.

### 3.2 Chip-to-pack mapping (full table)

Per source spec § 6.2-6.13. Selected highlights:

- **Lv 1 Base (~16 chips):** selfie_mirror, selfie_woke_up, selfie_cafe, selfie_car, selfie_cozy_home; outfit_today, outfit_casual, outfit_cozy, outfit_home; place_room, place_desk, place_window, place_favorite; mood_cute, mood_bored, mood_soft
- **Lv 5 Night (5):** selfie_night_out, selfie_late_night, place_street_night, mood_cant_sleep, mood_lonely_hours
- **Lv 10 Weather (4):** selfie_rain, selfie_golden_hour, selfie_windy, mood_rainy
- **Lv 13 Style (6):** outfit_streetwear, outfit_all_black, outfit_oversized, outfit_vintage, outfit_minimal, outfit_work
- **Lv 16 Cozy (5):** selfie_in_bed, place_cozy_corner, place_bed, place_living_room, mood_low_energy
- **Lv 19 Date (4):** outfit_date_night, outfit_elegant, selfie_before_going_out, mood_romantic
- **Lv 22 Vibe (5):** mood_main_character, mood_chaotic, mood_silly, mood_confident, mood_attention
- **Lv 25 Real (5):** selfie_no_makeup, selfie_messy_hair, selfie_tired, mood_melancholy, mood_lonely_hours (`secondaryPackIds: ['real']`)
- **Lv 28 Active (5):** selfie_after_gym, outfit_sporty, selfie_walk, place_park, selfie_pet (`requires.petInCanon: true`)
- **Lv 32 Daily Life (7):** place_balcony (`requires.cityKnown: true`), place_cafe_nearby, place_train, place_workspace, place_kitchen, place_living_room (already in Cozy), place_mirror
- **Lv 36 Party (4):** selfie_concert, outfit_party, outfit_suit, outfit_dress
- **Lv 40 Cinematic (5):** outfit_summer, outfit_winter, selfie_haircut, selfie_pet (already in Active), photo_pair format deferred

### 3.3 Slug renames

- `mood_lonely` → `mood_lonely_hours` (lives in Night + Real packs via `secondaryPackIds`)
- `outfit_office` → `outfit_work`
- `place_cafe` → `place_cafe_nearby`

`SLUG_ALIASES` map in `findSubcategoryById()` accepts old slugs for ~30 days post-deploy; logs `slug_alias_hit` to `debug_log` when used. After 30 days, drop the alias.

New chip not in current catalog: `mood_confident` — explicitly added per spec § 6.8 (replaces `mood_hot` framing on mobile). `mood_hot` is removed entirely.

### 3.4 Spicy hidden on mobile

All 10 spicy chips: `visibility.mobile = 'hidden'`. They stay in the catalog (web may want them later) but server rejects mobile/iOS/Android requests for them.

Migrate 3 spicy chips to safe categories:
- `spicy_before_bed` — semantically already covered by `mood_cant_sleep` (Night Pack). Drop the spicy chip.
- `spicy_in_bed` — keep `selfie_in_bed` (Cozy Pack, already exists, safe framing). Drop the spicy chip.
- `spicy_soft` — semantically covered by `mood_soft` (Base). Drop the spicy chip.

Remove from mobile V1: `spicy_teasing`, `spicy_swimwear`, `spicy_beach`, `spicy_spa`, `spicy_eyes_only`, `spicy_shower`, `spicy_towel`. They stay in catalog with `visibility.mobile='hidden'` but if web later wants them, hints already exist.

### 3.5 Server-side validation

New function `canUsePhotoSubcategory()` in `_shared/photo_menu.ts`:

```ts
export type CanUseResult =
  | { ok: true; sub: PhotoSubcategory }
  | { ok: false; reason: "unknown" | "hidden_mobile" | "below_unlock_level"
                       | "missing_pet_canon" | "missing_city" | "missing_integration"
                       | "tier_required" };

export function canUsePhotoSubcategory(input: {
  subcategoryId: string;
  userLevel: number;
  subscriptionTier: "free" | "plus" | "pro";
  platform: "ios" | "android" | "web";
  characterCanon: { pet?: { name: string } | null; [k: string]: unknown };
  cityKnown: boolean;
  connectedIntegrations: string[];
}): CanUseResult { /* ... */ }
```

Wired into `photo_pipeline.ts` after chip resolution, before photo gen. **On rejection: skip photo gen silently, no 403 to client.** Chat reply continues without photo. Reason logged to `debug_log` (tag `photo_validation_rejected`).

Free-text chat path (intent detection without explicit subcategoryId) is **not validated** — character chooses what to show.

### 3.6 Mode photo integration

New file `_shared/mode_metadata.ts` — universal per-mode metadata, hardcoded TS:

```ts
export interface ModeMetadata {
  slug: string;
  display_name: string;
  icon: string;
  visual_patch: { medium: string; negative: string };
  card_bullets: { voice: string; photos: string; ui: string };
}

export const MODE_METADATA: Record<string, ModeMetadata> = { /* 10 modes */ };

export function composeModeVisualPatch(slug: string | null | undefined): string {
  /* compose "MODE: {medium}.\nMODE NEGATIVE: {negative}." */
}
```

10 modes (matches V1 active set after sub-spec C): `vampire, noir, samurai, nerd, poetic, rockstar, royalty, astrology, anime, gen_z`. Tones (`flirty/sarcastic/chill/natural`) — no photo patch (tones don't affect visuals).

`photo_pipeline.ts` reads `user_character_styles.roleplay_id` → resolves slug → `composeModeVisualPatch(slug)` → appends to final image gen prompt:

```
character_visual_identity
+ scene_hint (universal or per-character)
+ outfit_hint (from {{selfie:...}} Claude tag)
+ universal mode visual_patch
+ per-character mode_photo_addon (if exists)
+ safety/identity preservation negative
```

`modeAffinity` on chips is metadata for client picker UX (highlight chips that work well with current mode), not used by server in gen prompt.

### 3.7 Per-character chip flavor (curated chars only)

New table:

```sql
CREATE TABLE public.character_photo_chip_flavor (
  character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  chip_id TEXT NOT NULL,
  label TEXT NOT NULL,
  user_message TEXT,
  scene_hints TEXT[] NOT NULL,  -- 3-5 char-specific variants, REPLACES universal pool
  PRIMARY KEY (character_id, chip_id)
);

ALTER TABLE character_photo_chip_flavor ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Anyone can read character_photo_chip_flavor"
  ON character_photo_chip_flavor FOR SELECT USING (true);
```

**Override list — 21 curated chips per character** (not all ~77; chips where character-specificity matters most):

- Selfie (5): `selfie_late_night`, `selfie_cafe`, `selfie_walk`, `selfie_after_gym`, `selfie_pet` (skip if no pet in canon)
- Outfit (3): `outfit_streetwear`, `outfit_party`, `outfit_vintage`
- Place (8): `place_room`, `place_desk`, `place_kitchen`, `place_window`, `place_favorite`, `place_balcony`, `place_cafe_nearby`, `place_workspace`
- Mood (5): `mood_cant_sleep`, `mood_main_character`, `mood_low_energy`, `mood_melancholy`, `mood_lonely_hours`

Generation: 32 curated × ~21 = ~672 rows. Via `generate_text.py generate-photo-chip-flavor` subcommand using `taste_profile.json` + `profile.json` + `v2_data.json`. Claude given universal SCENE_HINTS as inspiration reference (not to copy).

**Server flow on chip request:**
```ts
const charFlavor = await supabase
  .from("character_photo_chip_flavor")
  .select("label, user_message, scene_hints")
  .eq("character_id", characterId)
  .eq("chip_id", chipId)
  .maybeSingle();

const sceneHint = charFlavor
  ? pick(charFlavor.scene_hints)        // char-specific pool
  : getSceneHint(chipId);               // universal fallback
```

**UGC characters: no override rows.** Always fall back to universal SCENE_HINTS pool. UGC flavor generation is V1.5 territory.

### 3.8 Per-character pack title overrides

Existing `character_rewards_flavor.flavor` JSONB extended for `pack_*` keys with optional `title` override:

```json
{
  "pack_night": {
    "title": "Kreuzberg Hours",       // per-Lena override
    "character_desc": "поздние часы, Berlin lights",
    "scene_hint": "Berlin night atmosphere"
  }
}
```

Default pack title (`Night Pack`, etc.) is fallback when per-char `title` field is missing.

### 3.9 Per-character mode photo addon

Existing `character_rewards_flavor.flavor` for `mode_*` keys gains optional `mode_photo_addon` field:

```json
{
  "mode_vampire": {
    "title": "Vampire Mode",
    "character_voice_intro": "...",
    "sample_line": "...",
    "mode_photo_addon": "Berlin gothic, kreuzberg industrial, late night architecture"
  }
}
```

Composed into photo prompt after universal `visual_patch`. UGC chars: no addon.

### 3.10 Reward catalog migration: 6 packs → 12

Migration `00149_replace_photo_packs.sql`:
- DELETE 6 old `pack_*` rows + their `character_rewards_flavor`
- INSERT 12 new Scene Pack rows with `category=photo, type=photo_pack, payload={"pack_id": <id>}`
- Per-character flavor regenerated for 12 packs × 32 chars = 384 rows via `generate-rewards-flavor` (existing subcommand)

### 3.11 Tier rename `unlimited` → `pro`

Migration `00151_rename_unlimited_to_pro.sql`:
- `UPDATE profiles SET subscription_tier = 'pro' WHERE subscription_tier = 'unlimited'`
- `UPDATE rewards_catalog SET tier_required = 'pro' WHERE tier_required = 'unlimited'`
- Drop & recreate CHECK constraints with `IN ('free', 'plus', 'pro')` on both tables
- `CREATE OR REPLACE FUNCTION run_monthly_photo_credit_grant` with `'pro'` instead of `'unlimited'`

Code: replace_all `unlimited` → `pro` across edge functions. Add `normalizeTier(t)` helper accepting both during transition window:

```ts
export function normalizeTier(t: string): "free" | "plus" | "pro" {
  if (t === "unlimited") return "pro";
  return t as "free" | "plus" | "pro";
}
```

Callsites use `normalizeTier(profile.subscription_tier)`. After 30 days, drop the shim.

### 3.12 Pulse cards data contract

No new columns on `user_level_up_events`. No new RPCs. Client computes everything from local catalog + flavor lookups:

| Card | Render data source |
|---|---|
| Scene Pack unlock | `SCENE_PACKS[pack_id]` (universal) + `character_rewards_flavor['pack_<id>'].title` (per-char override) + `getChipsForPack(pack_id)` (preview chip names from local catalog) |
| Mode unlock | `MODE_METADATA[mode_id]` (universal: name, icon, 3-bullets) + `character_rewards_flavor['mode_<id>'].character_voice_intro` (per-char overlay) |
| Tier upgrade | `getTierUpgradeRewards()` from sub-spec A (already implemented) |

Client has the same hardcoded `_shared/photo_menu.ts` and `_shared/mode_metadata.ts` (synced via release process). No server-side card pre-rendering.

---

## 4. Migrations & Deploy Order

Critical ordering — `unlimited → pro` rename must apply BEFORE deploying functions that read 'pro', otherwise a brief window crashes on CHECK constraints. Strategy: deploy functions WITH `normalizeTier()` shim FIRST so they accept both 'unlimited' and 'pro' values, then apply the rename, then continue.

1. **Local prep:** generate per-character flavor (`generate-photo-chip-flavor` + extend `generate-rewards-flavor`); validate via `scripts/validate_chip_flavor.ts`; regenerate `seed.sql`.
2. **Deploy edge functions** (`chat-stream`, `generate-photo`, others touching `photo_menu.ts` / `mode_metadata.ts`) with `--no-verify-jwt`. New code includes `normalizeTier()` and reads/writes 'pro' but accepts 'unlimited' from DB during transition.
3. **Health check** (`scripts/health_check.ts`).
4. **Apply `00151_rename_unlimited_to_pro.sql`** — flips DB to 'pro'.
5. **Apply `00149_replace_photo_packs.sql`** — replaces catalog rows.
6. **Apply `00150_character_photo_chip_flavor_schema.sql`** — new table.
7. **Apply `00152_photo_chip_flavor_seed.sql`** OR run `./scripts/deploy_remote.sh --seed-only` after `seed.sql` regen — populates 672 chip flavor rows + 384 pack flavor rows + mode_photo_addon updates.
8. **Smoke checks** (see § 5).

Use MCP `apply_migration` for each migration; not `supabase db push` (pre-existing remote drift).

---

## 5. Tests & Smoke

### 5.1 Unit tests (new)

- **`photo_menu.test.ts`** (extend existing): `canUsePhotoSubcategory()` covers 7 reasons (unknown/hidden_mobile/below_unlock_level/missing_pet_canon/missing_city/missing_integration/tier_required); `getChipsForPack(packId)` returns chips with primary `packId === packId` AND chips with `secondaryPackIds.includes(packId)`; slug aliases (`mood_lonely → mood_lonely_hours`) resolve correctly.
- **`mode_metadata.test.ts`** (new): `composeModeVisualPatch('vampire')` returns expected patch; `composeModeVisualPatch('flirty')` returns empty (tones have no patch); `composeModeVisualPatch(null)` returns empty.
- **`photo_pipeline.test.ts`** (extend): rejected validation skips photo gen, doesn't crash, chat reply still streams.

### 5.2 Smoke (post-deploy, manual)

1. **Tier rename:** `SELECT subscription_tier, count(*) FROM profiles GROUP BY 1` — 0 rows with `unlimited`; some `pro`.
2. **Catalog:** `SELECT id, level FROM rewards_catalog WHERE type='photo_pack' ORDER BY level` — exactly 12 rows: pack_base 1 → pack_cinematic 40.
3. **Chip flavor seed:** `SELECT count(*) FROM character_photo_chip_flavor` ≈ 600-700 (32 curated chars × ~20 chips, with conditional skips).
4. **Free Lv 1 chat** → success; photo menu (server perspective via menu integration tests) shows only Base Pack chips.
5. **Lv 17 user requests `selfie_late_night` (Night/5)** → photo gen succeeds.
6. **Lv 4 user requests `selfie_late_night` (Night/5)** → photo gen rejected silently; chat reply continues without photo; `debug_log` row `photo_validation_rejected` with reason `below_unlock_level`.
7. **Mobile user requests deleted spicy chip** (e.g. `spicy_swimwear`) → reason `unknown` (chip removed from catalog).
8. **Mobile user requests `spicy_in_bed`** → not in catalog (replaced by `selfie_in_bed`); reason `unknown`.
9. **Lena with Vampire mode + `selfie_late_night`** → final image gen prompt contains: per-char scene_hint pool variant + universal vampire `visual_patch` + per-char `mode_photo_addon` ("Berlin gothic, kreuzberg industrial").
10. **Pulse card on level-up to Lv 5:** `user_level_up_events` row with `reward_ids: ['pack_night']`; client renders Scene Pack unlock card with per-character `pack_night.title` override.

### 5.3 Risks

| Risk | Likelihood | Mitigation |
|---|---|---|
| `normalizeTier()` shim missed at a callsite → runtime mismatch during transition | Low | Static rename pass + explicit list of touched files in plan; tests on tier-handling code paths |
| Per-character chip flavor JSON validation fails on edge cases (malformed scene_hints) | Medium | `scripts/validate_chip_flavor.ts` runs in CI before deploy; pipeline rejects bad rows before seeding |
| Slug alias compatibility shim forgotten when client sends old slug after 30-day window | Low | Logged via `slug_alias_hit`; alarm if frequency stays high after grace period |
| Mode photo_addon contradicts universal visual_patch (e.g. Lena's "ocean" addon clashing with Vampire's "gothic") | Low | Per-character mode flavor generation prompted to **complement** universal patch, not override; Claude given universal patch as input |
| 12-pack rebuild reveals chips that don't fit cleanly into any pack | Medium | Source spec § 6 lists chip-pack mapping explicitly; any orphan chip stays in current category but with `packId: 'base'` (always available) until re-classified |

---

## 6. Out of Scope

- **Rituals (4 V1: Daily Look, Weekly Playlist, Friday Watchlist, City Radar)** → sub-spec F (its own tables, scheduler, resolvers, endpoints; ~3-5 days work)
- **Server-driven photo menu endpoint** (Option B from source § 10) → V2
- **Photo Pair format** (Cinematic Pack Lv 40, two-image composition) → V1.5
- **Mode-specific chips** (Vampire-only window view, etc.) → V2
- **UGC character chip flavor generation** → V1.5
- **Universal pack name rename pass** (Night Pack → "After Dark", etc.) → cosmetic, separate later
- **Per-character exclusive packs / chips** → V2
- **Card pre-rendering on server** (rich event payloads with `card_payload` JSONB) → only if hot edits / real-time A/B testing become a need

---

## 7. Files Touched

### Server (this repo)

- `supabase/functions/_shared/photo_menu.ts` — 12-pack metadata, ~77 chips with packId/unlockLevel/visibility/requires/modeAffinity, `canUsePhotoSubcategory()`, slug aliases, `getChipsForPack()` helpers
- `supabase/functions/_shared/mode_metadata.ts` — new file, 10 modes, `composeModeVisualPatch()`
- `supabase/functions/_shared/photo_pipeline.ts` — wire validation gate, mode patch composition, per-char scene_hints lookup, per-char mode_photo_addon append
- `supabase/functions/_shared/rewards_catalog.ts` — `Tier` type to `"free" | "plus" | "pro"`, `TIER_RANK` map update
- `supabase/functions/_shared/config.ts` — `IMAGE_LIMITS.unlimited` → `IMAGE_LIMITS.pro`
- `supabase/functions/_shared/quota_service.ts`, `xp_engine.ts`, `chat_core.ts` — `normalizeTier()` shim and `'pro'` references
- `supabase/migrations/00149_replace_photo_packs.sql` — new
- `supabase/migrations/00150_character_photo_chip_flavor_schema.sql` — new
- `supabase/migrations/00151_rename_unlimited_to_pro.sql` — new
- `supabase/migrations/00152_photo_chip_flavor_seed.sql` — new (or auto-applied via seed.sql regen)
- `supabase/seed.sql` — 12 new pack rows, 672 chip flavor rows, 384 pack flavor rows, mode_photo_addon updates
- `characters/scripts/generate_text.py` — new subcommand `generate-photo-chip-flavor`; extend `generate-rewards-flavor` for 12 packs + `mode_photo_addon`
- `characters/scripts/generate_seed_sql.py` — emit `character_photo_chip_flavor` rows + new pack rows
- `scripts/validate_chip_flavor.ts` — new schema validator
- `characters/_shared/rewards_default_flavor.json` — 12 pack defaults; mode_photo_addon defaults
- `characters/{id}/rewards_flavor.json` — per-character pack overrides + mode_photo_addon (32 files)
- `characters/{id}/photo_chip_flavor.json` — new file per curated character (32 files)

### Client (separate repo, separate handoff)

- Photo menu: filter chips by unlockLevel + visibility + requires; render "Next unlock" card; active mode banner
- Pulse: Scene Pack unlock card; Mode unlock card; CTA wiring
- Tier display: rename "Unlimited" → "Pro" in user-facing strings
