#!/usr/bin/env python3
"""
Generate looping splash-screen videos for characters using Veo 3.1 (image-to-video).

Takes the first gallery image for each character and generates an 8-second
seamless looping portrait video.

Usage:
    python characters/scripts/generate_videos.py
    python characters/scripts/generate_videos.py --characters nadia lena
    python characters/scripts/generate_videos.py --dry-run
"""

import argparse
import json
import os
import sys
import time
from pathlib import Path

# ── Paths ─────────────────────────────────────────────────────────────────────
SCRIPT_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = SCRIPT_DIR.parent.parent
CHARACTERS_DIR = PROJECT_ROOT / "characters"
OUTPUT_DIR = PROJECT_ROOT / "characters" / "output" / "videos"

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

# ── Character configs ─────────────────────────────────────────────────────────
CHARACTERS = {
    "nadia": {
        "image_id": "nadia_romance_tier1_01",
        "scene": (
            "A stylized young woman with fiery auburn wavy hair leans on an Amsterdam canal "
            "bridge railing at golden hour, wearing a linen blouse with a leather jacket draped "
            "over her shoulders. Canal houses glow warmly behind her."
        ),
    },
    "marcus": {
        "image_id": "marcus_romance_tier1_05",
        "scene": (
            "A stylized young Black man leans on a jazz club bar between sets, wearing a charcoal "
            "vest over a white dress shirt. His saxophone rests on the counter. Warm amber club "
            "lighting and soft bokeh from stage lights behind him."
        ),
    },
    "sofia": {
        "image_id": "sofia_romance_tier1_06",
        "scene": (
            "A stylized young woman with warm brown hair in a cozy setting, soft natural light "
            "illuminating her face. She has an artistic, gentle presence with a cream blouse "
            "and purple accents. Warm tones surround her."
        ),
    },
    "maya": {
        "image_id": "maya_friendship_tier1_01",
        "scene": (
            "A stylized young woman at a beachside fish taco stand in Santa Cruz, wearing an "
            "oversized flannel shirt and cutoffs. Bright California sunlight, palm trees and "
            "ocean visible in the background."
        ),
    },
    "lena": {
        "image_id": "lena_romance_tier1_03",
        "scene": (
            "A stylized young woman with dark hair leaning against a graffiti wall outside a "
            "Berlin arcade, wearing an unzipped leather jacket over a pixel-art crop top, one "
            "earbud dangling. Neon lights glow in the background."
        ),
    },
    "sasha": {
        "image_id": "sasha_romance_tier3_04",
        "scene": (
            "A stylized young man sitting on the tailgate of a van at a climbing crag during "
            "golden hour, camp stove nearby, legs dangling. Alpine mountains and warm sunset "
            "light in the background."
        ),
    },
}

# ── Prompt template ───────────────────────────────────────────────────────────
PROMPT_TEMPLATE = """Create a seamless looping vertical animation from this image for a premium mobile app splash screen. \
{scene} \
Preserve the original composition and pose exactly. \
Animate only delicate breathing, soft natural blinking, tiny eye movement, and a gentle breeze moving a few strands of hair. \
Add subtle warm light shimmer and extremely soft background parallax. \
Camera remains almost static with an extremely slow imperceptible drift. \
No large movement, no pose change, no scene transition, no hand movement, no facial expression change. \
The first and last frames must connect invisibly for a perfect infinite loop. \
Loop should be seamless and invisible, with no noticeable reset point. \
Duration 8 seconds, elegant, calm, premium feel."""

NEGATIVE_PROMPT = (
    "flicker, jitter, jump cut, camera shake, strong head turn, pose change, "
    "hand movement, facial distortion, deformed fingers, unstable eyes, "
    "background warping, large motion, sudden lighting change, scene transition, "
    "loop break, visible reset, artifacts, low quality"
)


def get_image_path(char_id: str, image_id: str) -> Path:
    return CHARACTERS_DIR / char_id / "images" / "gallery" / f"{image_id}.jpg"


