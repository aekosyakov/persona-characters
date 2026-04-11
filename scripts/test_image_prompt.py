#!/usr/bin/env python3
"""
Test image generation prompts against Gemini.
Generates multiple variants for comparison WITHOUT touching prod.

Usage:
  python scripts/test_image_prompt.py --character lena
  python scripts/test_image_prompt.py --character lena --variant minimal
  python scripts/test_image_prompt.py --character lena --variant all
"""

import argparse
import base64
import json
import os
import time
from pathlib import Path

import requests
from dotenv import load_dotenv

load_dotenv()

GEMINI_API_KEY = os.getenv("GEMINI_API_KEY")
SUPABASE_URL = os.getenv("SUPABASE_URL")
SUPABASE_SERVICE_ROLE_KEY = os.getenv("SUPABASE_SERVICE_ROLE_KEY")
MODELS = {
    "pro": "gemini-3-pro-image-preview",
    "flash": "gemini-3.1-flash-image-preview",
    "wan": "alibaba/wan-2.7-pro/image-edit",
    "wan-std": "alibaba/wan-2.7/image-edit",
    "qwen-pro": "qwen/qwen-image-2.0-pro/edit",
    "qwen": "qwen/qwen-image-2.0/edit",
}
MODEL = MODELS["pro"]  # default
API_URL = None  # set dynamically

ATLAS_API_KEY = os.getenv("ATLAS_API_KEY")

BASE_OUTPUT_DIR = Path("scripts/test_images")
BASE_OUTPUT_DIR.mkdir(exist_ok=True)
OUTPUT_DIR = BASE_OUTPUT_DIR  # set per model in main()

# ── Reference image fetching ──

def fetch_reference_image(character_id: str) -> tuple[str, str] | None:
    """Fetch avatar from Supabase storage."""
    # Try curated character
    url = f"{SUPABASE_URL}/storage/v1/object/public/character-images/{character_id}/avatar.jpg"
    resp = requests.get(url, timeout=10)
    if resp.ok and len(resp.content) > 10000:
        return base64.b64encode(resp.content).decode(), resp.headers.get("content-type", "image/jpeg")

    # Try signed URL
    headers = {
        "apikey": SUPABASE_SERVICE_ROLE_KEY,
        "Authorization": f"Bearer {SUPABASE_SERVICE_ROLE_KEY}",
    }
    sign_resp = requests.post(
        f"{SUPABASE_URL}/storage/v1/object/sign/character-images/{character_id}/avatar.jpg",
        json={"expiresIn": 300},
        headers=headers,
        timeout=10,
    )
    if sign_resp.ok:
        signed = sign_resp.json().get("signedURL")
        if signed:
            img_resp = requests.get(f"{SUPABASE_URL}/storage/v1{signed}", timeout=10)
            if img_resp.ok and len(img_resp.content) > 10000:
                return base64.b64encode(img_resp.content).decode(), "image/jpeg"

    print(f"  ⚠ No reference image found for {character_id}")
    return None


# ── Character data ──

CHARACTERS = {
    "lena": {
        "physical": "22-year-old woman. Short dark hair with a colored streak. East Asian features. Sharp eyes, expressive face. Slim build.",
    },
    "nadia": {
        "physical": "28-year-old woman. Long wavy auburn hair. Green eyes. Fair skin with freckles. Slim, elegant posture.",
    },
    "leo": {
        "physical": "27-year-old man. Short brown hair, strong jaw. Italian-American features. Athletic build, broad shoulders.",
    },
    "marcus": {
        "physical": "31-year-old man. Dark skin. Short hair, warm brown eyes. Medium build, relaxed posture.",
    },
}

# ── Prompt variants ──

SCENES = [
    "at a cozy café with a latte, warm window light, pastry on the table",
    "walking on a city street, golden hour, buildings behind",
    "at a rooftop at sunset, wind in hair, city lights below",
    "cooking something messy in the kitchen, flour everywhere, laughing",
    "at a record shop, flipping through vinyl, focused expression",
    "rainy window behind, wrapped in a blanket, tea in hands",
    "sitting on a park bench with headphones, autumn leaves around",
    "at a farmers market, holding a bunch of flowers",
    "mirror selfie in a fitting room, trying something new",
    "lying on bed scrolling phone, lazy afternoon light through curtains",
]


