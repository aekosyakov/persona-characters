# Pulse Reward Preview Imagery — Design Spec

**Date:** 2026-05-04
**Status:** approved by product owner; ready for implementation plan
**Owner:** server (Persona-characters repo) + client (persona_ai repo, separate session)

---

## 1. Context & problem

The Pulse "Что впереди" feed currently renders each upcoming reward as a card with a synthetic gradient background and minimal text. Real-device review confirmed it reads as a mockup — production apps in the same UX class (Apple Wallet, Spotify, Netflix) anchor every card on a real photo or cover. Persona has rich imagery already (avatar variants, gallery photos, taste profile colours), but none of it surfaces in Pulse.

The Flutter agent's parallel-session instinct — add `preview_image_url` to each catalog row — points the right direction; the spec below refines it for cost, UGC compatibility, and zero-touch ops.

---

## 2. Decision (TL;DR)

**24 universal preview images, character-agnostic, one-shot generation.**

| Reward type | Count | Per-character | What it shows |
|---|---:|---|---|
| Photo packs | 12 | No | The pack's theme (Night Pack → neon street; Cozy Pack → warm latte morning; Date Pack → restaurant candlelight) |
| Voice modes | 8 | No | Voice mood / aesthetic (Vampire → crimson moonlight; Noir → b&w film still; Astrology → stars) |
| Rituals | 4 | No | Ritual visual metaphor (Daily Look → polaroid camera; Weekly Playlist → record; Friday Watchlist → TV grid; City Radar → ticket/map) |

`milestone_credits` and synthesised `level_drip` rows do **not** receive a preview image — they render as text-with-icon cards. Removing the gradient-with-no-content from those rows is the other half of the fix.

UGC characters work automatically — they get the same 24 universal previews. No per-character generation cost when a user creates a character in-app.

Adding a future pack/voice/ritual = +1 image, not +33.

---

## 3. Data model

### 3.1 Catalog column

Single nullable column on the existing `rewards_catalog` table:

```sql
ALTER TABLE public.rewards_catalog
  ADD COLUMN IF NOT EXISTS preview_image_url text NULL;
```

- `text NULL` because:
  - `milestone_credits` and any future text-only rewards stay null
  - Bootstrapping window: rows exist before the pipeline runs, null until backfill
  - Forward-compat: a future per-character override (§ 8) can shadow this without schema change
- No CHECK constraint on URL shape — content team can host on Storage, CDN, or external host without a schema migration

### 3.2 Storage bucket

New public Supabase Storage bucket `rewards-previews/`:

```
rewards-previews/
  pack_base.webp
  pack_night.webp
  pack_weather.webp
  ... (12 packs)
  mode_poetic.webp
  mode_nerd.webp
  ... (8 voices, named by `mode_*` flavor_key for stability)
  ritual_daily_look.webp
  ritual_weekly_playlist.webp
  ritual_friday_watchlist.webp
  ritual_city_radar.webp
```

- Filename = `{flavor_key}.webp` (stable identifier; no per-character suffix)
- Public-read (no signed URLs needed; preview imagery is not sensitive)
- `Cache-Control: public, max-age=31536000, immutable` — assets are content-addressed by flavor_key, mutations get a `?v=N` query param suffix
- Format: WebP, ~1280×720 (16:9), target ≤300KB per image
- Bucket size at full catalog: ~5–8MB total

---

## 4. Generation pipeline

New Python script `characters/scripts/generate_reward_previews.py`. Mirrors the existing Gemini-portrait pipeline used by `gallery_manager.py`.

### 4.1 Inputs

- `characters/_shared/rewards_catalog.json` — source of truth for which keys exist
- `characters/_shared/reward_preview_prompts.json` — new file; per-`flavor_key` art-direction prompt
- Supabase service-role credentials from `.env`

### 4.2 Per-key prompt template

Hand-curated prompt strings keyed by `flavor_key`. Examples:

