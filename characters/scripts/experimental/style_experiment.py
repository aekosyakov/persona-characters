#!/usr/bin/env python3
"""
Persona AI — Style Experiment Script

Generates the SAME character pose across multiple art styles to find the
best visual direction per character. Uses character DNA from the main
generation script.

Usage:
    # Test all styles for Sofia (default)
    python style_experiment.py

    # Test specific characters
    python style_experiment.py --characters sofia kai lena

    # Test all characters (60+ images!)
    python style_experiment.py --characters all

    # Preview prompts only
    python style_experiment.py --dry-run

    # Test specific styles only
    python style_experiment.py --styles s1_anime s4_soft_real char_specific
"""

import argparse
import base64
import json
import os
import random
import sys
import time
from datetime import datetime
from io import BytesIO
from pathlib import Path

# Auto-load .env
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
    from openai import OpenAI
except ImportError:
    print("Error: openai package required. Install with: pip install openai")
    sys.exit(1)

try:
    from PIL import Image
except ImportError:
    print("Error: Pillow package required. Install with: pip install Pillow")
    sys.exit(1)


# ── Character DNA (same as main script) ──────────────────────────────────────

CHARACTERS = {
    "sofia": {
        "name": "Sofia",
        "age": 24,
        "noun": "woman",
        "eyes": "warm brown eyes behind round tortoiseshell glasses",
        "skin": "light olive skin",
        "build": "slender build, average height",
        "defining": "round tortoiseshell glasses are her most iconic feature",
        "color_primary": "deep purple",
        "color_secondary": "warm amber gold",
        "hair": "dark brown near-black long wavy hair flowing loosely past shoulders",
        "outfit": "purple oversized cable-knit sweater with sleeves slightly too long",
        "personality_vibe": "intellectual, warm, bookish, contemplative",
        "recommended_style": "s3_painterly",
    },
    "maya": {
        "name": "Maya",
        "age": 22,
        "noun": "woman",
        "eyes": "warm brown eyes with kind expression",
        "skin": "medium brown skin",
        "build": "soft approachable body language",
        "defining": "naturally warm genuine smile",
        "color_primary": "soft blue",
        "color_secondary": "teal",
        "hair": "blue-tipped blue-dyed wavy hair, medium length, falling loosely around shoulders",
        "outfit": "blue knit turtleneck sweater, cozy and oversized",
        "personality_vibe": "gentle, nurturing, empathetic, peaceful",
        "recommended_style": "s6_watercolor",
    },
    "lena": {
        "name": "Lena",
        "age": 29,
        "noun": "woman",
        "eyes": "blue eyes, sharp and observant",
        "skin": "fair porcelain skin",
        "build": "elegant posture, always looks put-together",
        "defining": "subtle powerful expressions, a raised eyebrow says volumes",
        "color_primary": "rose pink",
        "color_secondary": "gold",
        "hair": "blonde shoulder-length hair styled in a sleek blowout, perfectly maintained",
        "outfit": "pink rose silk blouse with delicate gold jewelry",
        "personality_vibe": "sophisticated, confident, elegant, powerful",
        "recommended_style": "s4_soft_real",
    },
    "nadia": {
        "name": "Nadia",
        "age": 26,
        "noun": "woman",
        "eyes": "green eyes, fierce and alive",
        "skin": "medium tan skin, sun-kissed",
        "build": "athletic build, confident body language",
        "defining": "big animated expressions, radiates energy",
        "color_primary": "orange",
        "color_secondary": "forest green",
        "hair": "auburn red-brown long hair flowing wildly in the wind",
        "outfit": "leather utility jacket over a casual tank top, layered bracelets from travels",
        "personality_vibe": "bold, adventurous, wild, energetic",
        "recommended_style": "s3_painterly",
    },
    "marcus": {
        "name": "Marcus",
        "age": 27,
        "noun": "man",
        "eyes": "brown eyes, warm and genuine",
        "skin": "medium-dark brown skin",
        "build": "athletic but not bulky, friendly body language",
        "defining": "genuine easy slightly crooked smile, his defining feature",
        "color_primary": "denim blue",
        "color_secondary": "earth brown",
        "hair": "brown short textured hair with well-kept beard, natural and clean",
        "outfit": "denim jacket over a plain white t-shirt, outdoor watch on wrist",
        "personality_vibe": "grounded, warm, genuine, mentoring",
        "recommended_style": "s4_soft_real",
    },
    "kai": {
        "name": "Kai",
        "age": 23,
        "noun": "man",
        "eyes": "green-gray eyes with intense gaze",
        "skin": "pale skin",
        "build": "lean build, quiet physical presence",
        "defining": "neutral-to-guarded expression, mysterious intense gaze",
        "color_primary": "dark teal",
        "color_secondary": "neon purple",
        "hair": "black styled slightly messy hair falling over one eye, partially hidden by hood",
        "outfit": "dark charcoal hoodie with hood partially up, silver ring on index finger",
        "personality_vibe": "mysterious, brooding, creative, magnetic",
        "recommended_style": "s7_comic",
    },
}


