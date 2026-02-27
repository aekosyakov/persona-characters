#!/usr/bin/env python3
"""
Batch gallery image generator — iterates through all characters' gallery_manifest.json
and calls generate_images.py for each specific image.

Usage:
    python scripts/batch_generate_gallery.py                    # all characters
    python scripts/batch_generate_gallery.py --characters sofia  # one character
    python scripts/batch_generate_gallery.py --dry-run           # preview only
    python scripts/batch_generate_gallery.py --paths romance     # one path only
    python scripts/batch_generate_gallery.py --tiers tier1 tier2 # specific tiers
"""

import argparse
import json
import subprocess
import sys
import time
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = SCRIPT_DIR.parent.parent
CHARACTERS_DIR = PROJECT_ROOT / "characters"
GENERATE_SCRIPT = SCRIPT_DIR / "generate_images.py"

PATHS = ["romance", "friendship", "mentor"]
TIERS = ["tier1", "tier2", "tier3", "tier4"]


def discover_manifests(char_ids=None):
    """Find all gallery_manifest.json files and return structured data."""
    manifests = {}
    for manifest_path in sorted(CHARACTERS_DIR.glob("*/gallery_manifest.json")):
        char_id = manifest_path.parent.name
        if char_id.startswith("_"):
            continue
        if char_ids and char_id not in char_ids:
            continue
        with open(manifest_path) as f:
            manifests[char_id] = json.load(f)
    return manifests


def count_images(manifests, paths, tiers):
    """Count total images to generate."""
    total = 0
    for char_id, manifest in manifests.items():
        for path in paths:
            path_data = manifest.get(path, {})
            for tier in tiers:
                tier_data = path_data.get(tier, {})
                images = tier_data.get("images", [])
                total += len(images)
    return total


def main():
    parser = argparse.ArgumentParser(description="Batch gallery image generator")
    parser.add_argument("--characters", nargs="+", default=None,
                        help="Characters to generate (default: all)")
    parser.add_argument("--paths", nargs="+", default=PATHS,
                        choices=PATHS, help="Relationship paths (default: all)")
    parser.add_argument("--tiers", nargs="+", default=TIERS,
                        choices=TIERS, help="Tiers to generate (default: all)")
    parser.add_argument("--provider", default="openai",
                        choices=["openai", "gemini"],
                        help="Image generation provider (default: openai)")
    parser.add_argument("--quality", default="high",
                        choices=["auto", "high", "medium", "low"])
    parser.add_argument("--dry-run", action="store_true",
                        help="Preview prompts without generating")
    parser.add_argument("--delay", type=float, default=2.0,
                        help="Delay between API calls (seconds)")
    parser.add_argument("--reference-dir", default=None,
                        help="Directory with reference avatars ({char_id}.png) for face consistency")
    args = parser.parse_args()

    manifests = discover_manifests(args.characters)
    if not manifests:
        print("No gallery manifests found.")
        sys.exit(1)

    total = count_images(manifests, args.paths, args.tiers)
    generated = 0
    failed = 0

    print()
    print("Gallery Batch Generator")
    print("=" * 55)
    print(f"  Provider:    {args.provider}")
    print(f"  Characters:  {', '.join(manifests.keys())}")
    print(f"  Paths:       {', '.join(args.paths)}")
    print(f"  Tiers:       {', '.join(args.tiers)}")
    print(f"  Quality:     {args.quality}")
    print(f"  Total:       {total} images")
    if args.dry_run:
        print("  Mode:        DRY RUN")
    print("=" * 55)

    for char_id, manifest in manifests.items():
        print(f"\n{'='*55}")
        print(f"  {char_id.upper()}")
        print(f"{'='*55}")

        for path in args.paths:
            path_data = manifest.get(path, {})
            for tier in args.tiers:
                tier_data = path_data.get(tier, {})
                images = tier_data.get("images", [])

                for idx, img in enumerate(images):
                    generated += 1
                    tag = f"[{generated}/{total}] {char_id}/{path}/{tier}/{img['id']}"
                    print(f"\n  {tag}")

                    # Each image gets its own temp output dir to avoid collisions
                    tmp_output = str(CHARACTERS_DIR / "output" / "_tmp_gallery")
                    cmd = [
                        sys.executable, str(GENERATE_SCRIPT),
                        "--characters", char_id,
                        "--types", "gallery_manifest",
                        "--provider", args.provider,
                        "--gallery-path", path,
                        "--gallery-tier", tier,
                        "--gallery-image-index", str(idx),
                        "--variations", "1",
                        "--quality", args.quality,
                        "--delay", str(args.delay),
                        "--output", tmp_output,
                    ]
                    if args.dry_run:
                        cmd.append("--dry-run")
                    if args.reference_dir:
                        cmd.extend(["--reference-dir", args.reference_dir])

                    result = subprocess.run(cmd, capture_output=True, text=True, timeout=180)

                    if result.returncode != 0:
                        failed += 1
                        print(f"    FAILED: {result.stderr.strip()[-200:]}")
                    else:
                        if not args.dry_run:
                            # Rename output files to use manifest image ID
                            src_dir = Path(tmp_output) / char_id / "gallery_manifest"
                            final_dir = CHARACTERS_DIR / char_id / "images" / "gallery" / path / tier
                            final_dir.mkdir(parents=True, exist_ok=True)

                            for src_file in src_dir.glob("v1_*"):
                                if src_file.suffix == ".png":
                                    if "original" in src_file.name:
                                        dst_name = f"{img['id']}_original.png"
                                    else:
                                        dst_name = f"{img['id']}.png"
                                elif src_file.suffix == ".txt":
                                    dst_name = f"{img['id']}_prompt.txt"
                                else:
                                    dst_name = f"{img['id']}{src_file.suffix}"
                                src_file.rename(final_dir / dst_name)

                            # Clean temp dir
                            import shutil
                            shutil.rmtree(tmp_output, ignore_errors=True)

                        # Extract the done line or prompt
                        for line in result.stdout.split("\n"):
                            if "done" in line and "KB" in line:
                                print(f"    {line.strip()}")
                                break
                            elif "Prompt:" in line:
                                prompt_line = line.strip()
                                if len(prompt_line) > 120:
                                    prompt_line = prompt_line[:120] + "..."
                                print(f"    {prompt_line}")
                                break

    print()
    print("=" * 55)
    print("Batch Summary")
    print("=" * 55)
    print(f"  Total:     {total}")
    print(f"  Generated: {generated - failed}")
    print(f"  Failed:    {failed}")
    print()


if __name__ == "__main__":
    main()