```json
{
  "pack_night": "Editorial photograph of a quiet neon-lit street at night, no people, soft bokeh, cinematic composition, warm/cool colour contrast, 16:9",
  "pack_cozy":  "Soft morning kitchen light on a wool throw, latte and open book on a wooden table, golden hour, no people, 16:9",
  "mode_vampire": "Atmospheric crimson moonlight over gothic architecture, low-key lighting, no faces, painterly mood, 16:9",
  "mode_noir":   "Black-and-white film noir still, venetian blind shadows on a brick wall, mysterious mood, no faces, 16:9",
  "ritual_daily_look": "Editorial illustration of a polaroid camera with a single printed photo emerging, flat-design, soft pastel palette, isolated on neutral background, 16:9",
  "ritual_city_radar": "Editorial illustration of a folded city map with a concert ticket, flat-design, neutral palette, 16:9"
}
```

Curated phrases keep the visual style consistent across the 24 images. **All prompts include "no people, no faces, no text"** — the reward image is about the reward, not stand-in characters, and never duplicates the title typography that the client will overlay. Consistent style direction across the JSON: editorial photography for packs, atmospheric mood for voices, flat illustration for rituals.

### 4.3 Pipeline steps

1. Load `rewards_catalog.json` → list of `{flavor_key, type}`
2. Load `reward_preview_prompts.json` → matching prompt per key
3. For each key:
   - Generate 1 image via Gemini Image (same client used by `gallery_manager.py`)
   - Convert to WebP, target ≤300KB
   - Upload to `rewards-previews/{flavor_key}.webp` (overwrite existing)
   - `UPDATE rewards_catalog SET preview_image_url = '${SUPABASE_URL}/storage/v1/object/public/rewards-previews/${flavor_key}.webp' WHERE flavor_key = '${flavor_key}'`
4. Verification step: SELECT all rows with `preview_image_url IS NOT NULL` and check the URL count matches what we just generated

### 4.4 CLI surface

```
# Generate everything (default V1 setup)
python characters/scripts/generate_reward_previews.py --all

# Regenerate one key after prompt tweak
python characters/scripts/generate_reward_previews.py --keys pack_night

# Regenerate by type
python characters/scripts/generate_reward_previews.py --types pack,ritual

# Dry run — print prompts and target URLs, don't call Gemini or upload
python characters/scripts/generate_reward_previews.py --all --dry-run
```

### 4.5 Cost & latency

- 24 images × ~$0.02 Gemini Image = **~$0.50 one-shot**
- Generation: ~3s/image → ~80s for full catalog
- Re-runs after prompt tweaks: same cost per regenerated key

---

## 5. Server changes (Pulse function)

### 5.1 `fetchFeed` query

Add `preview_image_url` to the catalog SELECT:

```ts
.select("id, level, tier_required, category, type, flavor_key, display_order, preview_image_url")
```

### 5.2 `FeedItem` interface

```ts
export interface FeedItem {
  // ... existing fields ...
  preview_image_url: string | null;
}
```

### 5.3 Item construction

- Catalog rows: pass `preview_image_url` through from the query result
- Drip items synthesised in `fetchFeed`: `preview_image_url: null` (drip is text-with-icon, no hero)
- `foldMilestoneBonus()`: when folding a milestone onto a non-milestone main, take the main's `preview_image_url` (milestones don't have one)

### 5.4 Type union housekeeping

- `RewardCategory` already includes `'photo' | 'voice' | 'style' | 'ritual'` — no change
- `RewardType` already includes all relevant types — no change

---

## 6. Client behaviour (persona_ai repo)

The Flutter side renders `preview_image_url` as a hero region on the card and falls back to the existing gradient when the URL is null or the fetch fails. Specific implementation belongs to the persona_ai session, but the contract is:

- `preview_image_url: string?` on `PulseFeedItem`
- When present: render as full-bleed top hero (16:9), title overlaid or below
- When null: render existing gradient placeholder (drip and milestone rows always take this path)
- Image cache: standard `cached_network_image` or equivalent; immutable URLs allow aggressive caching

The two card visual classes:

```
┌────────────────────────────┐    ┌──────────────────────────┐
│ [HERO PHOTO 16:9]          │    │ +2 photo credits         │
│                            │    │ Lv 17                    │
├────────────────────────────┤    └──────────────────────────┘
│ NEXT · PHOTO       Lv 5   │           drip / milestone
│ Night Pack                 │       (no hero, big number)
│ description...             │
└────────────────────────────┘
        catalog reward
        (with preview_image_url)
```

---

## 7. UGC support

UGC characters (created in-app via the character studio) automatically work:

