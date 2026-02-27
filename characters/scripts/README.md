# Character Pipeline

Scripts for creating, validating, and generating all character assets.

## Quick Start

```bash
# Validate all character data
python characters/scripts/pipeline.py validate

# Regenerate Dart models + SQL seed from JSON
python characters/scripts/pipeline.py sync --phases validate codegen

# Create a new character (uses Claude API)
python characters/scripts/pipeline.py create --name "Iris" --concept "forensic botanist" --phases all
```

## Pipeline Phases

| Phase | What it does | Script |
|-------|-------------|--------|
| **validate** | Checks all character JSON files for completeness | `generate_text.py validate` |
| **codegen** | Generates `supabase/seed.sql` + 4 Dart model files | `generate_seed_sql.py` + `generate_dart.py` |
| **images** | Generates character images via OpenAI/Gemini API | `generate_images.py` |

## Directory Structure

```
characters/
├── _shared/                      # Shared config (source of truth)
│   ├── categories.json           # 6 categories with gradients + parent tags
│   ├── relationship_types.json   # 3 types with colors + image_tint directives
│   ├── image_types.json          # Image dimensions and purposes
│   ├── style_directive.json      # Art style (Pixar-inspired 3D)
│   ├── neutral_photos.json       # Universal photo templates
│   ├── character_order.json      # Sort order for seed
│   ├── level_curve.json          # XP curve
│   └── pet_pool.json             # Pet randomization pool
├── <character_id>/               # Per-character data
│   ├── profile.json              # Name, age, categories, tags, colors, pet
│   ├── visual_dna.json           # Physical appearance for image generation
│   ├── system_prompt.txt         # V1 system prompt (fallback)
│   ├── backstory.txt             # Character backstory
│   ├── scenarios.json            # Opening scenarios
│   ├── knowledge_facts.json      # Facts injected into prompt at runtime
│   ├── gallery_manifest.json     # Gallery images per relationship path × tier
│   ├── chat_photos_manifest.json # Spontaneous chat photos (pet, selfie, neutral)
│   └── milestones/
│       ├── romance.json          # Milestones for romantic path
│       ├── friendship.json       # Milestones for friend path
│       └── mentor.json           # Milestones for mentor path
├── output/                       # Generated images (gitignored)
│   ├── avatar_target/            # Reference avatars for consistency
│   ├── avatars/                  # Path-specific avatars
│   ├── gallery/                  # Gallery images per character
│   ├── persona-images/           # Default/hi-res avatars
│   └── profile_headers/          # Profile header images
└── scripts/                      # This directory
    ├── README.md                 # You are here
    ├── pipeline.py               # Main entry point (orchestrator)
    ├── generate_text.py          # Validate data / create character via Claude API
    ├── generate_seed_sql.py      # JSON → supabase/seed.sql
    ├── generate_dart.py          # JSON → lib/data/models/character_*.dart
    ├── generate_images.py        # Generate images (avatars, gallery, etc.)
    ├── generate_gallery.py       # Gallery images with avatar reference (Gemini)
    ├── generate_avatars.py       # Path-specific avatars (romantic/friend/mentor)
    ├── generate_profile_headers.py # Profile header images
    ├── batch_generate_gallery.py # Batch gallery across all characters
    ├── upload_character_images.dart # Upload to Supabase Storage
    ├── extract_existing_data.py  # Migration tool (legacy → JSON)
    ├── fix_gallery_images.py     # JPG → PNG conversion utility
    └── experimental/             # Research scripts
        ├── style_experiment.py
        └── style_experiment_gemini.py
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
# 4. Regenerate code
python characters/scripts/pipeline.py sync --phases validate codegen

# 5. Upload images to Supabase
dart run characters/scripts/upload_character_images.dart \
  --url $SUPABASE_URL --key $SUPABASE_SERVICE_ROLE_KEY
```

### Option B: Manual

```bash
# 1. Create directory
mkdir -p characters/iris/milestones

# 2. Create required files (copy from existing character as template):
#    profile.json, visual_dna.json, system_prompt.txt, backstory.txt,
#    scenarios.json, knowledge_facts.json, gallery_manifest.json,
#    chat_photos_manifest.json, milestones/{romance,friendship,mentor}.json

# 3. Validate
python characters/scripts/generate_text.py validate --characters iris

# 4. Generate milestones (optional, uses Claude API)
python characters/scripts/generate_text.py generate-milestones --character iris

# 5. Regenerate all code
python characters/scripts/pipeline.py sync --phases validate codegen

# 6. Generate images
python characters/scripts/generate_images.py --characters iris --types avatar_default avatar_hires

# 7. Upload
dart run characters/scripts/upload_character_images.dart \
  --url $SUPABASE_URL --key $SUPABASE_SERVICE_ROLE_KEY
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
python characters/scripts/generate_gallery.py --characters sofia --paths romance --tiers tier1

# Step 4: Generate path-specific avatars (romantic/friend/mentor)
python characters/scripts/generate_avatars.py sofia

# Dry run (preview prompts without API calls)
python characters/scripts/generate_images.py --characters sofia --types avatar_default --dry-run
```

## Generated Output Files

| Script | Output |
|--------|--------|
| `generate_seed_sql.py` | `supabase/seed.sql` |
| `generate_dart.py` | `lib/data/models/character_data.dart` |
| `generate_dart.py` | `lib/data/models/character_stories.dart` |
| `generate_dart.py` | `lib/data/models/character_milestones.dart` |
| `generate_dart.py` | `lib/data/models/character_gallery.dart` |
| `generate_images.py` | `characters/output/persona-images/` |
| `generate_gallery.py` | `characters/output/gallery/` |
| `generate_avatars.py` | `characters/output/avatars/` |
| `generate_profile_headers.py` | `characters/output/profile_headers/` |

## Data Flow

```
characters/*.json  (source of truth)
       │
       ├──→ generate_dart.py     ──→  lib/data/models/character_*.dart  (Flutter app)
       ├──→ generate_seed_sql.py ──→  supabase/seed.sql                (database)
       ├──→ generate_images.py   ──→  characters/output/               (local images)
       └──→ upload_images.dart   ──→  Supabase Storage                 (production)
```
