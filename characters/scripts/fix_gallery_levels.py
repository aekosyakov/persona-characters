#!/usr/bin/env python3
"""Fix gallery manifest unlock levels: assign per-image sequential levels, remove flirt_only.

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
    gallery = manifest.get("gallery", {})

    tier_keys = ["tier1", "tier2", "tier3", "tier4", "tier5"]

    # Collect all images in tier order
    all_images: list[tuple[str, dict]] = []
    for tier_key in tier_keys:
        tier_data = gallery.get(tier_key)
        if not tier_data:
            continue
        for img in tier_data.get("images", []):
            all_images.append((tier_key, img))

    if not all_images:
        return 0

    # Assign per-image unlock levels and remove flirt_only
    for i, (_tier_key, img) in enumerate(all_images):
        img["unlock_level"] = compute_level(i)
        img.pop("flirt_only", None)

    # Update tier unlock_level to match its first image
    for tier_key in tier_keys:
        tier_data = gallery.get(tier_key)
        if not tier_data or not tier_data.get("images"):
            continue
        tier_data["unlock_level"] = tier_data["images"][0]["unlock_level"]

    manifest_path.write_text(
        json.dumps(manifest, indent=2, ensure_ascii=False) + "\n"
    )
    return len(all_images)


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
