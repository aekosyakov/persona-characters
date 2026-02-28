# Gallery Manager

Local web UI for curating character gallery images before deploying to Supabase.

## Quick Start

```bash
cd /Users/alexk/Developer/persona-characters
python characters/scripts/gallery_manager.py
# → opens http://localhost:8090
```

## How It Works

The gallery manager operates on **local files only**. It reads images from `characters/{id}/images/gallery/` and manifests from `characters/{id}/gallery_manifest.json`. All changes are local — nothing touches Supabase until you explicitly deploy.

### Image Source: Local Disk (not Supabase)

This is intentional. The gallery manager is a **pre-deploy curation tool** in the pipeline:

```
Generate images → Curate with gallery manager → Deploy to Supabase
```

Why local-first:
- Fast — no network latency, instant image loading
- Safe — changes are reversible (git checkout to undo)
- Offline — works without Supabase connection
- Simple — no auth tokens or API calls needed

## Workflow

### 1. New Character (full pipeline)

```bash
# Generate all text content
python characters/scripts/generate_text.py generate --name "Luna" --concept "Astronomy PhD Student" --force
python characters/scripts/generate_text.py generate-milestones --character luna
python characters/scripts/generate_text.py generate-v2 --character luna
python characters/scripts/generate_text.py generate-level-hints --characters luna

# Validate + generate seed SQL
python characters/scripts/pipeline.py sync --characters luna --phases validate codegen

# Generate avatar candidates (Gemini)
python characters/scripts/pipeline.py sync --characters luna --phases avatars

# Pick reference image
python characters/scripts/pipeline.py select-reference --character luna --variant 3

# Generate all images (path avatars + gallery)
python characters/scripts/pipeline.py post-reference --character luna

# ★ CURATE with gallery manager
python characters/scripts/gallery_manager.py
#   - Review all 60 gallery images
#   - Delete bad ones
#   - Reorder within tiers
#   - Assign special images (paywall_sad, level_up_happy, etc.)
#   - Save

# Deploy to Supabase
python characters/scripts/pipeline.py deploy --character luna
```

### 2. Curating Existing Characters

If you want to re-curate a character that's already deployed:

```bash
# Images are already on disk from the original generation
python characters/scripts/gallery_manager.py
# Make changes, save
# Re-deploy to update Supabase
python characters/scripts/pipeline.py deploy --character sofia
```

### 3. Assigning Special Images

Instead of generating special images (paywall_sad, level_up_happy, etc.) separately, pick them from gallery images:

1. Open gallery manager
2. Browse gallery images for the character
3. Click the ★ button on an image
4. Pick a role (paywall_sad, level_up_happy, etc.)
5. The image gets copied to `characters/{id}/images/special/{role}.jpg`
6. On deploy, it's uploaded to the `character-images` bucket

To remove a special image assignment, click "Remove" under the special image.

## UI Guide

### Character Bar (top)
- Shows all characters that have a `gallery_manifest.json`
- Badge shows number of gallery images on disk
- Click to switch between characters

### Special Images Section
- Shows the 5 assignable roles: paywall_sad, level_up_happy, event_diary_unlock, event_memory_unlock, event_anniversary
- Filled slots show the assigned image with a "Remove" button
- Empty slots show "Drop or assign"

### Gallery Grid
- Images grouped by path (romance / friendship / mentor) then by tier (tier1-4)
- Each tier shows unlock level and image count
- Hover over an image to see controls:
  - **#N** — position in the tier
  - **★** — assign as special image
  - **×** — delete image (from manifest + disk)

### Drag & Drop
- Drag images within a tier to reorder
- Changes are reflected immediately but not saved until you click "Save manifest"

### Save Bar
- Appears at the bottom when you have unsaved changes
- "Save manifest" — writes updated `gallery_manifest.json` to disk
- "Discard" — reverts to the last saved state

## File Structure

```
characters/{id}/
├── gallery_manifest.json          # Image metadata, order, unlock levels
├── images/
│   ├── gallery/                   # All gallery JPGs
│   │   ├── {id}_romance_tier1_01.jpg
│   │   ├── {id}_romance_tier1_01.txt  # Generation prompt (optional)
│   │   └── ...
│   ├── special/                   # Special role images (copied from gallery)
│   │   ├── paywall_sad.jpg
│   │   ├── level_up_happy.jpg
│   │   ├── event_diary_unlock.jpg
│   │   ├── event_memory_unlock.jpg
│   │   └── event_anniversary.jpg
│   ├── avatar_default/            # Avatar candidates
│   └── reference.png              # Selected avatar reference
```

## What Gets Deployed

When you run `pipeline.py deploy --character {id}`:

| Local File | Supabase Bucket | Remote Path |
|-----------|----------------|-------------|
| `special/avatar.jpg` | character-images | `{id}/avatar.jpg` |
| `special/chat_avatar.jpg` | character-images | `{id}/chat_avatar.jpg` |
| `special/paywall_sad.jpg` | character-images | `{id}/paywall_sad.jpg` |
| `special/level_up_happy.jpg` | character-images | `{id}/level_up_happy.jpg` |
| `special/event_*.jpg` | character-images | `{id}/event_*.jpg` |
| `avatars/romantic.jpg` | character-images | `{id}/avatars/romantic.jpg` |
| `avatars/friend.jpg` | character-images | `{id}/avatars/friend.jpg` |
| `avatars/mentor.jpg` | character-images | `{id}/avatars/mentor.jpg` |
| `gallery/*.jpg` | character-gallery | `{id}/*.jpg` |

The `gallery_manifest` JSON is also written into the `characters` table via `seed.sql`.
