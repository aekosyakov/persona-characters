# Character Pipeline

Scripts for creating, validating, and generating all character assets.

## Quick Start

```bash
# Validate all character data
python characters/scripts/pipeline.py validate

# Regenerate SQL seed from JSON
python characters/scripts/pipeline.py sync --phases validate codegen

# Create a new character (uses Claude API)
python characters/scripts/pipeline.py create --name "Iris" --concept "forensic botanist" --phases all
```

## Pipeline Phases

| Phase | What it does | Script |
|-------|-------------|--------|
| **validate** | Checks all character JSON files for completeness | `generate_text.py validate` |
| **v2data** | Generates V2 structured data via Claude API | `generate_text.py generate-v2` |
| **taste-profile** | Generates taste profile (interests, favorites, colors) | `generate_text.py generate-taste-profile` |
| **codegen** | Generates `supabase/seed.sql` | `generate_seed_sql.py` |
| **avatars** | Generates 5 avatar candidates via Gemini | `generate_images.py` |

## Directory Structure

```
characters/
├── _shared/                      # Shared config (source of truth)
│   ├── categories.json           # 5 vibe categories (flirt, deep, warm, featured, new)
│   ├── relationship_types.json   # Relationship type config
│   ├── image_types.json          # Image dimensions and purposes
│   ├── style_directive.json      # Art style (Pixar-inspired 3D)
│   ├── neutral_photos.json       # Universal photo templates
│   ├── character_order.json      # Sort order for seed
│   ├── level_curve.json          # XP curve
│   ├── professions_pool.json     # Profession randomization pool
│   └── pet_pool.json             # Pet randomization pool
├── <character_id>/               # Per-character data (16 characters)
│   ├── profile.json              # Name, age, categories, tags, colors, pet
│   ├── visual_dna.json           # Physical appearance for image generation
│   ├── system_prompt.txt         # LLM system prompt (or composed from v2_data.json)
│   ├── v2_data.json              # V2 structured data (personality, dna, prompt fragments)
│   ├── taste_profile.json        # Cultural DNA — interests, favorites, personality bars, colors
│   ├── backstory.txt             # Character backstory
│   ├── scenarios.json            # Opening scenarios
│   ├── knowledge_facts.json      # Facts injected into prompt at runtime
│   ├── gallery_manifest.json     # Unified gallery — per-image unlock levels, no flirt filter
│   ├── chat_photos_manifest.json # Spontaneous chat photos (pet, selfie, neutral)
│   └── milestones/
│       ├── flirt.json            # Milestones for flirt path
│       └── friendship.json       # Milestones for friend path
└── scripts/                      # This directory
    ├── README.md                 # You are here
    ├── pipeline.py               # Main entry point (orchestrator)
    ├── generate_text.py          # Validate data / create character via Claude API
    ├── generate_seed_sql.py      # JSON → supabase/seed.sql
    ├── generate_images.py        # Generate images (avatars, gallery, etc.)
    ├── generate_gallery.py       # Gallery images with avatar reference (Gemini)
    ├── generate_avatars.py       # Path-specific avatars
    ├── generate_special_images.py # Special images (paywall, level-up, events)
    ├── generate_profile_headers.py # Profile header images
    ├── gallery_manager.py        # Web UI for gallery curation + Character Studio (port 8090)
    ├── concept_manager.py        # Manage saved concept variations (list, favorite, edit)
    ├── batch_generate_gallery.py # Batch gallery across all characters
    ├── seed_gallery_photo_levels.py # gallery_manifest → seed_gallery_photo_levels.sql
    ├── fix_gallery_levels.py     # Assign per-image sequential unlock levels
    ├── update_milestone_unlocks.py # Add feature unlock tags to milestone JSONs
    ├── remove_character.py       # Remove a character from the pipeline
    ├── translate_content.py      # Translate character content to other languages
    ├── validate_character.py     # Validate character data files
    ├── add_gallery_images.py     # Add images to gallery manifest
    ├── flatten_gallery.py        # Flatten gallery structure
    ├── extract_existing_data.py  # Migration tool (legacy → JSON)
    └── fix_gallery_images.py     # JPG → PNG conversion utility
```

