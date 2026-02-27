#!/usr/bin/env python3
"""
Generate path-specific avatar portraits for each character using reference image.
Each character gets 3 avatars: romantic, friend, mentor — matching the relationship types.

Output: output/avatars/{char_id}_{romantic|friend|mentor}.jpg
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
OUTPUT_DIR = CHARACTERS_DIR / "output" / "avatars"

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


# Hardcoded fallback avatar scenes for original 6 characters
_FALLBACK_AVATAR_SCENES = {
    "sofia": {
        "romantic": "Close-up portrait in her sunlit art therapy studio, warm dreamy smile, soft afternoon golden light, paint supplies blurred behind her, intimate warm gaze at camera",
        "friend": "Portrait at a cozy Portuguese cafe, bright warm lighting, cheerful laughing expression, bokeh string lights, casual relaxed vibe",
        "mentor": "Portrait in her studio at evening, thoughtful gentle expression, fairy lights in background, warm lamp light, calm wise demeanor",
    },
    "maya": {
        "romantic": "Close-up portrait on the research vessel at golden hour, ocean breeze in her hair, soft warm smile, Pacific Ocean blurred behind, intimate tender expression",
        "friend": "Portrait at the Santa Cruz tide pools, bright natural light, excited happy expression, ocean spray bokeh, energetic adventurous vibe",
        "mentor": "Portrait in the marine lab, blue aquarium light reflecting softly on her face, focused confident expression, professional and knowledgeable",
    },
    "lena": {
        "romantic": "Close-up portrait at her gaming setup, soft neon pink and purple glow on her face, playful flirty smirk, monitors blurred behind, intimate warm look",
        "friend": "Portrait on her Berlin rooftop garden at dusk, fairy lights bokeh, big genuine laugh, Monty the monstera blurred behind, casual fun energy",
        "mentor": "Portrait at a retro arcade, colorful neon machine glow, confident focused expression, arms crossed, encouraging professional demeanor",
    },
    "nadia": {
        "romantic": "Close-up portrait on a Lisbon rooftop terrace at golden hour, wind catching her auburn hair, warm intimate smile, Alfama rooftops blurred behind, dreamy gaze",
        "friend": "Portrait at a Moroccan tea house, warm amber lantern light, animated excited expression, mosaic tiles blurred, adventurous casual energy",
        "mentor": "Portrait in a cozy library corner, warm reading lamp, thoughtful wise expression, books blurred behind, calm composed demeanor",
    },
    "marcus": {
        "romantic": "Close-up portrait on stage at the jazz club, warm spotlight on his face, soulful warm gaze, amber bokeh, intimate tender expression",
        "friend": "Portrait leaning against a brownstone at golden hour, wide confident grin, leather jacket, South Side Chicago street blurred, relaxed fun energy",
        "mentor": "Portrait at the piano in his apartment, warm lamp light, looking over his shoulder with his crooked wise smile, vinyl records blurred, patient teacher vibe",
    },
    "kai": {
        "romantic": "Close-up portrait at his drafting table by large windows, Copenhagen canal visible outside blurred, gentle warm half-smile, soft morning light, intimate tender gaze",
        "friend": "Portrait sitting on a Copenhagen canal bridge at blue hour, relaxed genuine smile, city lights reflecting in water bokeh, casual comfortable vibe",
        "mentor": "Portrait in a Japanese garden, soft golden light filtering through trees, peaceful contemplative expression, autumn leaves blurred, wise serene demeanor",
    },
}


def _load_avatar_scenes(char_id):
    """Load avatar scenes from file, falling back to hardcoded dict for original characters."""
    # Try _avatar_scenes.json first
    scenes_path = CHARACTERS_DIR / char_id / "_avatar_scenes.json"
    if scenes_path.exists():
        return load_json(scenes_path)

    # Try v2_data.json → avatar_scenes
    v2_path = CHARACTERS_DIR / char_id / "v2_data.json"
    if v2_path.exists():
        v2 = load_json(v2_path)
        if "avatar_scenes" in v2:
            return v2["avatar_scenes"]

    # Fallback to hardcoded dict for original 6
    return _FALLBACK_AVATAR_SCENES.get(char_id)

RELATIONSHIP_TYPES = ["romantic", "friend", "mentor"]


def _load_relationship_tints():
    """Load image_tint directives for all relationship types."""
    rt_path = CHARACTERS_DIR / "_shared" / "relationship_types.json"
    if not rt_path.exists():
        return {}
    data = load_json(rt_path)
    return {rt["id"]: rt.get("image_tint", {}) for rt in data.get("relationship_types", [])}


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
    rel_tints = _load_relationship_tints()

    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

    # Discover characters: explicit args, or all with avatar scenes
    if sys.argv[1:]:
        chars = sys.argv[1:]
    else:
        chars = list(_FALLBACK_AVATAR_SCENES.keys())
        # Also include characters with _avatar_scenes.json or v2_data.json
        for entry in sorted(CHARACTERS_DIR.iterdir()):
            if entry.is_dir() and not entry.name.startswith("_") and entry.name not in ("scripts", "output"):
                if entry.name not in chars and _load_avatar_scenes(entry.name):
                    chars.append(entry.name)

    print()
    print("Avatar Generator — Path-Specific (with reference)")
    print("=" * 55)
    print(f"  Characters: {', '.join(chars)}")
    print(f"  Types:      {', '.join(RELATIONSHIP_TYPES)}")
    print("=" * 55)

    for cid in chars:
        scenes = _load_avatar_scenes(cid)
        if not scenes:
            print(f"  {cid}: no avatar scenes defined, skipping")
            continue
        char = load_json(CHARACTERS_DIR / cid / "visual_dna.json")
        # Load reference image for face consistency
        ref_path = CHARACTERS_DIR / cid / "reference.png"
        if not ref_path.exists():
            ref_path = CHARACTERS_DIR / cid / "images" / "reference.png"
        if not ref_path.exists():
            ref_path = AVATAR_DIR / f"{cid}.png"  # legacy fallback
        avatar_img = Image.open(ref_path) if ref_path.exists() else None

        ethnicity = char.get("ethnicity", "")
        eth_str = f" {ethnicity}" if ethnicity else ""
        identity = f"A {char['age']}-year-old{eth_str} {char['noun']} with {char['eyes']}, {char['skin']}"

        for rtype in RELATIONSHIP_TYPES:
            scene = scenes[rtype]
            avatars_dir = CHARACTERS_DIR / cid / "images" / "avatars"
            avatars_dir.mkdir(parents=True, exist_ok=True)
            out_path = avatars_dir / f"{rtype}.jpg"
            if out_path.exists():
                print(f"  {cid}/{rtype}: exists, skipping")
                continue

            # Relationship-specific image tint
            tint = rel_tints.get(rtype, {})
            lighting = tint.get("lighting", "warm appealing lighting")
            tint_suffix = ""
            if tint:
                tint_suffix = f" Mood: {tint.get('mood', '')}. Color palette: {tint.get('palette_bias', '')}."

            prompt = (
                f"{identity}. {scene}. "
                f"{style}, close-up face portrait, soft bokeh background, {lighting}, 1:1 square."
                f"{tint_suffix}"
            )

            if avatar_img:
                contents = [
                    "This is the reference character. Generate this SAME character (same face, same features) in a new portrait: " + prompt,
                    avatar_img,
                ]
            else:
                contents = [prompt]

            print(f"  {cid}/{rtype}: generating...", end="", flush=True)

            max_retries = 5
            for attempt in range(max_retries + 1):
                try:
                    response = client.models.generate_content(
                        model="gemini-3-pro-image-preview",
                        contents=contents,
                        config=genai_types.GenerateContentConfig(
                            response_modalities=["IMAGE"],
                            image_config=genai_types.ImageConfig(aspect_ratio="1:1"),
                        ),
                    )
                    for part in response.candidates[0].content.parts:
                        if part.inline_data is not None:
                            img = Image.open(BytesIO(part.inline_data.data)).convert("RGB")
                            buf = BytesIO()
                            img.save(buf, "JPEG", quality=92)
                            out_path.write_bytes(buf.getvalue())
                            size_kb = len(buf.getvalue()) // 1024
                            print(f" done ({size_kb}KB)")
                            break
                    break
                except Exception as e:
                    if ("429" in str(e) or "RESOURCE_EXHAUSTED" in str(e)) and attempt < max_retries:
                        wait = 30 * (attempt + 1)
                        print(f" rate limited, waiting {wait}s...", end="", flush=True)
                        time.sleep(wait)
                        continue
                    print(f" FAILED: {str(e)[:100]}")
                    break

            time.sleep(15)

    print()
    print("Done! Output:", OUTPUT_DIR)
    print()


if __name__ == "__main__":
    main()
