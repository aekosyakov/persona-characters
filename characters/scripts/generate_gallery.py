#!/usr/bin/env python3
"""
Simple gallery image generator with avatar reference for face consistency.

Output structure (flat, one folder per character):
    output/gallery/{char_id}/avatar.png        (copy of reference)
    output/gallery/{char_id}/{image_id}.png    (generated gallery images)
    output/gallery/{char_id}/{image_id}.txt    (prompt used)

Usage:
    python scripts/generate_gallery.py                                    # all characters, all paths, tier1
    python scripts/generate_gallery.py --characters sofia kai             # specific characters
    python scripts/generate_gallery.py --paths flirt friendship           # specific paths
    python scripts/generate_gallery.py --tiers tier1 tier2               # specific tiers
    python scripts/generate_gallery.py --limit 3                         # max N images per character
    python scripts/generate_gallery.py --dry-run                         # preview prompts only
"""

import argparse
import hashlib
import json
import os
import shutil
import sys
import time
from io import BytesIO
from pathlib import Path

# ── Paths ─────────────────────────────────────────────────────────────────────
SCRIPT_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = SCRIPT_DIR.parent.parent
CHARACTERS_DIR = PROJECT_ROOT / "characters"
OUTPUT_DIR = CHARACTERS_DIR / "output" / "gallery"
AVATAR_DIR = CHARACTERS_DIR / "output" / "avatar_target"

# ── Load .env ─────────────────────────────────────────────────────────────────
try:
    from dotenv import load_dotenv
    for d in [SCRIPT_DIR, PROJECT_ROOT, Path.cwd()]:
        for name in [".env", ".env.development"]:
            f = d / name
            if f.is_file():
                load_dotenv(f)
                break
except ImportError:
    pass

PATHS = ["flirt", "friendship"]
TIERS = ["tier1", "tier2", "tier3", "tier4"]

# Map gallery path keys to relationship type IDs
_PATH_TO_REL_TYPE = {"flirt": "flirt", "friendship": "friend"}


def load_json(path):
    with open(path) as f:
        return json.load(f)


def pick(lst, idx):
    return lst[idx % len(lst)]


def _load_relationship_tint(gallery_path):
    """Load image_tint directives for a relationship type from shared config."""
    rel_types_path = CHARACTERS_DIR / "_shared" / "relationship_types.json"
    if not rel_types_path.exists():
        return None
    data = load_json(rel_types_path)
    rel_id = _PATH_TO_REL_TYPE.get(gallery_path, gallery_path)
    for rt in data.get("relationship_types", []):
        if rt["id"] == rel_id:
            return rt.get("image_tint")
    return None


def build_prompt(char, manifest_image, gallery_path=None):
    """Build a clean prompt from character visual DNA + manifest image description."""
    style_path = CHARACTERS_DIR / "_shared" / "style_directive.json"
    style_data = load_json(style_path)
    style = style_data["style_short"]

    img = manifest_image
    # Deterministic hair per image ID
    h = hashlib.md5(img["id"].encode()).hexdigest()
    hair_idx = int(h[:8], 16)
    hair = pick(char["hair_variants"], hair_idx)

    ethnicity = char.get("ethnicity", "")
    eth_str = f" {ethnicity}" if ethnicity else ""
    identity = f"A {char['age']}-year-old{eth_str} {char['noun']} with {hair}, {char['eyes']}, {char['skin']}"

    # Relationship-specific image tint
    tint = _load_relationship_tint(gallery_path) if gallery_path else None
    if tint:
        lighting = tint["lighting"]
        palette = tint["palette_bias"]
        mood = tint["mood"]
    else:
        lighting = "warm appealing lighting"
        palette = ""
        mood = ""

    mood_str = f" Mood: {mood}." if mood else ""
    palette_str = f" Color palette: {palette}." if palette else ""

    img_style = img.get('style', 'natural candid photograph')

    return (
        f"{identity}. {img['alt']}. "
        f"{img_style}. {style}, upper body focus, "
        f"soft bokeh background, {lighting}, 1:1 square."
        f"{mood_str}{palette_str}"
    )


def _to_jpg_bytes(raw_bytes):
    """Ensure image bytes are proper JPEG."""
    from PIL import Image as PILImage
    img = PILImage.open(BytesIO(raw_bytes)).convert("RGB")
    buf = BytesIO()
    img.save(buf, "JPEG", quality=92)
    return buf.getvalue()


def generate_image(client, prompt, avatar_img, types_mod):
    """Send prompt + reference avatar to Gemini, return PNG bytes."""
    contents = [
        "This is the reference character. Generate this SAME character (same face, same features) in a new scene: " + prompt,
        avatar_img,
    ]

    max_retries = 3
    for attempt in range(max_retries + 1):
        try:
            response = client.models.generate_content(
                model="gemini-3-pro-image-preview",
                contents=contents,
                config=types_mod.GenerateContentConfig(
                    response_modalities=["IMAGE"],
                    image_config=types_mod.ImageConfig(aspect_ratio="1:1"),
                ),
            )
            for part in response.candidates[0].content.parts:
                if part.inline_data is not None:
                    return _to_jpg_bytes(part.inline_data.data)
            raise RuntimeError("No image in response")
        except Exception as e:
            if ("429" in str(e) or "RESOURCE_EXHAUSTED" in str(e)) and attempt < max_retries:
                wait = 10 * (attempt + 1)
                print(f" rate limited, waiting {wait}s...", end="", flush=True)
                time.sleep(wait)
                continue
            raise