# ── Style Definitions ────────────────────────────────────────────────────────
#
# Each style is a function that takes a character dict and returns the full prompt.
# All styles use the SAME pose (chest-up portrait, looking at viewer) for fair comparison.

def _base_description(c):
    """Character physical description — constant across all styles."""
    return (
        f"{c['age']}-year-old {c['noun']} with {c['hair']}, "
        f"{c['eyes']}, {c['skin']}, {c['build']}. "
        f"Wearing {c['outfit']}. {c['defining']}."
    )


STYLES = {
    # ── Approach 1: Style Spectrum ──────────────────────────────────────────

    "s1_anime": {
        "label": "S1: Pure Anime",
        "description": "Cel-shaded, flat colors, bold outlines, large expressive eyes",
        "build_prompt": lambda c: (
            f"Cel-shaded anime character portrait, bold black outlines, flat vibrant colors. "
            f"{_base_description(c)} "
            f"Chest-up portrait, looking at viewer with a characteristic expression. "
            f"Large expressive anime eyes, anime proportions, clean digital coloring, "
            f"manga-inspired art, solid color background in {c['color_primary']}. "
            f"Single character, single image."
        ),
    },

    "s2_semi_real_anime": {
        "label": "S2: Semi-Realistic Anime (current)",
        "description": "Visual novel quality, detailed eyes, clean linework",
        "build_prompt": lambda c: (
            f"Semi-realistic anime digital art portrait. "
            f"{_base_description(c)} "
            f"Chest-up portrait, looking at viewer with a characteristic expression. "
            f"Detailed expressive eyes with life and personality, subtle lighting and shading, "
            f"clean linework, visual novel quality, similar to modern otome games or Webtoon. "
            f"Transparent background. Single character, single image."
        ),
    },

    "s3_painterly": {
        "label": "S3: Painterly / Digital Painting",
        "description": "Artstation quality, oil-painting brushstrokes, rich textures",
        "build_prompt": lambda c: (
            f"Digital painting portrait in the style of top Artstation illustrations. "
            f"{_base_description(c)} "
            f"Chest-up portrait, looking at viewer with a characteristic expression. "
            f"Rich painterly brushstrokes visible in clothing and hair, realistic lighting, "
            f"painted texture, concept art quality, slightly idealized but grounded in realism. "
            f"Soft blurred {c['color_primary']} background with bokeh. Single character, single image."
        ),
    },

    "s4_soft_real": {
        "label": "S4: Soft Photorealistic",
        "description": "Professional portrait photography feel, slight stylization",
        "build_prompt": lambda c: (
            f"Soft photorealistic portrait with subtle artistic stylization. "
            f"{_base_description(c)} "
            f"Chest-up portrait, looking at viewer with a characteristic expression. "
            f"Professional photography lighting, shallow depth of field, natural skin texture "
            f"with slight artistic smoothing, editorial portrait quality, magazine cover feel. "
            f"Blurred neutral background. Single character, single image."
        ),
    },

    "s5_hyper_real": {
        "label": "S5: Hyper-Realistic Photo",
        "description": "Indistinguishable from DSLR photograph",
        "build_prompt": lambda c: (
            f"Hyperrealistic photograph, indistinguishable from a real DSLR photo. "
            f"{_base_description(c)} "
            f"Chest-up portrait, looking directly at camera with a characteristic expression. "
            f"Natural lighting, detailed skin pores and texture, real fabric wrinkles, "
            f"photojournalistic quality, 85mm lens, f/1.8 aperture, sharp focus on eyes. "
            f"Blurred natural background. Single character, single image."
        ),
    },

    # ── Additional experimental styles ──────────────────────────────────────

    "s6_watercolor": {
        "label": "S6: Watercolor Illustration",
        "description": "Soft watercolor washes, dreamy, delicate",
        "build_prompt": lambda c: (
            f"Beautiful watercolor illustration portrait. "
            f"{_base_description(c)} "
            f"Chest-up portrait, looking at viewer with a soft warm expression. "
            f"Delicate watercolor washes, visible paper texture, soft color bleeding at edges, "
            f"gentle and dreamy quality, hand-painted feeling, {c['color_primary']} and "
            f"{c['color_secondary']} watercolor tones. White paper background with paint splashes. "
            f"Single character, single image."
        ),
    },

    "s7_comic": {
        "label": "S7: Modern Comic / Graphic Novel",
        "description": "Bold inks, dramatic shadows, comic book energy",
        "build_prompt": lambda c: (
            f"Modern graphic novel character portrait, bold ink style. "
            f"{_base_description(c)} "
            f"Chest-up portrait, intense gaze at viewer, dramatic angle. "
            f"Bold black ink outlines, dramatic chiaroscuro shadows, limited color palette "
            f"using {c['color_primary']} and {c['color_secondary']} with black and white. "
            f"High contrast, stylized realistic proportions, like a Saga or Fiona Staples comic. "
            f"Solid dark background. Single character, single image."
        ),
    },

    "s8_3d_render": {
        "label": "S8: 3D Cinematic Render",
        "description": "Modern game cinematic quality, like Arcane or Spider-Verse",
        "build_prompt": lambda c: (
            f"3D cinematic character render, like a modern animated film or game cinematic. "
            f"{_base_description(c)} "
            f"Chest-up portrait, looking at viewer with a characteristic expression. "
            f"Stylized 3D render with subsurface scattering on skin, volumetric lighting, "
            f"painterly textures on a 3D model, similar to Arcane or Spider-Verse aesthetic. "
            f"Detailed material rendering, rim lighting in {c['color_primary']}. "
            f"Dark cinematic background. Single character, single image."
        ),
    },

    # ── Approach 2: Character-Specific (recommended per DNA) ────────────────

    "char_specific": {
        "label": "DNA-Matched Style",
        "description": "Each character gets their personality-matched style",
        "build_prompt": lambda c: _build_char_specific(c),
    },

    # ── Approach 3: Hybrid Realistic/Stylized ──────────────────────────────

    "s9_hybrid": {
        "label": "S9: Hybrid Real Face + Stylized Art",
        "description": "Photorealistic face/eyes, illustrated clothing and hair accents",
        "build_prompt": lambda c: (
            f"Hybrid art style portrait combining photorealistic and illustrated elements. "
            f"{_base_description(c)} "
            f"Chest-up portrait, looking at viewer with a characteristic expression. "
            f"FACE and EYES are photorealistic with natural skin texture and detailed iris. "
            f"HAIR has subtle stylized color highlights and flowing illustrated wisps. "
            f"CLOTHING rendered with visible artistic brushstrokes and slightly exaggerated fabric folds. "
            f"Background is abstract watercolor splashes in {c['color_primary']} and {c['color_secondary']}. "
            f"The blend of realism and illustration creates a unique premium feel. "
            f"Single character, single image."
        ),
    },
}


