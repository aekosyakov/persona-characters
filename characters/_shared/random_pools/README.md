# Random Pools

Localized JSON pools used by character generation scripts (`generate_text.py`, `gallery_manager.py`) instead of inline hardcoded examples in prompts.

## Why

Hardcoding examples directly in the Claude prompt — e.g. *"comfort drink: specific (not 'coffee' → 'oat cortado' or 'dirty chai')"* — caused Claude to **echo the same examples verbatim across many characters**. Half the cast ended up with `cortado`, the other half with `dirty chai`. This violates the project rule (CLAUDE.md):

> Do NOT ship hardcoded lists of TV shows, YouTube channels, music tracks, books, podcasts, restaurants, or any other content recommendations.

Coffee drinks are content recommendations.

## How it works

1. Pool is JSON: `{ "_meta": {...}, "en": [...], "ru": [...] }`
2. Each character generation samples N items from the matching language pool: `random.sample(pool[lang], N)`
3. The sample is injected as **inspiration** in the Claude prompt, not as a fixed list
4. Each generation run gets a different sample, so no echo
5. Russian pools include culturally-specific options (компот, иван-чай, сыр­ники, дача), not just translations

## Pools

| File | Used for | Pool size |
|---|---|---|
| `comfort_drinks.json` | `taste_profile.favorites.comfort_drink` | ~100 en + ~100 ru |
| `comfort_foods.json` | `taste_profile.favorites.comfort_food` | ~100 en + ~100 ru |
| `places.json` | `taste_profile.favorites.place` | ~100 en + ~100 ru |
| `interests.json` | `taste_profile.interests` (seed for the 6-chip array) | ~150 en + ~150 ru |

## Adding a new pool

1. Drop a new `<name>.json` here following the same shape (`_meta` + `en` + `ru`)
2. In `generate_text.py` / `gallery_manager.py`, replace the hardcoded inline example with `sample_pool('<name>', lang, N=8)` (helper at the top of the script)
3. Run the generator with `--force` for one character to verify the field varies between runs

## Editing a pool

These are **content files**, not code. Add/remove/edit freely. No tests, no migrations needed — generation scripts read them on startup.

## What's NOT in here

- `pet_pool.json`, `professions_pool.json` already exist as their own pools at the parent `_shared/` level — leave them alone
- `overused_names.json`, `overused_archetypes.json` are BAN-lists, not random pools
- Photo / image / scene pools live elsewhere

## Anti-cliché bans live elsewhere

Phrase-level bans for chat output (e.g. "this city remembers everything" / "город помнит всё") live in:
- `supabase/functions/_shared/restyle_pipeline.ts` `LENS_CLICHE_BAN` — per-lens bans
- Lens `description` field in `conversation_styles/<lens>.json` — voice-level guidance

These pools are for **profile-card content variety**, not chat anti-cliché.