def main():
    parser = argparse.ArgumentParser(description="Generate character splash videos with Veo 3.1")
    parser.add_argument("--characters", nargs="+", default=list(CHARACTERS.keys()),
                        help="Character IDs to process")
    parser.add_argument("--dry-run", action="store_true", help="Print prompts without generating")
    args = parser.parse_args()

    # Filter to valid characters
    char_ids = [c for c in args.characters if c in CHARACTERS]
    if not char_ids:
        print("No valid characters specified. Available:", list(CHARACTERS.keys()))
        sys.exit(1)

    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

    if args.dry_run:
        for cid in char_ids:
            cfg = CHARACTERS[cid]
            img_path = get_image_path(cid, cfg["image_id"])
            prompt = PROMPT_TEMPLATE.format(scene=cfg["scene"])
            print(f"\n{'='*60}")
            print(f"Character: {cid}")
            print(f"Image:     {img_path}")
            print(f"Exists:    {img_path.exists()}")
            print(f"Prompt:    {prompt[:200]}...")
            print(f"{'='*60}")
        return

    # ── Setup Gemini ──────────────────────────────────────────────────────
    from google import genai
    from google.genai import types

    api_key = os.environ.get("GEMINI_API_KEY")
    if not api_key:
        print("Error: GEMINI_API_KEY not set in environment")
        sys.exit(1)

    client = genai.Client(api_key=api_key)
    print(f"Gemini client ready. Processing {len(char_ids)} characters...")
    print(f"Output dir: {OUTPUT_DIR}\n")

    results = {}

    for cid in char_ids:
        cfg = CHARACTERS[cid]
        img_path = get_image_path(cid, cfg["image_id"])

        if not img_path.exists():
            print(f"[{cid}] SKIP — image not found: {img_path}")
            continue

        prompt = PROMPT_TEMPLATE.format(scene=cfg["scene"])
        print(f"[{cid}] Starting video generation...")
        print(f"  Image: {img_path.name}")
        print(f"  Prompt: {prompt[:120]}...")

        # Load image as types.Image with raw bytes
        image_bytes = img_path.read_bytes()
        img = types.Image(image_bytes=image_bytes, mime_type="image/jpeg")

        try:
            # Start Veo 3.1 generation
            operation = client.models.generate_videos(
                model="veo-3.1-generate-preview",
                prompt=prompt,
                image=img,
                config=types.GenerateVideosConfig(
                    aspect_ratio="9:16",
                    person_generation="allow_adult",
                ),
            )

            # Poll until done
            start_time = time.time()
            while not operation.done:
                elapsed = time.time() - start_time
                print(f"  [{cid}] Waiting... ({elapsed:.0f}s)")
                time.sleep(15)
                operation = client.operations.get(operation)

            elapsed = time.time() - start_time

            if operation.response and operation.response.generated_videos:
                video = operation.response.generated_videos[0]
                out_path = OUTPUT_DIR / f"{cid}_splash.mp4"

                client.files.download(file=video.video)
                video.video.save(str(out_path))

                print(f"  [{cid}] DONE in {elapsed:.0f}s → {out_path}")
                results[cid] = {"status": "ok", "path": str(out_path), "time": elapsed}
            else:
                print(f"  [{cid}] FAILED — no video in response")
                results[cid] = {"status": "error", "error": "no video in response", "time": elapsed}

        except Exception as e:
            print(f"  [{cid}] ERROR: {e}")
            results[cid] = {"status": "error", "error": str(e)}

    # ── Summary ───────────────────────────────────────────────────────────
    print(f"\n{'='*60}")
    print("SUMMARY")
    print(f"{'='*60}")
    for cid, r in results.items():
        if r["status"] == "ok":
            print(f"  ✓ {cid}: {r['path']} ({r['time']:.0f}s)")
        else:
            print(f"  ✗ {cid}: {r['error']}")

    # Save results JSON
    results_path = OUTPUT_DIR / "generation_results.json"
    with open(results_path, "w") as f:
        json.dump(results, f, indent=2)
    print(f"\nResults saved to {results_path}")


if __name__ == "__main__":
    main()
