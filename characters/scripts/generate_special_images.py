#!/usr/bin/env python3
"""
Generate special (non-gallery, non-avatar) images for characters.

Generates paywall_sad, level_up_happy, event images, and pet photos using
Gemini + reference.png. Also creates avatar.jpg and chat_avatar.jpg via PIL resize.

Output: characters/{id}/images/special/
    avatar.jpg              — 1024×1024 resize of reference.png
    chat_avatar.jpg         — 256×256 downscale
    paywall_sad.jpg         — 1024×1024 Gemini-generated
    level_up_happy.jpg      — 1024×1024 Gemini-generated
    event_diary_unlock.jpg  — 1024×1024 Gemini-generated
    event_memory_unlock.jpg — 1024×1024 Gemini-generated
    event_anniversary.jpg   — 1024×1024 Gemini-generated
    pet/{name}_01.jpg       — 1024×1024 Gemini-generated (if character has pet)
    pet/{name}_02.jpg
    pet/{name}_03.jpg

Usage:
    python scripts/generate_special_images.py                         # all characters with v2_data.json
    python scripts/generate_special_images.py --characters ren sofia  # specific characters
    python scripts/generate_special_images.py --dry-run               # preview prompts only
    python scripts/generate_special_images.py --skip-avatars          # skip PIL avatar resize
"""

import json
import os
import sys
import time
from io import BytesIO
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = SCRIPT_DIR.parent.parent
CHARACTERS_DIR = PROJECT_ROOT / "characters"

# Load .env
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


def load_json(path):
    with open(path) as f:
        return json.load(f)


# Event image types that come from v2_data.json visual_identity.image_prompts
EVENT_IMAGE_TYPES = [
    "paywall_sad",
    "level_up_happy",
    "event_diary_unlock",
    "event_memory_unlock",
    "event_anniversary",
    "event_secret_unlock",
    "event_music_access",
]

# Scene context appended to v2_data prompts to ensure distinct, expressive results
EVENT_SCENE_CONTEXT = {
    "paywall_sad": (
        "Close-up portrait, dark moody background. Genuinely sad, disappointed, lonely — "
        "eyes glistening, slight frown, shoulders slumped. "
        "Desaturated cool tones, dramatic shadows, melancholic atmosphere. "
        "No props or objects in hands."
    ),
    "level_up_happy": (
        "Medium shot, celebrating with genuine joy and excitement — "
        "fist pump or arms raised, bright beaming smile, eyes sparkling. "
        "Warm golden lighting, colorful confetti and sparkles falling around them. "
        "Energetic dynamic pose, vibrant saturated colors."
    ),
    "event_diary_unlock": (
        "Sitting in a cozy space writing in a beautiful leather journal. "
        "Warm ambient lamp light, intimate atmosphere, thoughtful reflective expression, "
        "pen in hand. Soft warm color palette, bokeh background."
    ),
    "event_memory_unlock": (
        "Dreamy ethereal scene — surrounded by floating translucent glowing memory fragments. "
        "Eyes looking slightly upward with wonder and nostalgia. "
        "Magical soft-focus atmosphere, pastel and golden light effects."
    ),
    "event_anniversary": (
        "In a warmly decorated setting with soft fairy lights and sparkles. "
        "Holding or presenting a small meaningful gift, genuine warm smile. "
        "Celebratory but intimate mood, rich warm tones, golden hour lighting."
    ),
    "event_secret_unlock": (
        "Intimate mysterious scene, leaning in close as if sharing a secret. "
        "Mischievous smile, playful knowing eyes, one finger near lips. "
        "Moody dramatic lighting, deep shadows, warm amber and purple tones."
    ),
    "event_music_access": (
        "Wearing stylish headphones or earbuds, vibing to music with eyes half-closed. "
        "Colorful sound waves and musical notes flowing around them. "
        "Neon lighting, vibrant pink and blue glow, energetic rhythm feel."
    ),
}


def _to_jpg_bytes(raw_bytes):
    """Ensure image bytes are proper JPEG."""
    from PIL import Image as PILImage
    img = PILImage.open(BytesIO(raw_bytes)).convert("RGB")
    buf = BytesIO()
    img.save(buf, "JPEG", quality=92)
    return buf.getvalue()


def _load_style_directive():
    """Load shared style directive for consistent Pixar-style 3D look."""
    style_path = CHARACTERS_DIR / "_shared" / "style_directive.json"
    if style_path.exists():
        return load_json(style_path).get("style_short", "")
    return "Pixar-style 3D render, smooth stylized skin, cinematic lighting, expressive eyes"


# Cached style directive (loaded once)
_STYLE_DIRECTIVE = None


def _get_style():
    global _STYLE_DIRECTIVE
    if _STYLE_DIRECTIVE is None:
        _STYLE_DIRECTIVE = _load_style_directive()
    return _STYLE_DIRECTIVE


