#!/usr/bin/env python3
"""Generate SQL INSERT for gallery_photo_levels from gallery_manifest.json files.

Uses per-image unlock_level from the manifest. The flirt_only column is always
set to false (flirt filtering has been removed).
"""

import json
import sys
from pathlib import Path

CHARACTERS_DIR = Path(__file__).resolve().parent.parent
# All deployed characters (auto-discover from gallery_manifest.json)
DEPLOYED = None  # None = include all characters with gallery_manifest.json


def main():
    rows = []
    for char_dir in sorted(CHARACTERS_DIR.iterdir()):
        if not char_dir.is_dir() or char_dir.name.startswith(("_", ".")):
            continue
        if char_dir.name in ("scripts", "output"):
            continue
        if DEPLOYED is not None and char_dir.name not in DEPLOYED:
            continue
        manifest_path = char_dir / "gallery_manifest.json"
        if not manifest_path.exists():
            continue

        character_id = char_dir.name
        manifest = json.loads(manifest_path.read_text())

        # Unified gallery format: {"gallery": {tier: {images}}}
        gallery = manifest.get("gallery", {})
        for tier_key, tier_data in gallery.items():
            tier_unlock = tier_data.get("unlock_level", 1)
            for img in tier_data.get("images", []):
                image_id = img["id"]
                alt = img.get("alt", "").replace("'", "''")
                # Use per-image unlock_level, fall back to tier level
                unlock_level = img.get("unlock_level", tier_unlock)
                rows.append(
                    f"  ('{character_id}', '{image_id}', "
                    f"{unlock_level}, '{alt}', false)"
                )

    print("-- Auto-generated from gallery_manifest.json files")
    print("-- Run: python characters/scripts/seed_gallery_photo_levels.py > supabase/seed_gallery_photo_levels.sql")
    print()
    print("INSERT INTO public.gallery_photo_levels (character_id, image_id, unlock_level, delivery_message, flirt_only)")
    print("VALUES")
    print(",\n".join(rows))
    print("ON CONFLICT (character_id, image_id) DO UPDATE SET")
    print("  unlock_level = EXCLUDED.unlock_level,")
    print("  delivery_message = EXCLUDED.delivery_message,")
    print("  flirt_only = EXCLUDED.flirt_only;")

    print(f"\n-- Total: {len(rows)} images", file=sys.stderr)


if __name__ == "__main__":
    main()
