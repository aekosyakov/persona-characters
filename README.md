# Persona Characters

Character creation pipeline and Supabase backend for the Persona AI app. This repo manages:

- **21 AI characters** — profiles, backstories, scenarios, milestones, gallery manifests
- **Image generation** — avatars, gallery images, special images (via Gemini/OpenAI APIs)
- **Code generation** — Dart model files for the Flutter app + SQL seed for Supabase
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

### Regenerate code (SQL + Dart) from JSON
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

# 5. Deploy (codegen + seed SQL + upload images)
python characters/scripts/pipeline.py deploy --character zara

# 6. Copy generated Dart files to the Flutter app
python characters/scripts/pipeline.py deploy-to-app --app-path ../persona_ai
```

### Deploy Dart files to Flutter app
```bash
python characters/scripts/pipeline.py deploy-to-app --app-path ../persona_ai
```

This copies the 4 generated Dart model files to `{app-path}/lib/data/models/`:
- `character_data.dart`
- `character_gallery.dart`
- `character_stories.dart`
- `character_milestones.dart`

## Supabase Operations

```bash
# Push migrations
supabase db push

# Reset local database (apply migrations + seed)
supabase db reset

# Deploy edge functions (ALWAYS use --no-verify-jwt)
supabase functions deploy chat-stream --no-verify-jwt
supabase functions deploy extract-memories --no-verify-jwt
supabase functions deploy generate-diary-entry --no-verify-jwt
supabase functions deploy generate-guidance --no-verify-jwt
supabase functions deploy scheduled-messages --no-verify-jwt
```

## Directory Structure

```
persona-characters/
├── characters/
│   ├── _shared/              # Shared config (categories, styles, level curve)
│   ├── scripts/              # Python pipeline scripts
│   ├── sofia/, maya/, ...    # 21 character directories
│   └── output/               # Generated images (gitignored)
├── supabase/
│   ├── config.toml
│   ├── migrations/           # 35 SQL migrations
│   ├── functions/            # 5 edge functions + _shared
│   ├── seed.sql              # Generated seed data
│   └── snippets/
├── docs/                     # Character & backend documentation
├── output/
│   └── dart/                 # Generated Dart files (deploy-to-app reads from here)
├── requirements.txt
├── .env.example
└── README.md
```

## Generated Output

| Script | Output |
|--------|--------|
| `generate_seed_sql.py` | `supabase/seed.sql` |
| `generate_dart.py` | `output/dart/character_*.dart` (4 files) |
| `generate_images.py` | `characters/<id>/images/` |
| `generate_gallery.py` | `characters/<id>/images/gallery/` |
| `generate_avatars.py` | `characters/<id>/images/avatars/` |
