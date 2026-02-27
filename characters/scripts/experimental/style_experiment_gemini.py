#!/usr/bin/env python3
"""
Persona AI — Style Experiment: Gemini (NaNo Banana)

Compares the same 3 favorite styles across GPT Image and Gemini to see
how each provider renders the character DNA.

Gemini uses google-genai SDK with gemini-3-pro-image-preview model.

Usage:
    python style_experiment_gemini.py --characters sofia
    python style_experiment_gemini.py --characters all
    python style_experiment_gemini.py --characters sofia kai --dry-run
"""

import argparse
import base64
import json
import os
import sys
import time
from datetime import datetime
from io import BytesIO
from pathlib import Path

try:
    from dotenv import load_dotenv
    _script_dir = Path(__file__).resolve().parent
    for _candidate in [_script_dir, _script_dir.parent, Path.cwd()]:
        _env_file = _candidate / ".env"
        if _env_file.is_file():
            load_dotenv(_env_file)
            break
except ImportError:
    pass

try:
    from google import genai
except ImportError:
    print("Error: google-genai package required. Install with: pip install google-genai")
    sys.exit(1)

try:
    from PIL import Image
except ImportError:
    print("Error: Pillow package required. Install with: pip install Pillow")
    sys.exit(1)


# ── Character DNA ────────────────────────────────────────────────────────────

CHARACTERS = {
    "sofia": {
        "name": "Sofia", "age": 24, "noun": "woman",
        "eyes": "warm brown eyes behind round tortoiseshell glasses",
        "skin": "light olive skin",
        "build": "slender build, average height",
        "defining": "round tortoiseshell glasses are her most iconic feature",
        "color_primary": "deep purple", "color_secondary": "warm amber gold",
        "hair": "dark brown near-black long wavy hair flowing loosely past shoulders",
        "outfit": "purple oversized cable-knit sweater with sleeves slightly too long",
    },
    "maya": {
        "name": "Maya", "age": 22, "noun": "woman",
        "eyes": "warm brown eyes with kind expression",
        "skin": "medium brown skin",
        "build": "soft approachable body language",
        "defining": "naturally warm genuine smile",
        "color_primary": "soft blue", "color_secondary": "teal",
        "hair": "blue-tipped blue-dyed wavy hair, medium length, falling loosely around shoulders",
        "outfit": "blue knit turtleneck sweater, cozy and oversized",
    },
    "lena": {
        "name": "Lena", "age": 29, "noun": "woman",
        "eyes": "blue eyes, sharp and observant",
        "skin": "fair porcelain skin",
        "build": "elegant posture, always looks put-together",
        "defining": "subtle powerful expressions, a raised eyebrow says volumes",
        "color_primary": "rose pink", "color_secondary": "gold",
        "hair": "blonde shoulder-length hair styled in a sleek blowout, perfectly maintained",
        "outfit": "pink rose silk blouse with delicate gold jewelry",
    },
    "nadia": {
        "name": "Nadia", "age": 26, "noun": "woman",
        "eyes": "green eyes, fierce and alive",
        "skin": "medium tan skin, sun-kissed",
        "build": "athletic build, confident body language",
        "defining": "big animated expressions, radiates energy",
        "color_primary": "orange", "color_secondary": "forest green",
        "hair": "auburn red-brown long hair flowing wildly in the wind",
        "outfit": "leather utility jacket over a casual tank top, layered bracelets from travels",
    },
    "marcus": {
        "name": "Marcus", "age": 27, "noun": "man",
        "eyes": "brown eyes, warm and genuine",
        "skin": "medium-dark brown skin",
        "build": "athletic but not bulky, friendly body language",
        "defining": "genuine easy slightly crooked smile, his defining feature",
        "color_primary": "denim blue", "color_secondary": "earth brown",
        "hair": "brown short textured hair with well-kept beard, natural and clean",
        "outfit": "denim jacket over a plain white t-shirt, outdoor watch on wrist",
    },
    "kai": {
        "name": "Kai", "age": 23, "noun": "man",
        "eyes": "green-gray eyes with intense gaze",
        "skin": "pale skin",
        "build": "lean build, quiet physical presence",
        "defining": "neutral-to-guarded expression, mysterious intense gaze",
        "color_primary": "dark teal", "color_secondary": "neon purple",
        "hair": "black styled slightly messy hair falling over one eye, partially hidden by hood",
        "outfit": "dark charcoal hoodie with hood partially up, silver ring on index finger",
    },
}


