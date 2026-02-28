# Persona Characters — Project Instructions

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
| New migration files | `./scripts/deploy_remote.sh` (full) |
| Edge functions | `supabase functions deploy <name>` |
| Character images | `python characters/scripts/pipeline.py deploy --character <id>` |

### Alternative: MCP workflow
If the script can't be run, use `execute_sql` MCP tool to run seed.sql content directly against the remote project.

## Doc Maintenance Rule

**After every commit**, check if these docs still match reality and update them if not:
- `README.md` — character count, migration count, edge function list, commands
- `characters/scripts/README.md` — script list, pipeline phases, data flow
- `CLAUDE.md` — deploy commands, project structure

Things that drift: character count, migration count, edge function names, script names, deleted/added files. Quick scan, fix silently, don't ask.

## Project Structure

- `characters/{id}/` — Character data (profile.json, milestones/, v2_data.json, etc.)
- `characters/scripts/` — Python pipeline (pipeline.py, generate_seed_sql.py, generate_images.py)
- `scripts/deploy_remote.sh` — Remote deploy script
- `supabase/seed.sql` — Generated SQL (idempotent upserts)
- `supabase/migrations/` — Schema migrations
- `supabase/functions/` — Edge functions (chat-stream, deliver-photos)