def build_current_prompt(physical: str, scene: str) -> str:
    """Current prod prompt — for baseline comparison."""
    ref_instruction = (
        "This is a reference photo of the character. "
        "Match ONLY the face, facial features, hair COLOR, hair texture, skin tone, eye color, and body type. "
        "The hair color in this reference is the TRUE hair color — always use it, ignore any hair color mentioned in the scene text. "
        "The EYE COLOR in the reference is the TRUE eye color — match it exactly, never change it. "
        "Do NOT copy the outfit, accessories, jewelry, flowers, tattoos, or background from the reference — "
        "those should come entirely from the scene description. "
        "IMPORTANT QUALITY RULES: The character must have exactly two arms and two hands with five fingers each. "
        "No scars, cuts, scratches, wounds, bruises, bandages, or blemishes on the skin — "
        "the skin must be clean, smooth, and flawless. No extra limbs, no deformed hands, no missing fingers. "
        "This is a cute, friendly, attractive Pixar-style character — keep the look warm and appealing. "
        "If any animals or pets appear in the scene, match their breed, size, and coloring exactly as described in the text. "
        "Create a vivid scene with rich environment and atmospheric lighting — "
        "like a beautiful still from a Pixar movie. The scene should feel alive and specific, not a generic portrait. "
        "Generate this character in the following new scene: "
    )
    style = (
        "Pixar-style 3D render, smooth stylized skin, cinematic lighting, warm tones, "
        "expressive eyes, soft bokeh, polished animated film quality, single character only, "
        "NOT a grid, NOT multiple panels, upper body focus, rich detailed environment, "
        "warm appealing lighting, 3:4 portrait orientation."
    )
    safety = "Clean flawless skin, no scars, no scratches, no wounds, no blemishes. Correct anatomy: exactly 2 arms, 2 hands with 5 fingers each."

    return f"{ref_instruction}{physical}. {scene}. {style}. {safety}"


def build_minimal_prompt(physical: str, scene: str) -> str:
    """Minimal prompt — just essentials."""
    return (
        f"Same character as reference photo, new scene: {scene}. "
        f"Pixar 3D render, cinematic lighting, upper body, 3:4 portrait."
    )


def build_balanced_prompt(physical: str, scene: str) -> str:
    """Balanced — short ref instruction + scene + minimal style."""
    return (
        f"Reference photo shows the character. Match face, hair color, eyes, skin tone exactly. "
        f"Ignore outfit/background from reference. "
        f"New scene: {physical}. {scene}. "
        f"Pixar-style 3D, cinematic lighting, warm tones, upper body focus, 3:4 portrait. "
        f"Clean skin, correct anatomy."
    )


def build_scene_focused_prompt(physical: str, scene: str) -> str:
    """Scene-focused — minimal identity, rich scene description."""
    return (
        f"Same character as reference. New scene: {scene}. "
        f"Make the environment vivid and specific — like a still from a Pixar movie. "
        f"Pixar 3D render, cinematic lighting, 3:4 portrait."
    )


VARIANTS = {
    "current": build_current_prompt,
    "minimal": build_minimal_prompt,
    "balanced": build_balanced_prompt,
    "scene_focused": build_scene_focused_prompt,
}


# ── Atlas Cloud / WAN call ──

def generate_image_atlas(prompt: str, ref_image: tuple[str, str] | None) -> bytes | None:
    """Call Atlas Cloud WAN 2.7 image-edit API."""
    if not ATLAS_API_KEY:
        print("  ✗ ATLAS_API_KEY not set")
        return None

    headers = {
        "Content-Type": "application/json",
        "Authorization": f"Bearer {ATLAS_API_KEY}",
    }

    # Upload reference image first if we have one
    images = []
    if ref_image:
        # Upload as base64 data URI
        images.append(f"data:{ref_image[1]};base64,{ref_image[0]}")

    # Qwen uses WxH format, WAN uses 1K/2K
    if "qwen" in MODEL:
        size = "768*1024"  # 3:4 portrait
    else:
        size = "1K"

    data = {
        "model": MODEL,
        "prompt": prompt,
        "images": images,
        "size": size,
        "n": 1,
        "seed": -1,
        "enable_sync_mode": False,
        "enable_base64_output": False,
    }
    # Only WAN supports thinking_mode
    if "wan" in MODEL:
        data["thinking_mode"] = True

    # Step 1: Submit
    resp = requests.post(
        "https://api.atlascloud.ai/api/v1/model/generateImage",
        headers=headers,
        json=data,
        timeout=30,
    )

    if not resp.ok:
        print(f"  ✗ Atlas submit error {resp.status_code}: {resp.text[:200]}")
        return None

    result = resp.json()
    prediction_id = result.get("data", {}).get("id")
    if not prediction_id:
        print(f"  ✗ No prediction ID: {result}")
        return None

    print(f"  ⏳ Submitted: {prediction_id}")

    # Step 2: Poll
    poll_url = f"https://api.atlascloud.ai/api/v1/model/prediction/{prediction_id}"
    for _ in range(60):  # max 2 min
        time.sleep(3)
        poll_resp = requests.get(poll_url, headers={"Authorization": f"Bearer {ATLAS_API_KEY}"}, timeout=15)
        if not poll_resp.ok:
            continue
        poll_data = poll_resp.json().get("data", {})
        status = poll_data.get("status", "")

        if status in ("completed", "succeeded"):
            outputs = poll_data.get("outputs", [])
            if outputs:
                img_resp = requests.get(outputs[0], timeout=30)
                if img_resp.ok:
                    return img_resp.content
            print("  ✗ No output URL")
            return None
        elif status == "failed":
            print(f"  ✗ Failed: {poll_data.get('error', 'unknown')}")
            return None
        # else still processing

    print("  ✗ Timeout after 2 minutes")
    return None