def _build_char_specific(c):
    """Build a prompt using the character's DNA-recommended style."""
    name = c["name"]
    vibe = c["personality_vibe"]
    rec = c.get("recommended_style", "s2_semi_real_anime")

    # Map character personality to a tailored style directive
    style_map = {
        "Sofia": (
            "Warm digital painting style with soft bokeh background. Painterly brushstrokes "
            "in hair and sweater, realistic detailed eyes behind glasses, cozy golden lighting. "
            "Like a beautiful book cover illustration — idealized but emotionally grounded."
        ),
        "Maya": (
            "Soft dreamy watercolor-influenced digital art. Gentle color bleeding at edges of "
            "blue-tipped hair, delicate skin rendering, warm peaceful glow. The whole image "
            "feels like a gentle hug — soft focus edges, luminous skin, pastel warmth."
        ),
        "Lena": (
            "Editorial photorealistic portrait with fashion photography lighting. Sharp confident "
            "features, professional studio-quality rendering, subtle magazine-quality retouching. "
            "Elegant and polished — like a Vogue portrait that's been slightly stylized."
        ),
        "Nadia": (
            "Dynamic digital painting with visible energetic brushstrokes. Action-art energy, "
            "slightly rougher painterly texture in hair and jacket, vivid saturated adventure "
            "colors. Like concept art for an adventure film — bold, alive, kinetic."
        ),
        "Marcus": (
            "Warm photorealistic portrait with lifestyle photography feel. Natural golden-hour "
            "lighting, genuine skin texture, authentic warmth. Like a candid National Geographic "
            "portrait — real, grounded, inviting, with just enough artistic softness."
        ),
        "Kai": (
            "Modern graphic novel style with neon-noir influence. Bold dark outlines, dramatic "
            "shadows across face, limited palette of dark teal and neon purple on black. "
            "Moody atmospheric glow. Like a frame from a cyberpunk comic — stylized, intense, magnetic."
        ),
    }

    style_directive = style_map.get(name, "Semi-realistic anime style, visual novel quality.")

    return (
        f"{_base_description(c)} "
        f"Chest-up portrait, looking at viewer with a characteristic expression. "
        f"{style_directive} "
        f"Single character, single image."
    )


