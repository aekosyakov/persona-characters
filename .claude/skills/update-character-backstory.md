---
description: Update a character's backstory/identity. Use when asked to change a character's origin, current city, nationality, heritage, or core backstory facts. Triggers include "update backstory", "change character's story", "move character to", "change nationality", "update Nadia", etc.
---

# Update Character Backstory

When a character's core identity/backstory changes, ALL of these files must be updated. The source of truth is `v2_data.json`.

## Files to update (in order)

### 1. Source of truth — update FIRST
- `characters/{id}/v2_data.json` — backstory_data, canon, system_prompt_fragments, knowledge, life_details, visual_identity

### 2. Derivative text files
- `characters/{id}/backstory_seed.txt` — short backstory paragraph (used for DB `backstory` column shown on character page)
- `characters/{id}/backstory.txt` — longer backstory narrative

### 3. Conversation data
- `characters/{id}/scenarios_seed.json` — opening messages in scenarios (food references, city references, family references)
- `characters/{id}/text/level_hints.json` — level-up hint text (city/cultural references)

### 4. Milestones (behavior at levels)
- `characters/{id}/milestones/friendship.json`
- `characters/{id}/milestones/flirt.json`
- `characters/{id}/milestones/legacy_flat.json`

### 5. Visual/Gallery
- `characters/{id}/gallery_manifest.json` — alt text descriptions (city names, cultural references, food, language)
- `characters/{id}/visual_dna.json` — ethnicity, age, hair/skin description, scene settings

### 6. Profile
- `characters/{id}/profile.json` — occupation, pet info if changed

## After updating files

```bash
# 1. Validate consistency
python characters/scripts/validate_character.py {id}

# 2. Regenerate seed SQL
python characters/scripts/generate_seed_sql.py

# 3. Regenerate gallery photo levels
python characters/scripts/fix_gallery_levels.py
python characters/scripts/seed_gallery_photo_levels.py > supabase/seed_gallery_photo_levels.sql

# 4. Search for ANY remaining old terms
# grep -ri "OLD_CITY\|OLD_NATIONALITY\|OLD_FOOD" characters/{id}/

# 5. Deploy
./scripts/deploy_remote.sh --seed-only
```

## Common mistakes
- Updating v2_data.json but forgetting backstory_seed.txt (this feeds the DB `backstory` column shown in the app)
- Forgetting gallery_manifest.json alt texts (shown to users under photos)
- Forgetting milestones (controls how AI behaves at different trust levels)
- Not running validate_character.py after changes
