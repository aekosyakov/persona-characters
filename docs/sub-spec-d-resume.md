# Sub-spec D — Resume Handoff

**Status (as of 2026-05-02):** Tasks 1-10 of 15 done on `main`. Server-side TS code + 3 migrations + default flavor JSON committed. Pending: Python pipeline (11-14) + coordinator deploy (15).

This doc is the lightest possible context dump so a fresh session can pick up sub-spec D from Task 11 without re-reading the entire prior conversation.

---

## TL;DR for the new session

1. Read this file.
2. Read `docs/superpowers/plans/2026-05-02-photo-scene-packs.md` (Tasks 11-15).
3. Read `docs/superpowers/specs/2026-05-02-photo-scene-packs-design.md` § 3.7-3.9 (per-character flavor design).
4. Invoke `superpowers:subagent-driven-development` skill with the plan; start at Task 11.
5. After Task 14, invoke `superpowers:finishing-a-development-branch` and offer Task 15 to the user (coordinator deploy).

---

## What's done (commits on main)

13 commits, in order:

| SHA | Task | What |
|---|---|---|
| `5c541a3` | 1 | `_shared/normalize_tier.ts` — tier compat shim |
| `76f7132` | 2 | `unlimited → pro` across edge function TS code |
| `7ac0ccc` | 2-fix | generate-diary-entry + photo_pipeline.test fixture |
| `76c5649` | 2-fix | normalizeTier wired at missed callsites (chat_core, etc.) |
| `d7139b2` | 3 | `_shared/mode_metadata.ts` — 10 modes × visual_patch + card_bullets |
| `3cc8037` | 4 | photo_menu types + helpers + canUsePhotoSubcategory |
| `1803caf` | 5 | Chip metadata bulk update + slug renames |
| `124cf9d` | 5-fix | SCENE_HINTS dict keys aligned with renamed/new chips |
| `d0663d1` | 6 | photo_pipeline wiring (validation + mode patch + per-char flavor) |
| `39d0ade` | 7 | Migration 00149 (replace photo packs) |
| `0c4d160` | 8 | Migration 00150 (chip flavor schema) |
| `ab195a8` | 9 | Migration 00151 (tier rename) |
| `40d89e0` | 10 | rewards_default_flavor.json — 12 packs + mode_photo_addon defaults |

---

## What's pending

### Task 11 — `generate-photo-chip-flavor` Python subcommand

Add new subcommand to `characters/scripts/generate_text.py`. Generates per-character chip overrides for 21 curated chips × 32 curated characters via Claude API. Output: `characters/{id}/photo_chip_flavor.json`.

Curated chip list (21):
```
Selfie (5):  selfie_late_night, selfie_cafe, selfie_walk, selfie_after_gym, selfie_pet
Outfit (3):  outfit_streetwear, outfit_party, outfit_vintage
Place  (8):  place_room, place_desk, place_kitchen, place_window, place_favorite,
             place_balcony, place_cafe_nearby, place_workspace
Mood   (5):  mood_cant_sleep, mood_main_character, mood_low_energy, mood_melancholy,
             mood_lonely_hours
```

Conditional: skip `selfie_pet` if character canon has no `pet`.

Schema per chip in output JSON:
```json
{
  "label": "...",            // ≤30 chars, RU primary
  "user_message": "...",     // ≤80 chars, RU casual
  "scene_hints": [
    "...", "...", "...", "..."   // 4 variants, English, 80-240 chars each
  ]
}
```

Plan task has full prompt template. Read existing `generate-rewards-flavor` subcommand in `generate_text.py` for the helper pattern (`expand_character_arg`, `load_taste_profile`, `claude_generate_json`).

### Task 12 — Extend `generate-rewards-flavor` for new packs + `mode_photo_addon`

Same file. Two changes:
- Replace 6 old pack flavor keys with 12 new ones (matches migration 00149 + JSON defaults from Task 10)
- Add `mode_photo_addon` field generation (60-100 chars English) for each `mode_*` flavor key. Per-character (Lena+Vampire = "Berlin gothic, kreuzberg industrial, late night architecture").

### Task 13 — `scripts/validate_chip_flavor.ts`

New Deno script. Validates `characters/{id}/photo_chip_flavor.json` against schema:
- top-level object keyed by chip_id (must be in CURATED list)
- per-chip: `label` (1-60 chars), `user_message` (optional string), `scene_hints` (array of 1+ strings, each 20-240 chars)
- Exit 0 if all valid, 1 with errors

Skip files that don't exist (UGC chars). Plan has full code.

### Task 14 — Extend `generate_seed_sql.py`

Add `emit_character_photo_chip_flavor()` function that reads `characters/{id}/photo_chip_flavor.json` files and produces INSERT block for `character_photo_chip_flavor` table. Wire into main emit loop.

Also: replace 6 old pack rows with 12 new ones in `characters/_shared/rewards_catalog.json` (catalog source). Update seed.sql DELETE whitelist (it lives near the catalog INSERT, around line 40419).