- Every UGC character renders the Pulse feed using the same 24 universal previews
- Zero per-character image generation at character-create time
- New rewards added later (a 13th photo pack, a 9th voice) → +1 universal image regenerated; UGC characters pick it up immediately

---

## 8. Future upgrade path (out of V1 scope)

If the product team later wants premium per-character preview imagery for **built-in characters only**:

- Add `character_rewards_flavor.flavor.preview_image_url` field (jsonb, no schema migration)
- Modify `fetchFeed`: select preview from per-character flavor first, fall back to `rewards_catalog.preview_image_url` if absent
- Build a per-(character, flavor_key) generation pass into the existing `gallery_manager.py` pipeline
- UGC characters never get per-character previews — always fall back to generic
- Cost: 32 chars × 24 keys = 768 images one-shot (~$15), regen on prompt updates

This is a one-feature addition, not a rewrite. V1 ships the generic substrate; the override slot is a 10-line server change away when product calls for it.

---

## 9. Cost & scale

| Phase | Images | One-shot cost | Storage |
|---|---:|---:|---:|
| V1 generic only | 24 | ~$0.50 | ~5–8 MB |
| Per-key regen after prompt tweak | 1 | ~$0.02 | replaces existing |
| New pack/voice/ritual added | 1 | ~$0.02 | +250–300 KB |
| Future per-character override (built-ins) | +768 | +$15 | +200 MB |

Pulse function load: one extra `text` field per row in the SELECT — negligible. Image fetches happen client-side; existing CDN handles them.

---

## 10. Acceptance / test plan

### 10.1 Schema
1. Migration applies cleanly; `rewards_catalog.preview_image_url` exists, nullable text. Existing rows unchanged.
2. Existing CHECK constraints on `type` and `category` still pass for all rows.

### 10.2 Pipeline
3. Dry-run prints 24 prompts and target URLs; no Gemini calls, no uploads.
4. Full run produces 24 WebP files in `rewards-previews/`, each ≤300KB and ~16:9.
5. After full run, all 24 preview-eligible catalog rows have `preview_image_url` populated:
   - 12 photo packs (`pack_*`)
   - 8 voice modes (`mode_*`: 5 free + 3 paid Lv 1)
   - 4 rituals (`ritual_*`)
   The 2 `milestone_*` rows stay null intentionally (text-only render).
6. URLs return 200 with `Cache-Control: max-age=31536000, immutable` and the right MIME type.
7. Selective re-run with `--keys pack_night` regenerates exactly that one image and updates exactly that row.

### 10.3 Server
8. `fetchFeed` returns `preview_image_url` populated on photo_pack / mode_unlock / ritual_unlock rows; null on drip and milestone rows.
9. `foldMilestoneBonus`: a folded Lv 25 item carries Real Pack's `preview_image_url`, with bonus="+15 photo credits".

### 10.4 Client smoke (deferred to persona_ai session)
10. Card with `preview_image_url` renders the image; visual width matches design mockup.
11. Card without `preview_image_url` renders the legacy gradient placeholder.
12. Network failure / offline: card falls back to gradient, no broken-image icon, no crash.

---

## 11. Out of scope (V1)

- Per-(character, flavor_key) custom hero images (future § 8)
- A11y / alt-text per image (would need a separate string per key; add when client is ready)
- Localised imagery (RU vs EN visual treatment) — same image for both locales
- Animated previews / video heroes
- A/B test of generic vs per-character imagery — generic ships first, instrumentation later if desired

---

## 12. References

| Concept | File |
|---|---|
| Pulse spec | `docs/superpowers/specs/2026-05-03-pulse-feed-design.md` |
| Reward catalog source | `characters/_shared/rewards_catalog.json` |
| Gallery generator (pipeline pattern) | `characters/scripts/gallery_manager.py` |
| Pulse fetchFeed | `supabase/functions/_shared/pulse.ts` |
| FeedItem interface | `supabase/functions/_shared/pulse.ts` (export) |
| Reward catalog schema | `supabase/migrations/00138_reward_catalog_schema.sql` |
| Recent ritual gating | `supabase/migrations/00156_rewards_catalog_ritual_unlock.sql` |
| Bonus-field merge | `supabase/functions/_shared/pulse.ts:foldMilestoneBonus` |
| Project deploy runbook | `HOW_TO_UPDATE_SUPABASE_DB_FOR_CLAUDE.md` |