def main():
    parser = argparse.ArgumentParser(description="Gallery generator with avatar reference")
    parser.add_argument("--characters", nargs="+", default=None)
    parser.add_argument("--paths", nargs="+", default=None, help="Legacy path filter (flirt/friendship). Ignored for unified gallery manifests.")
    parser.add_argument("--tiers", nargs="+", default=["tier1"], choices=TIERS)
    parser.add_argument("--flirt-only", action="store_true", help="Only generate flirt_only images")
    parser.add_argument("--no-flirt", action="store_true", help="Skip flirt_only images")
    parser.add_argument("--limit", type=int, default=0, help="Max images per character (0=all)")
    parser.add_argument("--delay", type=float, default=5.0)
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--avatar-dir", default=str(AVATAR_DIR))
    parser.add_argument("--output", default=str(OUTPUT_DIR))
    args = parser.parse_args()

    avatar_dir = Path(args.avatar_dir)
    output_dir = Path(args.output)

    # Discover characters
    all_chars = {}
    for vdna_path in sorted(CHARACTERS_DIR.glob("*/visual_dna.json")):
        cid = vdna_path.parent.name
        if cid.startswith("_"):
            continue
        all_chars[cid] = load_json(vdna_path)

    char_ids = args.characters or list(all_chars.keys())
    char_ids = [c for c in char_ids if c in all_chars]

    # Setup Gemini
    if not args.dry_run:
        from google import genai
        from google.genai import types as genai_types
        from PIL import Image

        api_key = os.environ.get("GEMINI_API_KEY")
        if not api_key:
            print("Error: GEMINI_API_KEY not set")
            sys.exit(1)
        client = genai.Client(api_key=api_key)
    else:
        genai_types = None
        client = None
        Image = None

    # Count total images
    total = 0
    work = []  # (char_id, path, tier, img_data)
    for cid in char_ids:
        manifest_path = CHARACTERS_DIR / cid / "gallery_manifest.json"
        if not manifest_path.exists():
            continue
        manifest = load_json(manifest_path)
        count = 0
        # Unified gallery format: {"gallery": {"tier1": {"images": [...]}}}
        if "gallery" in manifest:
            for tier in args.tiers:
                images = manifest.get("gallery", {}).get(tier, {}).get("images", [])
                for img in images:
                    is_flirt = img.get("flirt_only", False)
                    if args.flirt_only and not is_flirt:
                        continue
                    if args.no_flirt and is_flirt:
                        continue
                    if args.limit and count >= args.limit:
                        break
                    # Use "flirt" or "friendship" as gallery_path for prompt tinting
                    gallery_path = "flirt" if is_flirt else "friendship"
                    work.append((cid, gallery_path, tier, img))
                    count += 1
                    total += 1
        else:
            # Legacy format: {"flirt": {"tier1": ...}, "friendship": {"tier1": ...}}
            paths = args.paths or PATHS
            for path in paths:
                for tier in args.tiers:
                    images = manifest.get(path, {}).get(tier, {}).get("images", [])
                    for img in images:
                        if args.limit and count >= args.limit:
                            break
                        work.append((cid, path, tier, img))
                        count += 1
                        total += 1

    print()
    print("Gallery Generator (with avatar reference)")
    print("=" * 55)
    print(f"  Characters:  {', '.join(char_ids)}")
    print(f"  Tiers:       {', '.join(args.tiers)}")
    if args.limit:
        print(f"  Limit:       {args.limit} per character")
    print(f"  Total:       {total} images")
    if args.dry_run:
        print(f"  Mode:        DRY RUN")
    print("=" * 55)

    generated = 0
    failed = 0
    current_char = None

    for i, (cid, path, tier, img) in enumerate(work, 1):
        if cid != current_char:
            current_char = cid
            char_dir = CHARACTERS_DIR / cid / "images" / "gallery"
            char_dir.mkdir(parents=True, exist_ok=True)

            print(f"\n  {cid.upper()}")
            print(f"  {'-' * 40}")

            # Load reference image for face consistency
            ref_path = CHARACTERS_DIR / cid / "images" / "reference.png"
            if not ref_path.exists():
                # Fallback to legacy avatar_target location
                ref_path = avatar_dir / f"{cid}.png"
            if not args.dry_run and ref_path.exists():
                avatar_img = Image.open(ref_path)
                print(f"  Reference: {ref_path.name}")
            else:
                avatar_img = None
                if not args.dry_run:
                    print(f"  WARNING: no reference image found, face consistency disabled")

        char = all_chars[cid]
        prompt = build_prompt(char, img, gallery_path=path)

        print(f"  [{i}/{total}] {img['id']}", end="")

        if args.dry_run:
            print()
            print(f"    {prompt[:120]}...")
            continue

        out_path = char_dir / f"{img['id']}.jpg"
        prompt_path = char_dir / f"{img['id']}.txt"

        # Skip if already exists (.png or legacy .jpg)
        legacy_path = char_dir / f"{img['id']}.jpg"
        if out_path.exists() or legacy_path.exists():
            print(" (exists, skipping)")
            generated += 1
            continue

        try:
            print(" generating...", end="", flush=True)
            img_bytes = generate_image(client, prompt, avatar_img, genai_types)
            out_path.write_bytes(img_bytes)
            prompt_path.write_text(prompt)
            size_kb = len(img_bytes) // 1024
            print(f" done ({size_kb}KB)")
            generated += 1
        except Exception as e:
            failed += 1
            print(f" FAILED: {str(e)[:100]}")

        if i < total:
            time.sleep(args.delay)

    print()
    print("=" * 55)
    print(f"  Generated: {generated}/{total}")
    print(f"  Failed:    {failed}")
    print(f"  Output:    {output_dir}")
    print()


if __name__ == "__main__":
    main()
