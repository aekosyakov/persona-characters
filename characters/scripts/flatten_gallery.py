#!/usr/bin/env python3
"""
Flatten gallery_manifest.json: remove tier structure, make flat images list.

Before: {"gallery": {"tier1": {"images": [...]}, "tier2": {"images": [...]}}}
After:  {"images": [...]}

Preserves image order (tier1 first, then tier2, etc). Removes tier unlock_level keys.
Recalculates per-image unlock_levels.

Usage:
    python characters/scripts/flatten_gallery.py          # all characters
    python characters/scripts/flatten_gallery.py nadia    # one character
"""

import json
import sys
from pathlib import Path

CHARACTERS_DIR = Path(__file__).resolve().parent.parent

FREE_COUNT = 3
START_LEVEL = 5
STEP = 3


def compute_level(index: int) -> int:
    if index < FREE_COUNT:
        return 1
    return START_LEVEL + (index - FREE_COUNT) * STEP


def flatten_manifest(manifest_path: Path) -> int:
    manifest = json.loads(manifest_path.read_text())

    # Already flat?
    if "images" in manifest and "gallery" not in manifest:
        images = manifest["images"]
    else:
        gallery = manifest.get("gallery", {})
        images = []
        for tier_key in ["tier1", "tier2", "tier3", "tier4", "tier5"]:
            tier_data = gallery.get(tier_key)
            if not tier_data:
                continue
            for img in tier_data.get("images", []):
                img.pop("flirt_only", None)
                images.append(img)

    # Recalculate unlock levels
    for i, img in enumerate(images):
        img["unlock_level"] = compute_level(i)

    # Write flat structure
    new_manifest = {"images": images}
    manifest_path.write_text(
        json.dumps(new_manifest, indent=2, ensure_ascii=False) + "\n"
    )
    return len(images)


def main():
    char_filter = sys.argv[1:] if len(sys.argv) > 1 else None
    total = 0

    for char_dir in sorted(CHARACTERS_DIR.iterdir()):
        if not char_dir.is_dir() or char_dir.name.startswith(("_", ".")):
            continue
        if char_dir.name in ("scripts", "output"):
            continue
        if char_filter and char_dir.name not in char_filter:
            continue
        manifest_path = char_dir / "gallery_manifest.json"
        if not manifest_path.exists():
            continue

        count = flatten_manifest(manifest_path)
        print(f"  {char_dir.name}: {count} images")
        total += count

    print(f"\nTotal: {total} images")


if __name__ == "__main__":
    main()