# ── Generation Logic ─────────────────────────────────────────────────────────

def generate_image(client, prompt, model, quality):
    """Call OpenAI images.generate and return raw PNG bytes."""
    response = client.images.generate(
        model=model,
        prompt=prompt,
        size="1024x1024",
        quality=quality,
        output_format="png",
        background="transparent",
        n=1,
    )
    item = response.data[0]
    if not item.b64_json:
        raise RuntimeError("API returned no b64_json data")
    return base64.b64decode(item.b64_json), getattr(item, "revised_prompt", "")


def create_comparison_grid(image_paths, labels, output_path, cols=5):
    """Create a labeled comparison grid from individual images."""
    images = [Image.open(p) for p in image_paths]
    if not images:
        return

    cell_w, cell_h = 512, 512
    label_h = 40
    rows = (len(images) + cols - 1) // cols

    grid_w = cols * cell_w
    grid_h = rows * (cell_h + label_h)
    grid = Image.new("RGBA", (grid_w, grid_h), (30, 30, 30, 255))

    for i, (img, label) in enumerate(zip(images, labels)):
        row, col = divmod(i, cols)
        x = col * cell_w
        y = row * (cell_h + label_h) + label_h

        # Resize to cell
        thumb = img.resize((cell_w, cell_h), Image.LANCZOS)
        grid.paste(thumb, (x, y))

    buf = BytesIO()
    grid.save(buf, format="PNG")
    Path(output_path).write_bytes(buf.getvalue())
    return output_path


# ── CLI ──────────────────────────────────────────────────────────────────────