# ── Gemini call ──

def generate_image(prompt: str, ref_image: tuple[str, str] | None) -> bytes | None:
    """Call Gemini image gen API."""
    parts = []

    if ref_image:
        parts.append({
            "inline_data": {
                "mime_type": ref_image[1],
                "data": ref_image[0],
            }
        })

    parts.append({"text": prompt})

    body = {
        "contents": [{"parts": parts}],
        "generationConfig": {
            "responseModalities": ["IMAGE"],
            "imageConfig": {"aspectRatio": "3:4"},
        },
    }

    api_url = f"https://generativelanguage.googleapis.com/v1beta/models/{MODEL}:generateContent"
    resp = requests.post(
        f"{api_url}?key={GEMINI_API_KEY}",
        json=body,
        timeout=60,
    )

    if not resp.ok:
        print(f"  ✗ Gemini error {resp.status_code}: {resp.text[:200]}")
        return None

    data = resp.json()
    candidates = data.get("candidates", [])
    if not candidates:
        print("  ✗ No candidates")
        return None

    for part in candidates[0].get("content", {}).get("parts", []):
        if "inlineData" in part:
            return base64.b64decode(part["inlineData"]["data"])

    print("  ✗ No image in response")
    return None


# ── Main ──

def main():
    parser = argparse.ArgumentParser(description="Test image generation prompts")
    parser.add_argument("--character", default="lena", help="Character ID")
    parser.add_argument("--variant", default="all", choices=["current", "minimal", "balanced", "scene_focused", "all"])
    parser.add_argument("--scene", type=int, default=0, help="Scene index (0-5)")
    parser.add_argument("--all-scenes", action="store_true", help="Generate all scenes for each variant")
    parser.add_argument("--model", default="pro", choices=["pro", "flash", "wan", "wan-std", "qwen", "qwen-pro"], help="Model: pro/flash (Gemini), wan/wan-std (Atlas WAN), qwen/qwen-pro (Qwen)")
    args = parser.parse_args()

    global MODEL, OUTPUT_DIR
    MODEL = MODELS[args.model]
    OUTPUT_DIR = BASE_OUTPUT_DIR / args.model
    OUTPUT_DIR.mkdir(exist_ok=True)
    print(f"Model: {MODEL}")
    print(f"Output: {OUTPUT_DIR}/")

    char_id = args.character
    char_data = CHARACTERS.get(char_id)
    if not char_data:
        print(f"Unknown character: {char_id}. Available: {', '.join(CHARACTERS.keys())}")
        return

    print(f"Fetching reference image for {char_id}...")
    ref = fetch_reference_image(char_id)

    variants = [args.variant] if args.variant != "all" else list(VARIANTS.keys())
    scenes = SCENES if args.all_scenes else [SCENES[args.scene]]

    for variant_name in variants:
        build_fn = VARIANTS[variant_name]
        for i, scene in enumerate(scenes):
            prompt = build_fn(char_data["physical"], scene)

            print(f"\n{'='*60}")
            print(f"Variant: {variant_name} | Scene {i}: {scene[:50]}...")
            print(f"Prompt length: {len(prompt)} chars")
            print(f"Prompt: {prompt[:200]}...")
            print(f"Generating...")

            start = time.time()
            if args.model in ("wan", "wan-std", "qwen", "qwen-pro"):
                image_bytes = generate_image_atlas(prompt, ref)
            else:
                image_bytes = generate_image(prompt, ref)
            elapsed = time.time() - start

            if image_bytes:
                # Detect format from magic bytes
                ext = "png" if image_bytes[:4] == b'\x89PNG' else "jpg"
                basename = f"{char_id}_scene{i}_{variant_name}"
                img_path = OUTPUT_DIR / f"{basename}.{ext}"
                img_path.write_bytes(image_bytes)

                # Save prompt as txt alongside
                txt_path = OUTPUT_DIR / f"{basename}.txt"
                txt_path.write_text(f"Model: {MODEL}\nTime: {elapsed:.1f}s\nScene: {scene}\n\nFull prompt:\n{prompt}")

                print(f"  ✓ {img_path.name} ({len(image_bytes)//1024}KB, {elapsed:.1f}s)")
            else:
                print(f"  ✗ Failed ({elapsed:.1f}s)")

            time.sleep(1)  # Rate limit

    print(f"\n{'='*60}")
    print(f"Done! Images in {OUTPUT_DIR}/")
    print(f"Compare variants side by side.")


if __name__ == "__main__":
    main()