def generate_image(client, prompt, ref_img, types_mod):
    """Send prompt + reference to Gemini, return JPEG bytes."""
    style = _get_style()
    contents = [
        f"This is the reference character. Generate this SAME character (same face, same features) "
        f"in the following scene. IMPORTANT: Use {style}. "
        f"The character should wear DIFFERENT clothes than in the reference — follow the scene description for outfit. "
        f"Scene: {prompt}",
        ref_img,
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


def create_avatar_images(ref_path, output_dir, dry_run=False):
    """Create avatar.jpg (1024×1024) and chat_avatar.jpg (256×256) from reference."""
    from PIL import Image as PILImage

    avatar_path = output_dir / "avatar.jpg"
    chat_avatar_path = output_dir / "chat_avatar.jpg"

    if dry_run:
        print(f"    avatar.jpg — 1024×1024 resize of {ref_path.name}")
        print(f"    chat_avatar.jpg — 256×256 downscale")
        return

    img = PILImage.open(ref_path).convert("RGB")

    if not avatar_path.exists():
        resized = img.resize((1024, 1024), PILImage.LANCZOS)
        buf = BytesIO()
        resized.save(buf, "JPEG", quality=92)
        avatar_path.write_bytes(buf.getvalue())
        print(f"    avatar.jpg — {len(buf.getvalue()) // 1024}KB")
    else:
        print(f"    avatar.jpg — exists, skipping")

    if not chat_avatar_path.exists():
        small = img.resize((256, 256), PILImage.LANCZOS)
        buf = BytesIO()
        small.save(buf, "JPEG", quality=90)
        chat_avatar_path.write_bytes(buf.getvalue())
        print(f"    chat_avatar.jpg — {len(buf.getvalue()) // 1024}KB")
    else:
        print(f"    chat_avatar.jpg — exists, skipping")


def build_pet_prompts(profile, visual_dna):
    """Build pet photo prompts from profile data."""
    pet = profile.get("pet", {})
    if not pet.get("has_pet"):
        return []

    pet_name = pet.get("name", "pet")
    pet_type = pet.get("type", "animal")
    pet_personality = pet.get("personality", "")
    char_name = profile.get("name", "character")

    # Build identity from visual_dna — physical features only, NO props/camera/accessories
    if visual_dna:
        eth_short = visual_dna.get("ethnicity", "").split(",")[0].strip()
        age = visual_dna.get("age", profile.get("age", 25))
        noun = visual_dna.get("noun", "person")
        identity = f"{char_name}, a {age}-year-old {eth_short} {noun}" if eth_short else f"{char_name}, a {age}-year-old {noun}"
    else:
        identity = char_name

    scenes = [
        f"{identity} sitting on a cozy couch with {pet_name} the {pet_type} curled up in their lap. {pet_personality}. Warm indoor lighting, homey atmosphere, candid casual moment.",
        f"{identity} sitting on the floor playing with {pet_name} the {pet_type} using a toy. {pet_personality}. Natural lighting, playful joyful moment, genuine laughter.",
        f"Adorable close-up portrait of {pet_name} the {pet_type}. {pet_personality}. Soft bokeh background, warm lighting, cute expressive face.",
    ]

    return [(f"{pet_name.lower()}_{i+1:02d}", prompt) for i, prompt in enumerate(scenes)]


def _build_appearance(cid, profile, visual_dna):
    """Build physical-only character description from visual_dna (no clothing, no props)."""
    if visual_dna:
        name = visual_dna.get("name", profile.get("name", cid))
        age = visual_dna.get("age", profile.get("age", ""))
        noun = visual_dna.get("noun", "person")
        ethnicity = visual_dna.get("ethnicity", "")
        eyes = visual_dna.get("eyes", "")
        skin = visual_dna.get("skin", "")
        # Intentionally skip "build" and "defining" — they often mention props/accessories
        # (e.g. "always carries a camera") which we don't want in special images
        # Keep ethnicity concise — just the primary word (e.g. "Japanese")
        eth_short = ethnicity.split(",")[0].strip() if ethnicity else ""
        parts = [f"{name}, {age}-year-old {eth_short} {noun}" if eth_short else f"{name}, {age}-year-old {noun}"]
        if eyes:
            parts.append(eyes)
        if skin:
            parts.append(skin)
        return ", ".join(parts)
    return profile.get("name", cid)


def _pick_outfit(visual_dna, img_type):
    """Pick a deterministic but varied outfit from visual_dna variants."""
    if not visual_dna:
        return ""
    outfits = visual_dna.get("outfit_variants", [])
    if not outfits:
        return ""
    # Use img_type hash to pick deterministically but differently per image type
    idx = hash(img_type) % len(outfits)
    return f"wearing {outfits[idx]}"


def _pick_hair(visual_dna, img_type):
    """Pick a deterministic but varied hairstyle from visual_dna variants."""
    if not visual_dna:
        return ""
    hairs = visual_dna.get("hair_variants", [])
    if not hairs:
        return ""
    idx = hash(img_type) % len(hairs)
    return hairs[idx]


def main():
    import argparse

    parser = argparse.ArgumentParser(description="Generate special images (paywall, events, pet)")
    parser.add_argument("--characters", nargs="+", default=None)
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--skip-avatars", action="store_true", help="Skip PIL avatar resize")
    parser.add_argument("--delay", type=float, default=5.0)
    args = parser.parse_args()

    # Discover characters with v2_data.json or profile.json
    all_chars = []
    for entry in sorted(CHARACTERS_DIR.iterdir()):
        if entry.is_dir() and not entry.name.startswith("_") and entry.name not in ("scripts", "output"):
            v2_path = entry / "v2_data.json"
            profile_path = entry / "profile.json"
            if v2_path.exists() and profile_path.exists():
                all_chars.append(entry.name)

    char_ids = args.characters or all_chars
    char_ids = [c for c in char_ids if c in all_chars]

    if not char_ids:
        print("Error: no characters with v2_data.json found")
        sys.exit(1)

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

    # Build work list
    work = []  # (char_id, image_name, prompt)
    for cid in char_ids:
        v2 = load_json(CHARACTERS_DIR / cid / "v2_data.json")
        profile = load_json(CHARACTERS_DIR / cid / "profile.json")
        vdna_path = CHARACTERS_DIR / cid / "visual_dna.json"
        visual_dna = load_json(vdna_path) if vdna_path.exists() else None

        # Build character appearance from visual_dna (physical only, no outfit/camera)
        # so each image can have unique clothing and no repeated props
        char_appearance = _build_appearance(cid, profile, visual_dna)

        # Event images — face/body description only + scene context (which includes outfit)
        # Do NOT include visual_dna outfits or props — scene context controls clothing
        for img_type in EVENT_IMAGE_TYPES:
            scene_ctx = EVENT_SCENE_CONTEXT.get(img_type, "")
            if scene_ctx:
                prompt = f"{char_appearance}. {scene_ctx}"
                work.append((cid, f"{img_type}.jpg", prompt))

        # Pet photos
        pet_prompts = build_pet_prompts(profile, visual_dna)
        for pet_id, prompt in pet_prompts:
            work.append((cid, f"pet/{pet_id}.jpg", prompt))

    total = len(work)
    avatar_count = 0 if args.skip_avatars else len(char_ids) * 2

    print()
    print("Special Image Generator (with reference)")
    print("=" * 55)
    print(f"  Characters:  {', '.join(char_ids)}")
    print(f"  Event imgs:  {sum(1 for w in work if not w[1].startswith('pet/'))}")
    print(f"  Pet photos:  {sum(1 for w in work if w[1].startswith('pet/'))}")
    print(f"  Avatars:     {avatar_count}")
    print(f"  Total:       {total + avatar_count}")
    if args.dry_run:
        print(f"  Mode:        DRY RUN")
    print("=" * 55)

    generated = 0
    failed = 0
    current_char = None

    for cid in char_ids:
        print(f"\n  {cid.upper()}")
        print(f"  {'-' * 40}")

        # Check both possible reference locations
        ref_path = CHARACTERS_DIR / cid / "reference.png"
        if not ref_path.exists():
            ref_path = CHARACTERS_DIR / cid / "images" / "reference.png"
        if not ref_path.exists():
            print(f"  WARNING: no reference.png, skipping all Gemini images")
            continue

        output_dir = CHARACTERS_DIR / cid / "images" / "special"
        output_dir.mkdir(parents=True, exist_ok=True)

        # Avatar resize (PIL only, no API)
        if not args.skip_avatars:
            create_avatar_images(ref_path, output_dir, dry_run=args.dry_run)

        # Load reference for Gemini
        ref_img = None
        if not args.dry_run:
            ref_img = Image.open(ref_path)

        # Generate event and pet images
        char_work = [(name, prompt) for (c, name, prompt) in work if c == cid]
        for i, (name, prompt) in enumerate(char_work):
            out_path = output_dir / name
            out_path.parent.mkdir(parents=True, exist_ok=True)

            print(f"    {name}", end="")

            if args.dry_run:
                print()
                print(f"      {prompt[:120]}...")
                continue

            if out_path.exists():
                print(" (exists, skipping)")
                generated += 1
                continue

            try:
                print(" generating...", end="", flush=True)
                img_bytes = generate_image(client, prompt, ref_img, genai_types)
                out_path.write_bytes(img_bytes)
                size_kb = len(img_bytes) // 1024
                print(f" done ({size_kb}KB)")
                generated += 1
            except Exception as e:
                failed += 1
                print(f" FAILED: {str(e)[:100]}")

            if i < len(char_work) - 1:
                time.sleep(args.delay)

    print()
    print("=" * 55)
    print(f"  Generated: {generated}/{total}")
    print(f"  Failed:    {failed}")
    print()


if __name__ == "__main__":
    main()