def build_parser():
    p = argparse.ArgumentParser(
        description="Persona AI Style Experiment — compare art styles per character",
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    p.add_argument(
        "--characters", nargs="+", default=["sofia"],
        help=f"Characters to test. 'all' for everyone. Choices: {', '.join(CHARACTERS.keys())}",
    )
    p.add_argument(
        "--styles", nargs="+", default=["all"],
        help=f"Styles to test. 'all' for all. Choices: {', '.join(STYLES.keys())}",
    )
    p.add_argument(
        "--quality", choices=["auto", "high", "medium", "low"], default="high",
        help="Image quality (default: high)",
    )
    p.add_argument(
        "--model", default=os.environ.get("OPENAI_IMAGE_MODEL", "gpt-image-1.5"),
        help="OpenAI image model (default: gpt-image-1.5)",
    )
    p.add_argument(
        "--output", default="output/style-experiment",
        help="Output directory (default: output/style-experiment)",
    )
    p.add_argument(
        "--delay", type=float, default=2.0,
        help="Delay between API calls (default: 2.0s)",
    )
    p.add_argument(
        "--dry-run", action="store_true",
        help="Print prompts without calling the API",
    )
    p.add_argument(
        "--api-key", default=os.environ.get("OPENAI_API_KEY"),
        help="OpenAI API key (default: OPENAI_API_KEY env var)",
    )
    return p


def resolve_names(raw_list, valid_map, label):
    if "all" in raw_list:
        return list(valid_map.keys())
    for name in raw_list:
        if name not in valid_map:
            print(f"Error: unknown {label} '{name}'. Valid: {', '.join(valid_map.keys())}")
            sys.exit(1)
    return raw_list


def main():
    parser = build_parser()
    args = parser.parse_args()

    characters = resolve_names(args.characters, CHARACTERS, "character")
    styles = resolve_names(args.styles, STYLES, "style")

    if not args.dry_run and not args.api_key:
        print("Error: OPENAI_API_KEY required. Set via env var or --api-key flag.")
        sys.exit(1)

    client = None if args.dry_run else OpenAI(api_key=args.api_key)

    total = len(characters) * len(styles)

    print()
    print("Persona AI — Style Experiment")
    print("=" * 55)
    print(f"  Model:       {args.model}")
    print(f"  Characters:  {', '.join(CHARACTERS[c]['name'] for c in characters)}")
    print(f"  Styles:      {len(styles)} ({', '.join(styles)})")
    print(f"  Quality:     {args.quality}")
    print(f"  Total:       {total} images")
    print(f"  Output:      {os.path.abspath(args.output)}")
    if args.dry_run:
        print("  Mode:        DRY RUN (prompts only)")
    print("=" * 55)

    output_root = Path(args.output)

    if not args.dry_run:
        output_root.mkdir(parents=True, exist_ok=True)
        ts = datetime.now().strftime("%Y%m%d_%H%M%S")
        manifest = {
            "timestamp": datetime.now().isoformat(),
            "model": args.model,
            "quality": args.quality,
            "characters": characters,
            "styles": styles,
        }
        (output_root / f"run_{ts}.json").write_text(json.dumps(manifest, indent=2))

    generated = 0
    failed = 0

    for char_id in characters:
        char = CHARACTERS[char_id]
        bar = "-" * (48 - len(char["name"]))
        print(f"\n--- {char['name']} {bar}")

        char_dir = output_root / char_id
        if not args.dry_run:
            char_dir.mkdir(parents=True, exist_ok=True)

        image_paths = []
        style_labels = []

        for style_id in styles:
            style = STYLES[style_id]
            prompt = style["build_prompt"](char)

            # For char_specific, note which sub-style it maps to
            extra = ""
            if style_id == "char_specific":
                extra = f" (-> {char.get('recommended_style', '?')})"

            print(f"\n  [{style['label']}{extra}]")

            if args.dry_run:
                print(f"    Prompt: {prompt[:120]}...")
                print(f"    Full:   {prompt}\n")
                continue

            prompt_file = char_dir / f"{style_id}_prompt.txt"
            prompt_file.write_text(prompt)

            try:
                sys.stdout.write(f"    Generating... ")
                sys.stdout.flush()

                raw_bytes, revised = generate_image(client, prompt, args.model, args.quality)

                img_file = char_dir / f"{style_id}.png"
                img_file.write_bytes(raw_bytes)

                if revised:
                    (char_dir / f"{style_id}_revised.txt").write_text(revised)

                generated += 1
                print(f"done ({len(raw_bytes) // 1024}KB) -> {img_file.name}")

                image_paths.append(img_file)
                style_labels.append(style["label"])

                time.sleep(args.delay)

            except Exception as e:
                failed += 1
                print(f"FAILED: {e}")
                status = getattr(e, "status_code", None) or getattr(e, "status", None)
                if status == 429:
                    print("    Rate limited — waiting 30s...")
                    time.sleep(30)
                else:
                    time.sleep(args.delay)

        # Create comparison grid for this character
        if not args.dry_run and image_paths:
            grid_path = char_dir / "_comparison_grid.png"
            try:
                create_comparison_grid(image_paths, style_labels, grid_path, cols=5)
                print(f"\n  Grid saved: {grid_path}")
            except Exception as e:
                print(f"\n  Grid creation failed: {e}")

    # ── Summary ──────────────────────────────────────────────────────────────
    print()
    print("=" * 55)
    print("Summary")
    print("=" * 55)
    print(f"  Generated: {generated}/{total}")
    print(f"  Failed:    {failed}")
    if not args.dry_run:
        print(f"  Output:    {os.path.abspath(args.output)}")
        print()
        print("  Files per character:")
        for char_id in characters:
            d = output_root / char_id
            if d.exists():
                pngs = sorted(f.name for f in d.iterdir() if f.suffix == ".png")
                print(f"    {char_id}/")
                for p in pngs:
                    print(f"      {p}")
        print()
        print("  Tip: Open each character's folder to compare styles side by side.")
        print("  The _comparison_grid.png shows all styles in one image.")

    sys.exit(1 if failed > 0 and generated == 0 else 0)


if __name__ == "__main__":
    main()