## Gallery System

Each character has a unified `gallery_manifest.json` with images across tiers:

- **Tiers** (tier1–tier4) group images for backend content_tier gating
- **Per-image unlock levels** — each image has its own `unlock_level`
- **No flirt filtering** — all images (friendship + romance) shown in one gallery
- Run `fix_gallery_levels.py` to assign sequential levels: first 3 free (Lv 1), then Lv 5, 8, 11, 14, ...

```bash
# Fix levels after adding/removing images
python characters/scripts/fix_gallery_levels.py

# Regenerate DB seed
python characters/scripts/seed_gallery_photo_levels.py > supabase/seed_gallery_photo_levels.sql
```

## How to Add a New Character

### Option A: Automated (via Claude API)

```bash
# 1. Generate character files from a concept
python characters/scripts/pipeline.py create \
  --name "Iris" \
  --concept "forensic botanist who solves crimes through plant evidence" \
  --phases all

# 2. Review generated files in characters/iris/
# 3. Edit profile.json to set categories, tags, colors
# 4. Regenerate SQL
python characters/scripts/pipeline.py sync --phases validate codegen

# 5. Deploy to remote
./scripts/deploy_remote.sh --seed-only
```

### Option B: Manual

```bash
# 1. Create directory
mkdir -p characters/iris/milestones

# 2. Create required files (copy from existing character as template):
#    profile.json, visual_dna.json, system_prompt.txt, backstory.txt,
#    scenarios.json, knowledge_facts.json, gallery_manifest.json,
#    chat_photos_manifest.json, milestones/{flirt,friendship}.json

# 3. Validate
python characters/scripts/generate_text.py validate --characters iris

# 4. Generate milestones (optional, uses Claude API)
python characters/scripts/generate_text.py generate-milestones --character iris

# 5. Regenerate SQL
python characters/scripts/pipeline.py sync --phases validate codegen

# 6. Generate images
python characters/scripts/generate_images.py --characters iris --types avatar_default avatar_hires

# 7. Deploy to remote
./scripts/deploy_remote.sh --seed-only
```

## Image Generation Flow

The image pipeline uses a reference-based approach for face consistency:

1. **Generate 5 avatar candidates** (no reference, from visual_dna only)
2. **Pick the best** → becomes `reference.png`
3. **Generate gallery + path avatars** using reference for face consistency
4. **Profile headers** = first 3 gallery images (no separate generation needed)

```bash
# Step 1: Generate 5 avatar candidates
python characters/scripts/generate_images.py --characters sofia --types avatar_default --variations 5

# Step 2: Review candidates in characters/sofia/images/avatar_default/
#          Pick the best variant (e.g. v3) and set as reference:
python characters/scripts/pipeline.py select-reference --character sofia --variant 3

# Step 3: Generate gallery images (uses reference.png for face consistency)
python characters/scripts/generate_gallery.py --characters sofia --tiers tier1

# Step 4: Generate path-specific avatars
python characters/scripts/generate_avatars.py sofia

# Dry run (preview prompts without API calls)
python characters/scripts/generate_images.py --characters sofia --types avatar_default --dry-run
```

## Generated Output Files

| Script | Output |
|--------|--------|
| `generate_seed_sql.py` | `supabase/seed.sql` |
| `seed_gallery_photo_levels.py` | `supabase/seed_gallery_photo_levels.sql` |
| `fix_gallery_levels.py` | Updates `gallery_manifest.json` in-place |
| `generate_images.py` | `characters/<id>/images/` |
| `generate_gallery.py` | `characters/<id>/images/gallery/` |
| `generate_avatars.py` | `characters/<id>/images/avatars/` |

## Data Flow

```
characters/*.json  (source of truth)
       │
       ├──→ generate_seed_sql.py ──→  supabase/seed.sql                (database)
       ├──→ seed_gallery_photo_levels.py ──→  supabase/seed_gallery_photo_levels.sql
       ├──→ generate_images.py   ──→  characters/<id>/images/          (local images)
       └──→ deploy_remote.sh     ──→  psql → remote Supabase           (production)
```
