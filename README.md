# Persona Characters

Character creation pipeline and Supabase backend for the Persona AI app. This repo manages:

- **16 AI characters** — profiles, backstories, scenarios, milestones, gallery manifests
- **Image generation** — avatars, gallery images, special images (via Gemini/OpenAI APIs)
- **Code generation** — SQL seed for Supabase
- **Supabase backend** — migrations, edge functions, seed data

## Setup

```bash
# 1. Clone
git clone git@github.com:your-org/persona-characters.git
cd persona-characters

# 2. Install Python dependencies
pip install -r requirements.txt

# 3. Configure environment
cp .env.example .env
# Edit .env with your actual keys

# 4. Link Supabase project
supabase link --project-ref pgzailvadrtccrtnlspm
```

## Pipeline Commands

### Validate character data
```bash
python characters/scripts/pipeline.py validate
```

### Regenerate SQL seed from JSON
```bash
python characters/scripts/pipeline.py sync --phases validate codegen
```

### Create a new character
```bash
python characters/scripts/pipeline.py create --name "Iris" --concept "forensic botanist" --phases all
```

### Full flow for a new character
```bash
# 1. Generate character data
python characters/scripts/pipeline.py create --name "Zara" --concept "..." --phases validate v2data codegen avatars

# 2. Review avatar candidates in characters/zara/images/avatar_default/
# 3. Pick the best variant
python characters/scripts/pipeline.py select-reference --character zara --variant 3

# 4. Generate all post-reference images (path avatars, gallery, special)
python characters/scripts/pipeline.py post-reference --character zara

# 5. Deploy to local DB (codegen + seed SQL + upload images)
python characters/scripts/pipeline.py deploy --character zara
```

## Remote Deploy

```bash
# Full deploy: migrations + seed data
./scripts/deploy_remote.sh

# Character data only (most common)
./scripts/deploy_remote.sh --seed-only

# Preview without making changes
./scripts/deploy_remote.sh --dry-run
```

The script auto-derives `DATABASE_URL` from `SUPABASE_URL` + `SUPABASE_DATABASE_PASSWORD` in `.env`.

## Gallery Management

```bash
# Fix gallery unlock levels (per-image sequential progression)
python characters/scripts/fix_gallery_levels.py

# Regenerate gallery_photo_levels SQL
python characters/scripts/seed_gallery_photo_levels.py > supabase/seed_gallery_photo_levels.sql

# Web UI for curating gallery images + Character Studio
python characters/scripts/gallery_manager.py
# Opens at http://localhost:8090
```

## Supabase Operations

```bash
# Push migrations to remote
supabase db push

# Reset local database (apply migrations + seed)
supabase db reset

# Deploy edge functions (ALWAYS use --no-verify-jwt)
supabase functions deploy chat-stream --no-verify-jwt
supabase functions deploy consolidate-memories --no-verify-jwt
supabase functions deploy deliver-photos --no-verify-jwt
supabase functions deploy extract-memories --no-verify-jwt
supabase functions deploy generate-diary-entry --no-verify-jwt
supabase functions deploy generate-guidance --no-verify-jwt
supabase functions deploy get-music-opinion --no-verify-jwt
supabase functions deploy scheduled-messages --no-verify-jwt
supabase functions deploy widget-content --no-verify-jwt
```

## Directory Structure

```
persona-characters/
├── characters/
│   ├── _shared/              # Shared config (categories, styles, level curve, concepts)
│   ├── scripts/              # Python pipeline scripts
│   └── aria/, luna/, ...     # 16 character directories
├── scripts/
│   └── deploy_remote.sh      # Remote deploy (migrations + seed)
├── supabase/
│   ├── config.toml
│   ├── migrations/           # 80 SQL migrations
│   ├── functions/            # 14 edge functions + _shared
│   ├── seed.sql              # Generated seed data
│   ├── seed_gallery_photo_levels.sql  # Generated gallery levels
│   └── snippets/
├── docs/                     # Design docs & references
├── requirements.txt
├── .env.example
└── README.md
```

## Gallery System

Each character has a unified gallery (`gallery_manifest.json`) with images organized by tier but each having an individual unlock level:

- **First 3 images** unlock at level 1 (free)
- **Remaining images** unlock sequentially: Lv 5, 8, 11, 14, 17, 20, ...
- **No flirt/friend filtering** — all images shown in one gallery regardless of mode
- Tiers (tier1–tier4) exist for backend content_tier gating only

## Generated Output

| Script | Output |
|--------|--------|
| `generate_seed_sql.py` | `supabase/seed.sql` |
| `seed_gallery_photo_levels.py` | `supabase/seed_gallery_photo_levels.sql` |
| `fix_gallery_levels.py` | Updates `gallery_manifest.json` in-place |
| `generate_images.py` | `characters/<id>/images/` |
| `generate_gallery.py` | `characters/<id>/images/gallery/` |
| `generate_avatars.py` | `characters/<id>/images/avatars/` |