def _desc(c):
    return (
        f"{c['age']}-year-old {c['noun']} with {c['hair']}, "
        f"{c['eyes']}, {c['skin']}, {c['build']}. "
        f"Wearing {c['outfit']}. {c['defining']}."
    )


SINGLE = "Single image of one character only, NOT a grid, NOT a collage, NOT multiple panels."


# ── The 3 favorite styles from experiment v1 ─────────────────────────────────

STYLES = {
    "s1_anime": {
        "label": "S1: Pure Anime",
        "build_prompt": lambda c: (
            f"Cel-shaded anime character portrait, bold black outlines, flat vibrant colors. "
            f"{_desc(c)} "
            f"Chest-up portrait, looking at viewer with a characteristic expression. "
            f"Large expressive anime eyes, anime proportions, clean digital coloring, "
            f"manga-inspired art, solid color background in {c['color_primary']}. "
            f"{SINGLE}"
        ),
    },
    "s2_semi_real_anime": {
        "label": "S2: Semi-Realistic Anime",
        "build_prompt": lambda c: (
            f"Semi-realistic anime digital art portrait. "
            f"{_desc(c)} "
            f"Chest-up portrait, looking at viewer with a characteristic expression. "
            f"Detailed expressive eyes with life and personality, subtle lighting and shading, "
            f"clean linework, visual novel quality, similar to modern otome games or Webtoon. "
            f"Transparent background. {SINGLE}"
        ),
    },
    "s5_hyper_real": {
        "label": "S5: Hyper-Realistic Photo",
        "build_prompt": lambda c: (
            f"Hyperrealistic photograph, indistinguishable from a real DSLR photo. "
            f"{_desc(c)} "
            f"Chest-up portrait, looking directly at camera with a characteristic expression. "
            f"Natural lighting, detailed skin pores and texture, real fabric wrinkles, "
            f"photojournalistic quality, 85mm lens, f/1.8 aperture, sharp focus on eyes. "
            f"Blurred natural background. {SINGLE}"
        ),
    },
}


# ── Gemini Generation ────────────────────────────────────────────────────────

def generate_with_gemini(client, prompt, model, aspect_ratio="1:1"):
    """Generate an image with Gemini and return PNG bytes."""
    response = client.models.generate_content(
        model=model,
        contents=prompt,
        config=genai.types.GenerateContentConfig(
            response_modalities=["TEXT", "IMAGE"],
            image_config=genai.types.ImageConfig(
                aspect_ratio=aspect_ratio,
            ),
        ),
    )

    # Extract image from response
    if response.candidates and response.candidates[0].content.parts:
        for part in response.candidates[0].content.parts:
            if part.inline_data and part.inline_data.mime_type.startswith("image/"):
                data = part.inline_data.data
                # Python SDK returns raw bytes — just base64-decode if it's a string
                if isinstance(data, str):
                    data = base64.b64decode(data)
                return data, part.inline_data.mime_type

    raise RuntimeError("Gemini returned no image data")


# ── CLI ──────────────────────────────────────────────────────────────────────

def build_parser():
    p = argparse.ArgumentParser(
        description="Persona AI Style Experiment — Gemini (NaNo Banana)",
    )
    p.add_argument("--characters", nargs="+", default=["sofia"],
                    help="Characters to test. 'all' for everyone.")
    p.add_argument("--styles", nargs="+", default=["all"],
                    help=f"Styles to test. Choices: {', '.join(STYLES.keys())}")
    p.add_argument("--model", default=os.environ.get("GEMINI_IMAGE_MODEL", "gemini-3-pro-image-preview"),
                    help="Gemini model ID")
    p.add_argument("--aspect-ratio", default="1:1",
                    help="Aspect ratio (default: 1:1)")
    p.add_argument("--output", default="output/style-experiment-gemini")
    p.add_argument("--delay", type=float, default=3.0,
                    help="Delay between API calls (default: 3.0s)")
    p.add_argument("--dry-run", action="store_true")
    p.add_argument("--api-key", default=os.environ.get("GEMINI_API_KEY"))
    return p


def resolve_names(raw, valid, label):
    if "all" in raw:
        return list(valid.keys())
    for n in raw:
        if n not in valid:
            print(f"Error: unknown {label} '{n}'. Valid: {', '.join(valid.keys())}")
            sys.exit(1)
    return raw