### Task 15 — Coordinator deploy + smoke

NOT subagent-implementable. Requires:
- Claude API quota (~$2-5 for 32 chars × 21 chips ≈ 672 generations)
- Authenticated remote Supabase (MCP `apply_migration` access)
- ~16 minutes wall-clock for Claude generation

Sequence (per plan Task 15 steps 1-12):
1. Run `python3 characters/scripts/generate_text.py generate-photo-chip-flavor --characters all --force`
2. Run `deno run --allow-read scripts/validate_chip_flavor.ts`
3. Run `python3 characters/scripts/generate_text.py generate-rewards-flavor --characters all --force` (extended)
4. Run `python3 characters/scripts/generate_seed_sql.py` to regenerate `seed.sql`
5. Commit regen
6. Deploy `chat-stream` and `generate-photo` edge functions (`supabase functions deploy <name> --no-verify-jwt`)
7. Health check (`scripts/health_check.ts`)
8. Apply migration 00151 (tier rename) via MCP
9. Apply migration 00149 (replace photo packs) via MCP
10. Apply migration 00150 (chip flavor schema) via MCP
11. Re-seed via `./scripts/deploy_remote.sh --seed-only`
12. 10 smoke checks per plan

---

## Critical caveats

### 1. Plan/spec gaps caught during review (don't repeat)

- Task 2's audit list missed `chat_core.ts`, `quota_service.ts`, `xp_engine.ts`, `extract-memories`, `consolidate-memories`, `generate-character`, `generate-diary-entry`. **Always cross-check the plan's file list against the spec's file list — spec § 3.11 is authoritative.**
- Task 5's chip count math was off by 1 (plan said 73, actual is 74). Don't blindly trust plan numbers.
- Task 5 forgot to rename SCENE_HINTS dict keys (renamed chips would have empty scene_hints at runtime). Always check side effects of renames.
- Task 6's per-char chip flavor lookup must use try/catch — table doesn't exist until Task 8 migration applies.

### 2. Tier rename deploy window

Migration 00151 (Task 9) renames DB `unlimited` → `pro`. The `normalizeTier()` shim from Task 1 makes edge functions accept BOTH values during the deploy window. **Task 15 deploy order is critical:** edge functions FIRST, then migration 00151, then 00149/00150. See plan Task 15 steps 6-10.

### 3. Mode lookup pattern

`photo_pipeline.ts:494-549` already wires the mode patch lookup (Task 6). It reads `user_character_styles.roleplay_id` → joins to `communication_styles.slug` → calls `composeModeVisualPatch(slug)`. Per-char `mode_photo_addon` comes from `character_rewards_flavor.flavor.mode_photo_addon` for `flavor_key = mode_<slug>`. Don't re-implement.

### 4. Scope NOT in sub-spec D

- Rituals (Daily Look, Weekly Playlist, etc.) — defer to sub-spec F
- Photo Pair format from Cinematic Pack (Lv 40) — V1.5
- UGC character flavor generation — V1.5 (UGC chars use universal labels)
- Cosmetic pack name renames ("Night Pack" → "After Dark") — separate cosmetic pass

---

## Key files

### Reading order (skim, don't deep-read)
1. `docs/superpowers/specs/2026-05-02-photo-scene-packs-design.md` § 3.7, 3.9 (per-char flavor design)
2. `docs/superpowers/plans/2026-05-02-photo-scene-packs.md` Tasks 11-15
3. `characters/scripts/generate_text.py` — find existing `generate-rewards-flavor` subcommand for the pattern
4. `characters/scripts/generate_seed_sql.py` — find existing `emit_character_rewards_flavor()` for the pattern
5. `characters/_shared/rewards_default_flavor.json` (already updated) — understand pack/mode flavor shape
6. `supabase/seed.sql` line ~40391-40419 — catalog INSERT block + DELETE whitelist that needs updating

### Don't re-read (stable, already correct)
- `supabase/functions/_shared/photo_menu.ts`
- `supabase/functions/_shared/mode_metadata.ts`
- `supabase/functions/_shared/normalize_tier.ts`
- `supabase/functions/_shared/photo_pipeline.ts` (Task 6 wiring already in)

---

## How to start the new session

Open a new Claude Code session in `/Users/alexk/Developer/persona-characters` and paste:

> Continue sub-spec D execution from Task 11. Read `docs/sub-spec-d-resume.md` for current state. Use `superpowers:subagent-driven-development` skill with plan `docs/superpowers/plans/2026-05-02-photo-scene-packs.md`. Tasks 11-14 are subagent-implementable; Task 15 requires my supervision (Claude API run + remote deploys).

The new session will:
1. Read this resume doc
2. Read the plan
3. Invoke subagent-driven-development
4. Pick up at Task 11

---

## Estimated remaining wall-clock

- Tasks 11-14 via subagents: ~2-3 hours
- Task 15 (coordinator): ~30 min for setup + ~16 min Claude generation + ~15 min smoke = ~1 hour total

Total to ship sub-spec D: **~3-4 hours of focused work** in the new session.
