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

    ethnicity = char.get("ethnicity", "")
    eth_str = f" {ethnicity}" if ethnicity else ""
    # Don't include hair description — reference image handles hair color/style.
    # Text hair often contradicts the reference, causing inconsistent results.
    identity = f"A {char['age']}-year-old{eth_str} {char['noun']} with {char['eyes']}, {char['skin']}"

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

    # Character's signature color from visual_dna
    color_primary = char.get("color_primary", "")
    color_str = f" Character's signature color is {color_primary} — feature it in outfit or accessories." if color_primary else ""

    alt = img.get('alt') or img.get('description', '')
    if not alt:
        return None

    img_style = img.get('style', 'natural candid photograph')

    return (
        f"{identity}. {alt}. "
        f"{img_style}. {style}, "
        f"rich detailed environment, {lighting}, 3:4 portrait orientation. "
        f"Clean flawless skin, no scars, no scratches, no wounds, no blemishes. "
        f"Correct anatomy: exactly 2 arms, 2 hands with 5 fingers each."
        f"{color_str}{mood_str}{palette_str}"
    )


def _to_jpg_bytes(raw_bytes):
    """Ensure image bytes are proper JPEG."""
    from PIL import Image as PILImage
    img = PILImage.open(BytesIO(raw_bytes)).convert("RGB")
    buf = BytesIO()
    img.save(buf, "JPEG", quality=92)
    return buf.getvalue()


def generate_image(client, prompt, avatar_img, types_mod, rotate_fn=None):
    """Send prompt + reference avatar to Gemini, return PNG bytes."""
    contents = [
        "This is a reference photo of the character. Match ONLY the face, facial features, hair COLOR, "
        "hair texture, skin tone, eye color, and body type. The hair color in this reference is the TRUE "
        "hair color — always use it, ignore any hair color mentioned in the scene text. "
        "The EYE COLOR in the reference is the TRUE eye color — match it exactly, never change it. "
        "Do NOT copy the outfit, accessories, jewelry, flowers, "
        "tattoos, or background from the reference — those should come entirely from the scene description. "
        "IMPORTANT QUALITY RULES: The character must have exactly two arms and two hands with five fingers each. "
        "No scars, cuts, scratches, wounds, bruises, bandages, or blemishes on the skin — the skin must be "
        "clean, smooth, and flawless. No extra limbs, no deformed hands, no missing fingers. "
        "This is a cute, friendly, attractive Pixar-style character — keep the look warm and appealing. "
        "If any animals or pets appear in the scene, match their breed, size, and coloring exactly as described in the text. "
        "Create a vivid scene with rich environment and atmospheric lighting — "
        "like a beautiful still from a Pixar movie. The scene should feel alive and specific, not a generic portrait. "
        "Generate this character in the following new scene: " + prompt,
        avatar_img,
    ]

    current_client = client
    max_retries = 5
    for attempt in range(max_retries + 1):
        try:
            response = current_client.models.generate_content(
                model="gemini-3-pro-image-preview",
                contents=contents,
                config=types_mod.GenerateContentConfig(
                    response_modalities=["IMAGE"],
                    image_config=types_mod.ImageConfig(aspect_ratio="3:4"),
                ),
            )
            for part in response.candidates[0].content.parts:
                if part.inline_data is not None:
                    return _to_jpg_bytes(part.inline_data.data)
            raise RuntimeError("No image in response")
        except Exception as e:
            if ("429" in str(e) or "RESOURCE_EXHAUSTED" in str(e)) and attempt < max_retries:
                if rotate_fn:
                    current_client, key_num = rotate_fn()
                    print(f" key#{key_num}...", end="", flush=True)
                    continue  # try new key immediately
                wait = 10 * (attempt + 1)
                print(f" rate limited, waiting {wait}s...", end="", flush=True)
                time.sleep(wait)
                continue
            raise


def main():
    parser = argparse.ArgumentParser(description="Gallery generator with avatar reference")
    parser.add_argument("--characters", nargs="+", default=None)
    parser.add_argument("--only-new", action="store_true", help="Only generate images that don't exist yet")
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

    # Setup Gemini with key rotation
    if not args.dry_run:
        from google import genai
        from google.genai import types as genai_types
        from PIL import Image

        gemini_keys = []
        for k in ["GEMINI_API_KEY", "GEMINI_API_KEY_2", "GEMINI_API_KEY_3"]:
            v = os.environ.get(k)
            if v:
                gemini_keys.append(v)
        if not gemini_keys:
            print("Error: GEMINI_API_KEY not set")
            sys.exit(1)
        print(f"  Gemini API keys: {len(gemini_keys)}")
        gemini_clients = [genai.Client(api_key=k) for k in gemini_keys]
        client = gemini_clients[0]
        _key_idx = [0]  # mutable for closure

        def rotate_client():
            _key_idx[0] = (_key_idx[0] + 1) % len(gemini_clients)
            return gemini_clients[_key_idx[0]], _key_idx[0] + 1
    else:
        genai_types = None
        client = None
        gemini_clients = []
        Image = None
        rotate_client = None

    # Count total images
    total = 0
    work = []  # (char_id, gallery_path, img_data)
    for cid in char_ids:
        manifest_path = CHARACTERS_DIR / cid / "gallery_manifest.json"
        if not manifest_path.exists():
            continue
        manifest = load_json(manifest_path)
        count = 0

        # Flat format: {"images": [...]}
        if "images" in manifest:
            images = manifest["images"]
        else:
            # Legacy tier format: {"gallery": {"tier1": {"images": [...]}}}
            images = []
            gallery = manifest.get("gallery", {})
            for tier in ["tier1", "tier2", "tier3", "tier4", "tier5"]:
                images.extend(gallery.get(tier, {}).get("images", []))

        for img in images:
            if args.limit and count >= args.limit:
                break
            work.append((cid, None, img))  # no tint — use warm defaults
            count += 1
            total += 1

    print()
    print("Gallery Generator (with avatar reference)")
    print("=" * 55)
    print(f"  Characters:  {', '.join(char_ids)}")
    if args.limit:
        print(f"  Limit:       {args.limit} per character")
    print(f"  Total:       {total} images")
    if args.dry_run:
        print(f"  Mode:        DRY RUN")
    print("=" * 55)

    generated = 0
    failed = 0
    current_char = None

    for i, (cid, path, img) in enumerate(work, 1):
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

        if not prompt:
            print(f"  [{i}/{total}] {img['id']} (no alt text, skipping)")
            continue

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
            img_bytes = generate_image(client, prompt, avatar_img, genai_types, rotate_fn=rotate_client)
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
