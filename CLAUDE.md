# Persona Characters — Project Instructions

## Product Bible (canonical)

**`docs/persona-overview-v2.md`** is the authoritative product spec for Persona AI (v2, dated 2026-04-29). All product decisions about Pulse / Memory / Insights / Modes / Photo Credits / Active messages / Daily moment / Modes raсkладка / reward density flow from it. Read it before making ANY product-shaping change in this repo.

This repo owns the **server side** of that spec — character data, memory system, edge functions, system prompt, integrations, photo pipeline. Anything that touches:

- Memory (limits, scoring, archive, pinned slots, timestamps in prompt — see § 8)
- Modes / Tones (rename Roleplay → Mode, gating, mixing — see § 6)
- Photo credits (drip + milestones, surfaces — see § 7)
- Active messages + Daily moment "Lena's take" (one engine, two surfaces — see § 4, § 12)
- Insights derivations from integrations (see § 11)
- Reward catalog + density (see § 16, § 22 next-step #1)

…must match the doc. If the doc and code disagree, the doc wins for product decisions; the code wins for "what is actually deployed today." Note the gap and discuss before changing either.

Two product locks worth pinning here:
- **Core intimacy never paywalled.** Total memory is the same for every tier (50). Premium scales pinned slots only (3 / 10 / 30).
- **Progress opens actions, not archives.** Every reward must have a CTA usable in chat.

## NEVER HARDCODE CONTENT RECOMMENDATIONS

**Do NOT ship hardcoded lists of TV shows, YouTube channels, music tracks, books, podcasts, restaurants, or any other content recommendations** in edge functions, fallbacks, seed data, or anywhere users see them.

When real data is missing (integration not connected, empty cache, API failure), the only acceptable moves are:
1. Return null and handle it textually in the chat reply.
2. Pull from a real dynamic source (TVMaze trending, YouTube Data API, Spotify charts, Last.fm, etc.).
3. Generate via Claude grounded in the character's tastes already in the prompt.
4. Surface a "connect this integration" CTA.

Hardcoded "just a few examples" — even 3-5 items — is a violation. It reflects MY taste (not theirs / not the character's), dates instantly, ships the same picks to every user, and breaks the personalization promise of the product.

## Deploying to Remote Supabase

When asked to "update remote", "deploy to supabase", "push character data", or anything about getting data to the remote database:

```bash
./scripts/deploy_remote.sh --seed-only    # character data only (most common)
./scripts/deploy_remote.sh                # migrations + seed
./scripts/deploy_remote.sh --dry-run      # preview
```

The script auto-derives DATABASE_URL from SUPABASE_URL + SUPABASE_DATABASE_PASSWORD in .env.

**Do NOT use `supabase db reset`** — that's local only and wipes the DB.
**Do NOT use `supabase db push`** alone — that only pushes migrations, not seed data.

**BEFORE doing ANYTHING to remote Supabase, read `HOW_TO_UPDATE_SUPABASE_DB_FOR_CLAUDE.md`.**
**ALWAYS deploy edge functions with `--no-verify-jwt`. ALWAYS test chat after changes.**

### What to deploy when

| What changed | Command |
|---|---|
| Character JSON (profiles, milestones, scenarios) | `./scripts/deploy_remote.sh --seed-only` |
| Gallery images added/removed | `python characters/scripts/fix_gallery_levels.py` then `./scripts/deploy_remote.sh --seed-only` + re-seed gallery_photo_levels |
| New migration files | `./scripts/deploy_remote.sh` (full) |
| Edge functions | `supabase functions deploy <name> --no-verify-jwt` |
| Character images | `python characters/scripts/pipeline.py deploy --character <id>` |

### Alternative: MCP workflow
If the script can't be run, use `execute_sql` MCP tool to run seed.sql content directly against the remote project.

## LLM Provider Health Check

`scripts/health_check.ts` exercises the structured-output path of every chat provider (Anthropic Haiku, DeepSeek V3.2, Gemini 2.5 Flash) against the 16 input shapes the production UI can produce — plain replies in EN/RU, every photo intent, every suggestion-chip type, plus heavy roleplay-style stress tests.

```bash
# All providers, full output
deno run --allow-env --allow-net scripts/health_check.ts

# Just one
deno run --allow-env --allow-net scripts/health_check.ts --provider anthropic

# CI-friendly (JSON on stdout, human output to stderr, exit 1 below threshold)
deno run --allow-env --allow-net scripts/health_check.ts --json --silent --threshold 15
```

Requires `ANTHROPIC_API_KEY`, `ATLAS_API_KEY`, `GEMINI_API_KEY` from `.env`.

**Always run before deploying anything that touches `callLLMStructured`.** The rule "test in real conditions before prod" exists because the first structured-output rollout shipped with all three providers broken in different ways. Per-provider probes live in `scripts/probe_*.ts`; this orchestrator is the canary that should run regularly.

## Doc Maintenance Rule

**After every commit**, check if these docs still match reality and update them if not:
- `README.md` — character count, migration count, edge function list, commands
- `characters/scripts/README.md` — script list, pipeline phases, data flow
- `CLAUDE.md` — deploy commands, project structure

Things that drift: character count, migration count, edge function names, script names, deleted/added files. Quick scan, fix silently, don't ask.

## Project Structure

- `characters/{id}/` — 16 character directories (profile.json, milestones/, v2_data.json, taste_profile.json, gallery_manifest.json, etc.)
- `characters/_shared/` — Shared config (categories.json with 5 vibe categories, level_curve.json, saved_concepts, etc.)
- `characters/scripts/` — Python pipeline (pipeline.py, generate_text.py, generate_seed_sql.py, concept_manager.py, seed_gallery_photo_levels.py, fix_gallery_levels.py, gallery_manager.py, etc.)
- `scripts/deploy_remote.sh` — Remote deploy script
- `supabase/seed.sql` — Generated SQL (idempotent upserts)
- `supabase/seed_gallery_photo_levels.sql` — Generated gallery unlock levels
- `supabase/migrations/` — 80 SQL migrations
- `supabase/functions/` — 14 edge functions (chat-stream, consolidate-memories, deliver-photos, extract-memories, generate-diary-entry, generate-guidance, get-music-opinion, google-oauth-callback, health-check, messenger-webhook, resolve-steam-id, scheduled-messages, tvmaze-watchlist, widget-content)

## Taste Profile System

Each character has `taste_profile.json` with structured cultural data for the profile card:
- `bio_short` — 2-sentence bio for About tab
- `interests` — 6 chips (2 profession + 2 lifestyle + 2 quirky)
- `favorites` — music (real artists), film_or_show, book, podcast_or_youtube, game, comfort_drink, comfort_food, place
- `personality_traits` — 4 bars with % values
- `accent_color` — hex for profile accent
- `chip_palette` — 6 hex colors for interest chips

Generate/regenerate: `python characters/scripts/generate_text.py generate-taste-profile --characters all --force`
DB columns: bio_short, interests, favorites, personality_traits, accent_color, chip_palette (migration 00080)

## Character Studio (gallery_manager.py)

Web UI at `http://localhost:8090/studio` for creating new characters. Key features:

**Generate 10 Variations** — 3-step async pipeline:
1. **Identities** (Claude Sonnet): names, demographics, appearance, occupation
2. **Taste profiles** (Claude Sonnet): interests, music, shows, favorites, accent_color, chip_palette
3. **Portraits** (Gemini): using proven Nadia/Lena prompt formula

**Portrait prompt formula** (proven to produce beautiful Pixar results):
```
{identity sentence}. {vivid scene with outfit + props}. {3 mood words}. {style_short}, upper body focus, soft bokeh background, warm appealing lighting.
```

**Dedup systems:**
- 43+ banned overused AI names (Ezra, Priya, Tomás, Kai, Solène...)
- 30+ banned archetypes (marine biologist, forensic botanist, stop-motion...)
- All previously generated occupations from session history
- Session JSONs persist in `characters/_shared/generated_concepts/`
- Random variety seed each generation for freshness

**Color rules:** accent_color must be vibrant (hot pink, coral, electric purple, teal, amber — never brown/olive/gray)

**Server:** `python characters/scripts/gallery_manager.py` (port 8090). Must restart to pick up code changes.

## Gallery System

- Unified gallery per character — all images (friendship + romance) in one list
- Per-image unlock levels: first 3 free (Lv 1), then Lv 5, 8, 11, 14, ... (step 3)
- No flirt_only filtering — all images shown regardless of mode
- Tiers (tier1–tier4) exist for backend content_tier gating only
- Run `fix_gallery_levels.py` after adding/removing images to reassign levels

## Relationship System

- Mode-based: `friend` | `flirt` — client-side toggle, not separate DB relationships
- One relationship row per user×character with `mode` column
- Level never resets on mode switch, shared memory
- Milestones: `flirt.json` + `friendship.json` per character (no mentor)
- Vibe categories: flirt, deep, warm (assignable); featured, new (automatic/editorial)
- Old profession categories (arts, adventure, tech) replaced by vibe categories
