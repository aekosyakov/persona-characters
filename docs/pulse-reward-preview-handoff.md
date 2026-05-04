# Pulse Reward Preview Imagery — Server Handoff

**Status:** server-side shipped. 24 generic previews live on remote;
`rewards_catalog.preview_image_url` populated; `pulse` function
returns the field on every FeedItem.

**Date:** 2026-05-04
**Spec:** `docs/superpowers/specs/2026-05-04-pulse-reward-preview-imagery-design.md`
**Plan:** `docs/superpowers/plans/2026-05-04-pulse-reward-preview-imagery.md`

## What landed

- Migration 00157 — `rewards_catalog.preview_image_url text NULL`
- 24 JPEGs (q92, ~100–210 KB each, 1280-wide 16:9) in the existing
  public `character-images` bucket under
  `_shared/reward_previews/{flavor_key}.jpg` (12 pack_*, 8 mode_*,
  4 ritual_*)
- Python pipeline `characters/scripts/generate_reward_previews.py`
  (`--all` / `--keys` / `--types` / `--dry-run`)
- `_shared/pulse.ts`: `FeedItem.preview_image_url`; threaded through
  catalog mapping, drip synthesis (null), and foldMilestoneBonus
  (carries main item's preview)
- `_shared/pulse.test.ts`: 4 Deno tests around `foldMilestoneBonus`
  preserving the preview/bonus split correctly
- `style_directive.json` extended with `style_short_scene` —
  character-free Pixar-style baseline; reused by every reward prompt
  via on-the-fly composition `{scene}. {style_short_scene}.`
- Per-key scene phrases live in
  `characters/_shared/reward_preview_prompts.json` (24 entries,
  kept terse — full prompt is composed at gen time)
- `pulse` edge function redeployed with the new field

## Flutter work (persona_ai repo, separate session)

- Add `preview_image_url: String?` to `PulseFeedItem` model
- When non-null, render as full-bleed top hero on the card (16:9);
  title/level overlay below or beside
- When null (drip + milestone rows), fall back to the existing
  gradient placeholder — that's the design intent for those
- Cache: standard `cached_network_image`; URLs are stable per
  flavor_key so they cache aggressively
- Pure-additive — nothing breaks if the field is missing

## Operations runbook

Re-run the pipeline after a prompt tweak:
```bash
python characters/scripts/generate_reward_previews.py --keys pack_night
```

Add a new pack/voice/ritual:
1. Add catalog row to `characters/_shared/rewards_catalog.json`
2. Add scene phrase to `characters/_shared/reward_preview_prompts.json`
3. Run with `--keys <new_key>`

Cost: ~$0.02 per regenerated image (Gemini Image). Full set ~$0.50.

Required env (loaded from `.env` automatically by the script):
- `GEMINI_API_KEY` (and optional `_2`/`_3` for 429 fallthrough)
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`

## What's intentionally null

- `milestone_lv25`, `milestone_lv50` — render text-with-icon, no hero
- All synthesised `level_drip` items — no preview, big "+N photo
  credits" typography
- The forward-looking `mode_anime` / `mode_gen_z` entries in
  `DEFAULT_TITLES` don't have catalog rows yet, so no preview either;
  harmless

## Future per-character override (out of V1 scope)

When product calls for premium per-(built-in char, flavor_key) hero
imagery, the contract is: read
`character_rewards_flavor.flavor.preview_image_url` first, fall back
to `rewards_catalog.preview_image_url`. UGC characters always get
generic. Adds ~10 lines to `fetchFeed`; no schema change.

## Cache busting (post-launch)

The `character-images` bucket currently serves these JPEGs with
`cache-control: no-cache`, so prompt tweaks land immediately on next
request. If a future bucket-policy change adds long max-age, the
escape hatch is to append a `?v=N` suffix to the URL stored in the
catalog row and bump the version in `update_catalog_url`. Not needed
today.

## Don't redeploy chat-stream

`chat-stream` doesn't bundle `pulse.ts`. Only the `pulse` function
needed a redeploy after the server change.

## Reference paths

| Concept | File |
|---|---|
| Spec | `docs/superpowers/specs/2026-05-04-pulse-reward-preview-imagery-design.md` |
| Plan | `docs/superpowers/plans/2026-05-04-pulse-reward-preview-imagery.md` |
| Migration | `supabase/migrations/00157_rewards_catalog_preview_image_url.sql` |
| Catalog source | `characters/_shared/rewards_catalog.json` |
| Style baseline | `characters/_shared/style_directive.json` (`style_short_scene`) |
| Per-key prompts | `characters/_shared/reward_preview_prompts.json` |
| Pipeline | `characters/scripts/generate_reward_previews.py` |
| Pulse code | `supabase/functions/_shared/pulse.ts` |
| Pulse tests | `supabase/functions/_shared/pulse.test.ts` |
| Project deploy runbook | `HOW_TO_UPDATE_SUPABASE_DB_FOR_CLAUDE.md` |
