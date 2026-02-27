#!/usr/bin/env python3
"""
Generate profile header images for character detail pages.
Uses avatar reference for face consistency.

Output: output/profile_headers/{char_id}_header.png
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
AVATAR_DIR = CHARACTERS_DIR / "output" / "avatar_target"
OUTPUT_DIR = CHARACTERS_DIR / "output" / "profile_headers"

try:
    from dotenv import load_dotenv
    for d in [SCRIPT_DIR, PROJECT_ROOT]:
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


# 3 profile header scenes per character
HEADER_SCENES = {
    "sofia": [
        "In her sunlit art therapy studio surrounded by colorful canvases and paint supplies, wearing a cream blouse with paint-stained sleeves, Frida the cat sleeping on a canvas nearby, warm genuine smile at camera, afternoon golden light streaming through large windows",
        "At a Portuguese-tiled courtyard cafe at golden hour, wearing a lavender cardigan and tortoiseshell glasses, color journal open, pasteis de nata on the plate, warm bokeh from string lights",
        "Walking through an outdoor art market at sunset, floral sundress with paint on her fingers, holding a small canvas, wind in her hair, fairy lights and easels behind her",
    ],
    "maya": [
        "On the bow of a research vessel at sunset off the Monterey coast, wetsuit unzipped over a navy tank top, ocean wind in her blue hair, dive watch on wrist, warm confident smile, golden hour light reflecting off the water",
        "At the Santa Cruz tide pools, crouching by the water in a floral sundress, pointing at something with excitement, golden light, ocean spray in the background",
        "In the marine lab at UC Santa Cruz, blue light from aquarium tanks reflecting on her face, lab coat over a casual tee, examining coral samples, focused and passionate",
    ],
    "lena": [
        "At her triple-monitor gaming setup in her Berlin apartment, neon pink and purple glow, wearing a vintage band tee, Monty the monstera in the background, fairy lights, leaning back in her chair with a competitive grin",
        "On her Berlin rooftop garden at dusk, oversized hoodie and ripped jeans, fairy lights and Monty the monstera, controller in hand, city skyline behind her, sunset colors",
        "At a Berlin retro arcade, bomber jacket and high-tops, neon machine glow on her face, leaning on a cabinet with a smirk, colorful lights everywhere",
    ],
    "nadia": [
        "On a Lisbon rooftop terrace at golden hour, linen blouse and leather jacket draped over shoulders, vintage camera and worn leather journal on the table, Alfama district rooftops behind her, wind catching her auburn hair, warm storyteller smile",
        "Leaning on a Lisbon tram railing, silk scarf and sunglasses pushed up, cobblestone streets and colorful buildings behind her, golden afternoon light, candid windswept smile",
        "At a Moroccan tea house, embroidered wrap over a white tee, pouring mint tea, warm amber lantern light, mosaic tiles, steam rising, curious warm expression",
    ],
    "marcus": [
        "On stage at the Bronzeville jazz club, tenor saxophone in hand, spotlight catching his face, navy button-down with rolled sleeves, warm stage lighting with amber and blue bokeh, eyes closed mid-note with a peaceful expression",
        "Leaning against a brownstone on a South Side Chicago street at golden hour, leather jacket and henley, Rex sitting beside him, vintage car in background, warm confident gaze",
        "At the upright piano Dorothy in his apartment, burgundy sweater, warm lamp light, vinyl records on shelves, looking over his shoulder with his crooked smile, intimate evening",
    ],
    "kai": [
        "At his Royal Danish Academy drafting table by large windows, Copenhagen canal visible outside, loose linen shirt, architectural blueprints and a scale model on the desk, Pixel the cat watching from the windowsill, quiet contemplative half-smile, morning light",
        "Sitting on a Copenhagen canal bridge at blue hour, dark turtleneck and silver rings, sketchbook open, city lights reflecting in the water, quiet intensity in his gaze",
        "In a Japanese garden in Copenhagen, cream linen overshirt, sitting by a stone lantern, autumn leaves, peaceful contemplative expression, soft golden light filtering through trees",
    ],
}


def main():
    from google import genai
    from google.genai import types as genai_types
    from PIL import Image

    api_key = os.environ.get("GEMINI_API_KEY")
    if not api_key:
        print("Error: GEMINI_API_KEY not set")
        sys.exit(1)

    client = genai.Client(api_key=api_key)
    style_data = load_json(CHARACTERS_DIR / "_shared" / "style_directive.json")
    style = style_data["style_short"]

    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

    chars = sys.argv[1:] or list(HEADER_SCENES.keys())

    print()
    print("Profile Header Generator")
    print("=" * 55)
    print(f"  Characters: {', '.join(chars)}")
    print("=" * 55)

    for cid in chars:
        if cid not in HEADER_SCENES:
            print(f"  {cid}: no header scene defined, skipping")
            continue

        scenes = HEADER_SCENES[cid]
        char = load_json(CHARACTERS_DIR / cid / "visual_dna.json")
        avatar_path = AVATAR_DIR / f"{cid}.png"
        avatar_img = Image.open(avatar_path) if avatar_path.exists() else None

        ethnicity = char.get("ethnicity", "")
        eth_str = f" {ethnicity}" if ethnicity else ""
        identity = f"A {char['age']}-year-old{eth_str} {char['noun']} with {char['eyes']}, {char['skin']}"

        headers_dir = CHARACTERS_DIR / cid / "images" / "profile_headers"
        headers_dir.mkdir(parents=True, exist_ok=True)
        for i, scene in enumerate(scenes, 1):
            out_path = headers_dir / f"header_{i:02d}.png"
            if out_path.exists():
                print(f"  {cid} #{i}: exists, skipping")
                continue

            prompt = (
                f"{identity}. {scene}. "
                f"{style}, upper body focus, soft bokeh background, warm appealing lighting, 3:4 portrait."
            )

            if avatar_img:
                contents = [
                    "This is the reference character. Generate this SAME character (same face, same features) in a new scene: " + prompt,
                    avatar_img,
                ]
            else:
                contents = [prompt]

            print(f"  {cid} #{i}: generating...", end="", flush=True)

            max_retries = 3
            for attempt in range(max_retries + 1):
                try:
                    response = client.models.generate_content(
                        model="gemini-3-pro-image-preview",
                        contents=contents,
                        config=genai_types.GenerateContentConfig(
                            response_modalities=["IMAGE"],
                            image_config=genai_types.ImageConfig(aspect_ratio="3:4"),
                        ),
                    )
                    for part in response.candidates[0].content.parts:
                        if part.inline_data is not None:
                            out_path.write_bytes(part.inline_data.data)
                            size_kb = len(part.inline_data.data) // 1024
                            print(f" done ({size_kb}KB)")
                            break
                    break
                except Exception as e:
                    if ("429" in str(e) or "RESOURCE_EXHAUSTED" in str(e)) and attempt < max_retries:
                        wait = 10 * (attempt + 1)
                        print(f" rate limited, waiting {wait}s...", end="", flush=True)
                        time.sleep(wait)
                        continue
                    print(f" FAILED: {str(e)[:100]}")
                    break

            time.sleep(5)

    print()
    print("Done! Output:", OUTPUT_DIR)
    print()


if __name__ == "__main__":
    main()