def main():
    args = build_parser().parse_args()

    characters = resolve_names(args.characters, CHARACTERS, "character")
    styles = resolve_names(args.styles, STYLES, "style")
    total = len(characters) * len(styles)

    if not args.dry_run and not args.api_key:
        print("Error: GEMINI_API_KEY required. Set via env var or --api-key flag.")
        sys.exit(1)

    client = None if args.dry_run else genai.Client(api_key=args.api_key)

    print()
    print("Persona AI — Style Experiment: Gemini (NaNo Banana)")
    print("=" * 60)
    print(f"  Model:       {args.model}")
    print(f"  Characters:  {', '.join(CHARACTERS[c]['name'] for c in characters)}")
    print(f"  Styles:      {len(styles)} ({', '.join(styles)})")
    print(f"  Aspect:      {args.aspect_ratio}")
    print(f"  Total:       {total} images")
    print(f"  Output:      {os.path.abspath(args.output)}")
    if args.dry_run:
        print("  Mode:        DRY RUN")
    print("=" * 60)

    output_root = Path(args.output)
    if not args.dry_run:
        output_root.mkdir(parents=True, exist_ok=True)
        ts = datetime.now().strftime("%Y%m%d_%H%M%S")
        manifest = {
            "timestamp": datetime.now().isoformat(),
            "model": args.model,
            "provider": "gemini",
            "aspect_ratio": args.aspect_ratio,
            "characters": characters,
            "styles": styles,
        }
        (output_root / f"run_{ts}.json").write_text(json.dumps(manifest, indent=2))

    generated = 0
    failed = 0
    errors = []

    for char_id in characters:
        char = CHARACTERS[char_id]
        bar = "-" * (48 - len(char["name"]))
        print(f"\n--- {char['name']} {bar}")

        char_dir = output_root / char_id
        if not args.dry_run:
            char_dir.mkdir(parents=True, exist_ok=True)

        for style_id in styles:
            style = STYLES[style_id]
            prompt = style["build_prompt"](char)

            print(f"  [{style['label']}] ", end="", flush=True)

            if args.dry_run:
                print(f"\n    {prompt[:120]}...")
                continue

            (char_dir / f"{style_id}_prompt.txt").write_text(prompt)

            try:
                raw_bytes, mime_type = generate_with_gemini(
                    client, prompt, args.model, args.aspect_ratio
                )

                # Save raw file
                ext = "png" if "png" in mime_type else "jpg" if "jpeg" in mime_type else "webp"
                img_file = char_dir / f"{style_id}.{ext}"
                img_file.write_bytes(raw_bytes)

                # Also save as PNG if not already PNG
                if ext != "png":
                    try:
                        img = Image.open(BytesIO(raw_bytes))
                        png_buf = BytesIO()
                        img.save(png_buf, format="PNG")
                        (char_dir / f"{style_id}.png").write_bytes(png_buf.getvalue())
                    except Exception:
                        pass  # Keep original format

                generated += 1
                print(f"done ({len(raw_bytes) // 1024}KB, {mime_type})")

                time.sleep(args.delay)

            except Exception as e:
                failed += 1
                errors.append(f"{char['name']}/{style_id}: {e}")
                print(f"FAILED: {e}")
                # Gemini rate limits
                err_str = str(e).lower()
                if "429" in err_str or "rate" in err_str or "quota" in err_str:
                    print("    Rate limited — waiting 30s...")
                    time.sleep(30)
                else:
                    time.sleep(args.delay)

    # ── Summary ──────────────────────────────────────────────────────────────
    print()
    print("=" * 60)
    print(f"  Generated: {generated}/{total}")
    print(f"  Failed:    {failed}")
    if not args.dry_run:
        print(f"  Output:    {os.path.abspath(args.output)}")
    if errors:
        print("\n  Errors:")
        for e in errors:
            print(f"    - {e}")

    if not args.dry_run and generated > 0:
        print("\n  Files:")
        for char_id in characters:
            d = output_root / char_id
            if d.exists():
                pngs = sorted(f.name for f in d.iterdir() if f.suffix in (".png", ".jpg"))
                print(f"    {char_id}/")
                for p in pngs:
                    print(f"      {p}")
    print()

    sys.exit(1 if failed > 0 and generated == 0 else 0)


if __name__ == "__main__":
    main()
