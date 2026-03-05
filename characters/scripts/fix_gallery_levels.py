#!/usr/bin/env python3
"""Fix gallery manifest unlock levels: assign per-image sequential levels.

First 3 images are free (level 1), then each subsequent image unlocks at
level 5, 8, 11, 14, 17, 20, ... (step of 3).

Usage:
    python characters/scripts/fix_gallery_levels.py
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


def fix_manifest(manifest_path: Path) -> int:
    manifest = json.loads(manifest_path.read_text())

    # Support both flat and legacy tier formats
    if "images" in manifest:
        images = manifest["images"]
    else:
        gallery = manifest.get("gallery", {})
        images = []
        for tier_key in ["tier1", "tier2", "tier3", "tier4", "tier5"]:
            tier_data = gallery.get(tier_key)
            if not tier_data:
                continue
            for img in tier_data.get("images", []):
                images.append(img)
        # Flatten while we're at it
        manifest = {"images": images}

    if not images:
        return 0

    for i, img in enumerate(images):
        img["unlock_level"] = compute_level(i)
        img.pop("flirt_only", None)

    manifest_path.write_text(
        json.dumps(manifest, indent=2, ensure_ascii=False) + "\n"
    )
    return len(images)


def main():
    total = 0
    for char_dir in sorted(CHARACTERS_DIR.iterdir()):
        if not char_dir.is_dir() or char_dir.name.startswith(("_", ".")):
            continue
        if char_dir.name in ("scripts", "output"):
            continue
        manifest_path = char_dir / "gallery_manifest.json"
        if not manifest_path.exists():
            continue

        count = fix_manifest(manifest_path)
        print(f"  {char_dir.name}: {count} images")
        total += count

    print(f"\nTotal: {total} images", file=sys.stderr)


if __name__ == "__main__":
    main()
