#!/usr/bin/env python3
"""Generate SQL INSERT for gallery_photo_levels from gallery_manifest.json files.

Uses per-image unlock_level from the manifest. The flirt_only column is always
set to false (flirt filtering has been removed).
"""

import json
import sys
from pathlib import Path

CHARACTERS_DIR = Path(__file__).resolve().parent.parent


def iter_images(manifest):
    """Yield images from flat or legacy tier format."""
    if "images" in manifest:
        yield from manifest["images"]
    else:
        gallery = manifest.get("gallery", {})
        for tier_key in ["tier1", "tier2", "tier3", "tier4", "tier5"]:
            tier_data = gallery.get(tier_key, {})
            yield from tier_data.get("images", [])


def main():
    rows = []
    for char_dir in sorted(CHARACTERS_DIR.iterdir()):
        if not char_dir.is_dir() or char_dir.name.startswith(("_", ".")):
            continue
        if char_dir.name in ("scripts", "output"):
            continue
        manifest_path = char_dir / "gallery_manifest.json"
        if not manifest_path.exists():
            continue

        character_id = char_dir.name
        manifest = json.loads(manifest_path.read_text())

        for img in iter_images(manifest):
            image_id = img["id"]
            alt = img.get("alt", "").replace("'", "''")
            unlock_level = img.get("unlock_level", 1)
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
