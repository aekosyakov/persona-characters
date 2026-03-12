#!/usr/bin/env python3
"""
Persona AI Character Image Generator (v2)

Generates character images for the Persona AI mobile app using OpenAI's GPT Image API.
Reads character visual DNA from JSON files instead of inline Python dicts.

Requirements:
    pip install openai Pillow python-dotenv

Usage:
    # Preview all prompts for Sofia (no API calls)
    python generate_images.py --characters sofia --dry-run

    # Generate Sofia avatars, 3 variations each
    python generate_images.py --characters sofia --types avatar_default avatar_hires

    # Generate all images for all characters
    python generate_images.py --characters all

    # Generate specific characters, 2 variations, medium quality
    python generate_images.py --characters sofia maya kai --variations 2 --quality medium

    # Custom output directory
    python generate_images.py --characters sofia --output ./my-images

    # Generate gallery images for a specific relationship path
    python generate_images.py --characters sofia --types gallery --gallery-path flirt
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

# Auto-load .env from script dir or parent dirs
try:
    from dotenv import load_dotenv
    _script_dir = Path(__file__).resolve().parent
    _loaded = False
    for _candidate in [_script_dir, _script_dir.parent, Path.cwd()]:
        for _env_name in [".env", ".env.development"]:
            _env_file = _candidate / _env_name
            if _env_file.is_file():
                load_dotenv(_env_file)
                _loaded = True
        if _loaded:
            break
except ImportError:
    pass  # dotenv is optional; user can set env vars directly

# Defer heavy imports -- checked in main() before actual use
OpenAI = None
Image = None
genai = None
genai_types = None


def _ensure_openai():
    global OpenAI
    if OpenAI is not None:
        return
    try:
        from openai import OpenAI as _OpenAI
        OpenAI = _OpenAI
    except ImportError:
        print("Error: openai package required. Install with: pip install openai")
        sys.exit(1)


def _ensure_gemini():
    global genai, genai_types
    if genai is not None:
        return
    try:
        from google import genai as _genai
        from google.genai import types as _types
        genai = _genai
        genai_types = _types
    except ImportError:
        print("Error: google-genai package required. Install with: pip install google-genai")
        sys.exit(1)


def _ensure_pillow():
    global Image
    if Image is not None:
        return
    try:
        from PIL import Image as _Image
        Image = _Image
    except ImportError:
        print("Error: Pillow package required. Install with: pip install Pillow")
        sys.exit(1)


# ── Paths ────────────────────────────────────────────────────────────────────

SCRIPT_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = SCRIPT_DIR.parent.parent
CHARACTERS_DIR = PROJECT_ROOT / "characters"
SHARED_DIR = CHARACTERS_DIR / "_shared"


# ── Load shared config ───────────────────────────────────────────────────────

def _load_json(path):
    """Load a JSON file and return its contents."""
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def load_style_directive():
    """Load style_directive.json from _shared/."""
    return _load_json(SHARED_DIR / "style_directive.json")


def load_image_types():
    """Load image_types.json from _shared/."""
    return _load_json(SHARED_DIR / "image_types.json")


def discover_characters():
    """Scan characters/*/visual_dna.json and return dict of {id: visual_dna}."""
    characters = {}
    for dna_path in sorted(CHARACTERS_DIR.glob("*/visual_dna.json")):
        char_id = dna_path.parent.name
        if char_id.startswith("_"):
            continue
        characters[char_id] = _load_json(dna_path)
    return characters


# ── Prompt Helpers ───────────────────────────────────────────────────────────
#
# KEY DESIGN: GPT image models anchor hard on common prefixes and character names,
# producing near-identical images despite different descriptions. To force real
# visual diversity:
#   1. NO character name in prompt (it anchors the model to one "look")
#   2. Lead with what's DIFFERENT (outfit, hair, pose) before common traits
#   3. Keep style directive SHORT -- long common text drowns out variation
#   4. Use completely different FRAMING per variation (close-up vs 3/4 vs action)
#   5. Add a unique random seed phrase to break caching/similarity

# Loaded at module init
_STYLE_DATA = None
_STYLE_SHORT = None
_SEED_PHRASES = None


def _init_style():
    """Lazy-load style data on first use."""
    global _STYLE_DATA, _STYLE_SHORT, _SEED_PHRASES
    if _STYLE_DATA is None:
        _STYLE_DATA = load_style_directive()
        _STYLE_SHORT = _STYLE_DATA["style_short"]
        _SEED_PHRASES = _STYLE_DATA["seed_phrases"]


def _pick(pool, idx):
    """Pick from a pool by index, wrapping around."""
    return pool[idx % len(pool)]


def _seed():
    """Random seed phrase to break model similarity patterns."""
    _init_style()
    return random.choice(_SEED_PHRASES)


def _style():
    """Get the short style directive string."""
    _init_style()
    return _STYLE_SHORT


# Map gallery path keys to relationship type IDs
_PATH_TO_REL_TYPE = {"flirt": "flirt", "friendship": "friend"}
_REL_TINT_CACHE = None


def _load_relationship_tint(gallery_path):
    """Load image_tint directives for a gallery path from shared config."""
    global _REL_TINT_CACHE
    if _REL_TINT_CACHE is None:
        rt_path = SHARED_DIR / "relationship_types.json"
        if rt_path.exists():
            data = _load_json(rt_path)
            _REL_TINT_CACHE = {rt["id"]: rt.get("image_tint") for rt in data.get("relationship_types", [])}
        else:
            _REL_TINT_CACHE = {}
    rel_id = _PATH_TO_REL_TYPE.get(gallery_path, gallery_path)
    return _REL_TINT_CACHE.get(rel_id)


# ── Avatar Default: drastically different framings ───────────────────────────

def build_prompt_avatar_default(c, var_idx):
    hair = _pick(c["hair_variants"], var_idx)
    outfit = _pick(c["outfit_variants"], var_idx)
    style = _style()
    ethnicity = c.get("ethnicity", "")
    eth_str = f" {ethnicity}" if ethnicity else ""

    framings = [
        # v1: Classic front-facing
        (
            f"A {c['age']}-year-old{eth_str} {c['noun']} with {hair}, {c['eyes']}, {c['skin']}. "
            f"Wearing {outfit}. Friendly smile, looking straight at viewer, shoulders-up portrait. "
            f"Soft bokeh background, {style}, {c['color_primary']} tones."
        ),
        # v2: Three-quarter turn, over-shoulder glance
        (
            f"Three-quarter view portrait of a{eth_str} {c['noun']}, turned to the right, glancing back at viewer with a knowing smile. "
            f"{hair}, {c['eyes']}, {c['skin']}. Wearing {outfit}. "
            f"Blurred warm background, {style}, {c['color_primary']} accent."
        ),
        # v3: Close-up, hand in frame
        (
            f"Close-up portrait, face fills most of the frame. {c['age']}-year-old{eth_str} {c['noun']} resting chin on hand, "
            f"gazing at viewer with warm curiosity. {hair}, {c['eyes']}, {c['skin']}. "
            f"Wearing {outfit}. Soft cinematic background, {style}, soft {c['color_primary']} glow."
        ),
        # v4: Playful, slightly from below
        (
            f"Slightly low-angle portrait of a young{eth_str} {c['noun']} waving at the viewer with one hand, playful grin. "
            f"{hair}, {c['eyes']}, {c['skin']}. Wearing {outfit}. "
            f"Head tilted, energetic pose. Blurred background, {style}, {c['color_primary']} highlights."
        ),
        # v5: Thoughtful side profile
        (
            f"Side profile portrait turning slightly toward camera, contemplative half-smile. "
            f"A{eth_str} {c['noun']} with {hair}, {c['eyes']}, {c['skin']}. Wearing {outfit}. "
            f"Wind slightly moving hair. Warm bokeh background, {style}, warm {c['color_primary']} light."
        ),
    ]
    return _pick(framings, var_idx)


# ── Avatar Hi-Res: different poses and compositions ──────────────────────────

def build_prompt_avatar_hires(c, var_idx):
    hair = _pick(c["hair_variants"], var_idx)
    outfit = _pick(c["outfit_variants"], var_idx)
    style = _style()

    framings = [
        # v1: Relaxed, hands visible
        (
            f"High-resolution portrait, chest up. {c['age']}-year-old {c['noun']}, relaxed posture, "
            f"one hand adjusting collar, confident gentle expression. "
            f"{hair}, {c['eyes']}, {c['skin']}, {c['build']}. Wearing {outfit}. "
            f"Transparent background, {style}, {c['color_primary']} accent, detailed shading. {_seed()}"
        ),
        # v2: Arms crossed, smirk
        (
            f"Detailed upper body portrait. A {c['noun']} with arms casually crossed, leaning slightly back, "
            f"confident smirk, direct eye contact with viewer. "
            f"{hair}, {c['eyes']}, {c['skin']}. Wearing {outfit}. {c['defining']}. "
            f"Transparent background, {style}, {c['color_primary']} glow, high resolution. {_seed()}"
        ),
        # v3: Candid moment, touching hair
        (
            f"Candid-style portrait capturing a natural moment. {c['noun']} tucking hair behind ear, "
            f"genuine warm smile, eyes crinkled slightly. Chest up framing. "
            f"{hair}, {c['eyes']}, {c['skin']}, {c['build']}. Wearing {outfit}. "
            f"Transparent background, {style}, {c['color_secondary']} warm tones. {_seed()}"
        ),
        # v4: Looking up from reading
        (
            f"Portrait of a {c['noun']} who just looked up, surprised and pleased to see someone. "
            f"Head slightly tilted up, eyebrows raised, open friendly expression. Chest up. "
            f"{hair}, {c['eyes']}, {c['skin']}. Wearing {outfit}. "
            f"Transparent background, {style}, soft {c['color_primary']} backlighting. {_seed()}"
        ),
        # v5: Mysterious, partially turned away
        (
            f"Portrait from chest up, {c['noun']} turned partially away from camera, looking back with "
            f"an intriguing half-smile. Dramatic angle. "
            f"{hair}, {c['eyes']}, {c['skin']}, {c['build']}. Wearing {outfit}. "
            f"Transparent background, {style}, split lighting {c['color_primary']} and {c['color_secondary']}. {_seed()}"
        ),
    ]
    return _pick(framings, var_idx)


# ── Profile Header: completely different scenes ──────────────────────────────

def build_prompt_profile_header(c, var_idx):
    hair = _pick(c["hair_variants"], var_idx)
    outfit = _pick(c["outfit_variants"], var_idx)
    scene = _pick(c["scene_variants"], var_idx)
    style = _style()
    palette = scene.get("palette", f"{c['color_primary']} tones")
    return (
        f"{scene['pose']}. A {c['age']}-year-old {c['noun']} in {scene['setting']}. "
        f"{hair}, {c['eyes']}, {c['skin']}, {c['build']}. Wearing {outfit}. "
        f"{scene['bg']}. {scene['mood']} mood. Color palette: {palette}. "
        f"3/4 body shot, cinematic lighting, detailed background, {style}, 3:4 composition. {_seed()}"
    )


# ── Chat Avatar: bold simple variations ──────────────────────────────────────

def build_prompt_chat_avatar(c, var_idx):
    hair = _pick(c["hair_variants"], var_idx)
    outfit = _pick(c["outfit_variants"], var_idx)
    style = _style()

    framings = [
        (
            f"Tiny icon portrait, head only, centered. {c['noun']} with {hair}, {c['eyes']}. "
            f"Wearing {outfit}. Small friendly smile. "
            f"Transparent background, {style}, {c['color_primary']} accent, bold simple features. {_seed()}"
        ),
        (
            f"Minimal avatar icon. {c['noun']}, {hair}, {c['eyes']}, neutral curious expression, "
            f"one eyebrow slightly raised. Wearing {outfit}. Head and neck only. "
            f"Transparent background, {style}, clean readable at small size. {_seed()}"
        ),
        (
            f"Simple character icon, face and shoulders. {c['noun']} with {hair}, {c['eyes']}, "
            f"warm genuine grin. Wearing {outfit}. Bold linework, high contrast. "
            f"Transparent background, {style}, {c['color_primary']} tones. {_seed()}"
        ),
    ]
    return _pick(framings, var_idx)


# ── Paywall Sad: very different emotional expressions ────────────────────────

def build_prompt_paywall_sad(c, var_idx):
    hair = _pick(c["hair_variants"], var_idx)
    outfit = _pick(c["outfit_variants"], var_idx)
    style = _style()

    framings = [
        # v1: Looking down, hand on chest
        (
            f"Emotional portrait. {c['noun']} looking down sadly, one hand pressed to chest, "
            f"disappointed gentle eyes, slight pout. {hair}, {c['eyes']}, {c['skin']}. "
            f"Wearing {outfit}. Shoulders up, transparent background, "
            f"{style}, melancholic {c['color_primary']} lighting. {_seed()}"
        ),
        # v2: Self-hug, looking away
        (
            f"A lonely {c['noun']} hugging herself, arms wrapped around body, looking away to the side. "
            f"Wistful expression, trying not to cry. {hair}, {c['eyes']}, {c['skin']}. "
            f"Wearing {outfit}. Upper body, transparent background, "
            f"{style}, soft emotional lighting. {_seed()}"
        ),
        # v3: Reaching toward viewer
        (
            f"Portrait of a {c['noun']} reaching one hand forward toward the viewer, as if trying to hold on. "
            f"Pleading hopeful-sad eyes, bittersweet half-smile. {hair}, {c['eyes']}, {c['skin']}. "
            f"Wearing {outfit}. Transparent background, "
            f"{style}, warm dim {c['color_primary']} tones, emotional. {_seed()}"
        ),
        # v4: Holding object for comfort
        (
            f"Sad {c['noun']} clutching a book close to chest like a comfort object, head slightly bowed, "
            f"peering up at viewer with big hopeful-sad eyes. {hair}, {c['eyes']}, {c['skin']}. "
            f"Wearing {outfit}. Shoulders up, transparent background, "
            f"{style}, moody soft lighting. {_seed()}"
        ),
        # v5: Eyes closed, accepting
        (
            f"Peaceful sadness. A {c['noun']} with eyes gently closed, slight frown, "
            f"hands clasped together, accepting a goodbye. {hair}, {c['eyes']}, {c['skin']}. "
            f"Wearing {outfit}. Upper body portrait, transparent background, "
            f"{style}, {c['color_primary']} melancholic glow. {_seed()}"
        ),
    ]
    return _pick(framings, var_idx)


# ── Level-Up Happy: different celebration styles ─────────────────────────────

def build_prompt_level_up_happy(c, var_idx):
    hair = _pick(c["hair_variants"], var_idx)
    outfit = _pick(c["outfit_variants"], var_idx)
    style = _style()

    framings = [
        # v1: Fist pump
        (
            f"Excited {c['noun']} doing a fist pump celebration, eyes sparkling with joy, big open smile! "
            f"{hair}, {c['eyes']}, {c['skin']}. Wearing {outfit}. "
            f"Dynamic energetic pose, transparent background, "
            f"{style}, bright warm {c['color_primary']} accent. {_seed()}"
        ),
        # v2: Laughing hard
        (
            f"A {c['noun']} laughing joyfully with eyes squeezed shut, head thrown back slightly, "
            f"open-mouth genuine laugh. {hair}, {c['skin']}. Wearing {outfit}. "
            f"Upper body, transparent background, "
            f"{style}, cheerful warm lighting. {_seed()}"
        ),
        # v3: Peace sign / thumbs up
        (
            f"Happy {c['noun']} flashing a peace sign at the viewer, beaming proud wide smile, "
            f"eyes wide with excitement. {hair}, {c['eyes']}, {c['skin']}. Wearing {outfit}. "
            f"Shoulders up, transparent background, "
            f"{style}, vibrant {c['color_primary']} glow. {_seed()}"
        ),
        # v4: Surprised delight, hands on cheeks
        (
            f"Delighted surprise! A {c['noun']} with both hands on cheeks, mouth open in happy shock, "
            f"sparkling wide eyes. {hair}, {c['eyes']}, {c['skin']}. Wearing {outfit}. "
            f"Expressive animated pose, transparent background, "
            f"{style}, bright joyful lighting. {_seed()}"
        ),
        # v5: Waving enthusiastically
        (
            f"A {c['noun']} waving enthusiastically at the viewer with one hand high, other hand on hip, "
            f"confident happy grin. {hair}, {c['eyes']}, {c['skin']}. Wearing {outfit}. "
            f"Upper body, transparent background, "
            f"{style}, warm {c['color_primary']} highlights. {_seed()}"
        ),
    ]
    return _pick(framings, var_idx)


# ── Gallery: scene-based with relationship path mood ─────────────────────────

def build_prompt_gallery(c, var_idx, gallery_path="flirt"):
    hair = _pick(c["hair_variants"], var_idx)
    outfit = _pick(c["outfit_variants"], var_idx)
    scene = _pick(c["scene_variants"], var_idx)
    style = _style()
    palette = scene.get("palette", f"{c['color_primary']} tones")

    path_moods = {
        "flirt": {
            "tone": "intimate, warm, romantic",
            "expression": "soft affectionate gaze toward viewer, gentle smile, slightly blushing",
            "lighting": "warm golden hour glow, soft bokeh background",
        },
        "friendship": {
            "tone": "casual, fun, genuine",
            "expression": "wide genuine grin, relaxed and happy, playful energy",
            "lighting": "bright natural daylight, lively atmosphere",
        },
    }
    mood = path_moods.get(gallery_path, path_moods["flirt"])

    return (
        f"{scene['pose']}. A {c['age']}-year-old {c['noun']} in {scene['setting']}. "
        f"{hair}, {c['eyes']}, {c['skin']}, {c['build']}. Wearing {outfit}. "
        f"{mood['expression']}. {scene['bg']}. "
        f"Mood: {mood['tone']}. {mood['lighting']}. Color palette: {palette}. "
        f"Full scene, cinematic composition, detailed background, {style}, 3:4 aspect ratio. {_seed()}"
    )


# ── Gallery (manifest-driven): uses gallery_manifest.json descriptions ───────

def build_prompt_gallery_manifest(c, var_idx, char_id=None, gallery_path="flirt", gallery_tier="tier1", gallery_image_idx=0):
    """Build prompt from gallery_manifest.json — character-focused, soft background."""
    if not char_id:
        return build_prompt_gallery(c, var_idx, gallery_path=gallery_path)

    manifest_path = CHARACTERS_DIR / char_id / "gallery_manifest.json"
    if not manifest_path.exists():
        return build_prompt_gallery(c, var_idx, gallery_path=gallery_path)

    manifest = _load_json(manifest_path)
    path_data = manifest.get(gallery_path, {})
    tier_data = path_data.get(gallery_tier, {})
    images = tier_data.get("images", [])

    if gallery_image_idx >= len(images):
        return build_prompt_gallery(c, var_idx, gallery_path=gallery_path)

    img = images[gallery_image_idx]
    # Use hashlib for deterministic unique hair per image
    import hashlib
    h = hashlib.md5(img["id"].encode()).hexdigest()
    hair_idx = int(h[:8], 16)
    hair = _pick(c["hair_variants"], hair_idx)
    style = _style()

    # Character identity: compact, just key visual identifiers
    ethnicity = c.get("ethnicity", "")
    eth_str = f" {ethnicity}" if ethnicity else ""
    identity = f"A {c['age']}-year-old{eth_str} {c['noun']} with {hair}, {c['eyes']}, {c['skin']}"

    # Relationship-specific image tint
    tint = _load_relationship_tint(gallery_path)
    if tint:
        lighting = tint["lighting"]
        tint_suffix = f" Mood: {tint['mood']}. Color palette: {tint['palette_bias']}."
    else:
        lighting = "warm appealing lighting"
        tint_suffix = ""

    return (
        f"{identity}. {img['alt']}. "
        f"{img['style']}. {style}, upper body focus, "
        f"soft bokeh background, {lighting}, 3:4 portrait."
        f"{tint_suffix}"
    )


# ── Neutral: no character face, objects/scenes only ──────────────────────────

def build_prompt_neutral(c, var_idx, char_id=None):
    """Build neutral photo prompt from character's chat_photos_manifest or generic fallback."""
    style = _style()

    if char_id:
        manifest_path = CHARACTERS_DIR / char_id / "chat_photos_manifest.json"
        if manifest_path.exists():
            photos_manifest = _load_json(manifest_path)
            neutrals = photos_manifest.get("neutral", [])
            if neutrals:
                photo = _pick(neutrals, var_idx)
                return (
                    f"{photo['description']}. No people, no face, no hands. "
                    f"Photographic style, {c['color_primary']} and {c['color_secondary']} accents. {_seed()}"
                )

    # Fallback to generic scenes
    scenes = [
        (
            f"A cozy desk scene from above: an open notebook with handwritten notes, "
            f"a warm cup of coffee, a pen, and scattered {c['color_primary']} sticky notes. "
            f"Soft warm ambient lighting. No people, no face, no hands. "
            f"Photographic style, overhead flat lay, {c['color_primary']} and {c['color_secondary']} accents. {_seed()}"
        ),
        (
            f"A window sill with a small potted plant, a half-read book, and rain drops on the glass. "
            f"Moody evening light, blurred city lights outside. No people, no face. "
            f"Photographic style, {c['color_primary']} color grading. {_seed()}"
        ),
        (
            f"Close-up of a pair of headphones resting on a stack of vinyl records, "
            f"warm lamp light in the background. No people, no face, no hands. "
            f"Photographic still life, {c['color_secondary']} warm tones. {_seed()}"
        ),
        (
            f"A view through a cafe window: condensation on the glass, warm light inside, "
            f"blurred {c['color_primary']} neon sign reflection. Evening atmosphere. "
            f"No people visible, no face. Photographic style, cinematic mood. {_seed()}"
        ),
        (
            f"A cozy reading nook: a blanket draped over an armchair, an open book face-down, "
            f"fairy lights strung above, a mug of tea. No people, no face, no hands. "
            f"Photographic style, warm {c['color_primary']} and {c['color_secondary']} tones. {_seed()}"
        ),
    ]
    return _pick(scenes, var_idx)


# ── Pet: animal photos matching character's personality ──────────────────────

def build_prompt_pet(c, var_idx, char_id=None):
    """Build pet photo prompt from character's actual pet data or generic fallback."""
    style = _style()

    if char_id:
        profile_path = CHARACTERS_DIR / char_id / "profile.json"
        manifest_path = CHARACTERS_DIR / char_id / "chat_photos_manifest.json"

        if profile_path.exists() and manifest_path.exists():
            profile = _load_json(profile_path)
            pet = profile.get("pet", {})

            if pet.get("has_pet"):
                photos_manifest = _load_json(manifest_path)
                pet_section = photos_manifest.get("pet")
                if pet_section and isinstance(pet_section, dict):
                    pet_photos = pet_section.get("photos", [])
                    if pet_photos:
                        photo = _pick(pet_photos, var_idx)
                        return (
                            f"{photo['description']}. Photographic style, warm tones, "
                            f"detailed animal portrait. No human face. {_seed()}"
                        )

    # Fallback to generic pets
    pets = [
        (
            f"A cute fluffy cat curled up on a {c['color_primary']} blanket, sleeping peacefully. "
            f"Soft warm indoor light, cozy atmosphere. Close-up, photographic style. "
            f"No people, no human face. {_seed()}"
        ),
        (
            f"A small dog with floppy ears looking up at the camera with big eyes, "
            f"sitting on a wooden floor. {c['color_primary']} collar. Natural indoor lighting. "
            f"Photographic pet portrait, adorable expression. No human face. {_seed()}"
        ),
        (
            f"A tabby cat sitting on a windowsill watching birds outside, "
            f"afternoon sunlight streaming in. {c['color_primary']} cushion underneath. "
            f"Candid pet photo, warm tones. No people, no human face. {_seed()}"
        ),
        (
            f"A puppy playing with a {c['color_primary']} toy on a grassy lawn, mid-action shot. "
            f"Bright natural daylight, shallow depth of field. "
            f"Photographic style, joyful energy. No human face. {_seed()}"
        ),
        (
            f"A fluffy rabbit with soft fur sitting next to a small {c['color_primary']} flower pot. "
            f"Gentle indoor light, clean minimal background. "
            f"Photographic pet portrait, adorable and calm. No human face. {_seed()}"
        ),
    ]
    return _pick(pets, var_idx)


# ── Selfie: close-up character portrait, phone-selfie style ─────────────────

def build_prompt_selfie(c, var_idx):
    hair = _pick(c["hair_variants"], var_idx)
    outfit = _pick(c["outfit_variants"], var_idx)
    style = _style()

    framings = [
        # v1: Classic selfie, slight arm visible
        (
            f"Phone selfie of a {c['age']}-year-old {c['noun']}, front-facing camera angle from slightly above. "
            f"{hair}, {c['eyes']}, {c['skin']}. Wearing {outfit}. "
            f"Natural warm smile, looking directly into camera, one arm extended holding phone (arm slightly visible at bottom edge). "
            f"{style}, casual candid phone photo feel, natural indoor lighting, {c['color_primary']} tones. {_seed()}"
        ),
        # v2: Outdoor selfie, golden hour
        (
            f"Outdoor selfie photo, golden hour sunlight. A {c['noun']} holding phone up, "
            f"wind catching hair, genuine happy expression, squinting slightly from sun. "
            f"{hair}, {c['eyes']}, {c['skin']}. Wearing {outfit}. "
            f"Blurred outdoor background, {style}, warm natural lighting, selfie composition. {_seed()}"
        ),
        # v3: Mirror selfie
        (
            f"Mirror selfie, bathroom or bedroom mirror. A {c['noun']} holding phone at chest level, "
            f"relaxed casual pose, soft natural expression. "
            f"{hair}, {c['eyes']}, {c['skin']}. Wearing {outfit}. "
            f"Phone visible in reflection, {style}, ambient indoor light, {c['color_primary']} accents. {_seed()}"
        ),
        # v4: Close-up face selfie, cozy setting
        (
            f"Super close-up selfie, face filling most of frame. {c['age']}-year-old {c['noun']} "
            f"with a mischievous grin, one eyebrow slightly raised. "
            f"{hair}, {c['eyes']}, {c['skin']}. Wearing {outfit}. "
            f"Warm cozy background blurred, {style}, phone camera perspective, {c['color_secondary']} warm tones. {_seed()}"
        ),
        # v5: Group-style selfie (character alone but arm extended wide)
        (
            f"Wide-angle selfie of a {c['noun']}, arm stretched far to fit scenery. "
            f"Excited expression, big smile, interesting location behind. "
            f"{hair}, {c['eyes']}, {c['skin']}. Wearing {outfit}. "
            f"Scenic background slightly distorted by wide lens, {style}, bright daylight, {c['color_primary']} highlights. {_seed()}"
        ),
    ]
    return _pick(framings, var_idx)


# ── Prompt Builder Registry ──────────────────────────────────────────────────

PROMPT_BUILDERS = {
    "avatar_default": build_prompt_avatar_default,
    "avatar_hires": build_prompt_avatar_hires,
    "profile_header": build_prompt_profile_header,
    "chat_avatar": build_prompt_chat_avatar,
    "paywall_sad": build_prompt_paywall_sad,
    "level_up_happy": build_prompt_level_up_happy,
    "gallery": build_prompt_gallery,
    "gallery_manifest": build_prompt_gallery_manifest,
    "neutral": build_prompt_neutral,
    "pet": build_prompt_pet,
    "selfie": build_prompt_selfie,
}


# ── Core logic ───────────────────────────────────────────────────────────────

def generate_image(client, prompt, gen_size, quality, background, model):
    """Call OpenAI images.generate and return raw PNG bytes."""
    _ensure_openai()
    params = {
        "model": model,
        "prompt": prompt,
        "size": gen_size,
        "quality": quality,
        "output_format": "png",
        "n": 1,
    }
    if background == "transparent":
        params["background"] = "transparent"

    response = client.images.generate(**params)
    item = response.data[0]
    if not item.b64_json:
        raise RuntimeError("API returned no b64_json data")

    return base64.b64decode(item.b64_json), getattr(item, "revised_prompt", "")


# Map gen_size (WxH) to Gemini aspect ratio
_GEMINI_ASPECT_MAP = {
    "1024x1024": "1:1",
    "1024x1536": "3:4",   # closest to 2:3
    "1536x1024": "4:3",
}

# Map gen_size to Gemini image_size
_GEMINI_SIZE_MAP = {
    "1024x1024": "1024x1024",
    "1024x1536": "896x1280",    # Gemini 3:4 at ~1K
    "1536x1024": "1280x896",
}


def generate_image_gemini(client, prompt, gen_size, quality, background, model, reference_image=None):
    """Call Gemini generate_content with image output and return raw PNG bytes.
    Includes automatic retry on 429 rate-limit errors (up to 3 retries).
    If reference_image (PIL Image) is provided, it's sent as visual context for consistency."""
    _ensure_gemini()
    _ensure_pillow()

    aspect = _GEMINI_ASPECT_MAP.get(gen_size, "3:4")

    # Quality rules appended to every prompt
    quality_rules = (
        " Clean flawless skin, no scars, no scratches, no wounds, no blemishes. "
        "Correct anatomy: exactly 2 arms, 2 hands with 5 fingers each."
    )

    # Build contents: reference image + text prompt
    if reference_image is not None:
        contents = [
            "This is a reference photo of the character. Match ONLY the face, facial features, hair COLOR, "
            "hair texture, skin tone, eye color, and body type. The hair color in this reference is the TRUE "
            "hair color — always use it, ignore any hair color mentioned in the scene text. "
            "Do NOT copy the outfit, accessories, jewelry, flowers, "
            "tattoos, or background from the reference. "
            "IMPORTANT: No scars, cuts, scratches, wounds, or blemishes on skin. No extra limbs or deformed hands. "
            "Generate this character in the following new scene: " + prompt + quality_rules,
            reference_image,
        ]
    else:
        contents = [prompt + quality_rules]

    max_retries = 3
    for attempt in range(max_retries + 1):
        try:
            response = client.models.generate_content(
                model=model,
                contents=contents,
                config=genai_types.GenerateContentConfig(
                    response_modalities=["IMAGE"],
                    image_config=genai_types.ImageConfig(
                        aspect_ratio=aspect,
                    ),
                ),
            )

            # Extract image from response parts
            for part in response.candidates[0].content.parts:
                if part.inline_data is not None:
                    img_bytes = part.inline_data.data
                    img = Image.open(BytesIO(img_bytes))
                    buf = BytesIO()
                    img.save(buf, format="PNG")
                    return buf.getvalue(), ""

            raise RuntimeError("Gemini API returned no image data")

        except Exception as e:
            err_str = str(e)
            if "429" in err_str or "RESOURCE_EXHAUSTED" in err_str:
                if attempt < max_retries:
                    wait = 10 * (attempt + 1)
                    print(f" rate limited, retrying in {wait}s...", end="", flush=True)
                    time.sleep(wait)
                    continue
            raise


def resize_image(png_bytes, target_w, target_h):
    """Resize PNG bytes to target dimensions using Pillow. Returns PNG bytes."""
    _ensure_pillow()
    img = Image.open(BytesIO(png_bytes))
    resized = img.resize((target_w, target_h), Image.LANCZOS)
    buf = BytesIO()
    resized.save(buf, format="PNG")
    return buf.getvalue()


def fmt_bytes(n):
    if n < 1024:
        return f"{n}B"
    return f"{n // 1024}KB"


# ── CLI ──────────────────────────────────────────────────────────────────────

def build_parser(characters, image_types):
    char_names = ", ".join(characters.keys()) if characters else "(none found)"
    type_names = ", ".join(image_types.keys())

    p = argparse.ArgumentParser(
        description="Persona AI Character Image Generator (v2 - JSON-driven)",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=f"""
Examples:
  %(prog)s --characters sofia --dry-run
  %(prog)s --characters sofia maya --types avatar_default paywall_sad
  %(prog)s --characters all --variations 3 --quality high
  %(prog)s --characters kai --output ./kai-images
  %(prog)s --characters sofia --types gallery --gallery-path flirt
        """,
    )
    p.add_argument(
        "--characters",
        nargs="+",
        default=["all"],
        help=f"Characters to generate. Use 'all' for everyone. Discovered: {char_names}",
    )
    p.add_argument(
        "--types",
        nargs="+",
        default=["all"],
        help=f"Image types to generate. Use 'all' for all types. Choices: {type_names}",
    )
    p.add_argument(
        "--variations",
        type=int,
        default=3,
        help="Number of variations per image type (default: 3)",
    )
    p.add_argument(
        "--quality",
        choices=["auto", "high", "medium", "low"],
        default="high",
        help="Image quality (default: high)",
    )
    p.add_argument(
        "--provider",
        choices=["openai", "gemini"],
        default="openai",
        help="Image generation provider (default: openai)",
    )
    p.add_argument(
        "--model",
        default=None,
        help="Image model override. Defaults: openai=gpt-image-1.5, gemini=gemini-3-pro-image-preview",
    )
    p.add_argument(
        "--output",
        default=str(CHARACTERS_DIR / "output" / "persona-images"),
        help="Output directory (default: characters/output/persona-images)",
    )
    p.add_argument(
        "--delay",
        type=float,
        default=2.0,
        help="Delay in seconds between API calls (default: 2.0)",
    )
    p.add_argument(
        "--dry-run",
        action="store_true",
        help="Print prompts without calling the API",
    )
    p.add_argument(
        "--api-key",
        default=os.environ.get("OPENAI_API_KEY"),
        help="OpenAI API key (default: OPENAI_API_KEY env var)",
    )
    p.add_argument(
        "--gallery-path",
        choices=["flirt", "friendship"],
        default="flirt",
        help="Relationship path for gallery images (default: flirt)",
    )
    p.add_argument(
        "--gallery-tier",
        choices=["tier1", "tier2", "tier3", "tier4"],
        default="tier1",
        help="Gallery tier for manifest-based generation (default: tier1)",
    )
    p.add_argument(
        "--gallery-image-index",
        type=int,
        default=0,
        dest="gallery_image_idx",
        help="Image index within a gallery tier (default: 0)",
    )
    p.add_argument(
        "--reference-dir",
        default=None,
        help="Directory with reference avatar images ({char_id}.png) for face consistency",
    )
    return p


def resolve_names(raw_list, valid_map, label):
    """Expand 'all' and validate names against a dict of valid options."""
    if raw_list == ["all"] or "all" in raw_list:
        return list(valid_map.keys())
    for name in raw_list:
        if name not in valid_map:
            print(f"Error: unknown {label} '{name}'. Valid: {', '.join(valid_map.keys())}")
            sys.exit(1)
    return raw_list


# ── Main ─────────────────────────────────────────────────────────────────────

def main():
    # Discover characters from JSON files
    characters = discover_characters()
    if not characters:
        print("Error: No characters found. Expected visual_dna.json files in characters/*/")
        print(f"  Looked in: {CHARACTERS_DIR}")
        sys.exit(1)

    # Load image type definitions
    image_types = load_image_types()

    parser = build_parser(characters, image_types)
    args = parser.parse_args()

    char_ids = resolve_names(args.characters, characters, "character")
    type_ids = resolve_names(args.types, image_types, "image type")

    # Validate that we have prompt builders for all requested types
    for t in type_ids:
        if t not in PROMPT_BUILDERS:
            print(f"Error: no prompt builder for image type '{t}'. "
                  f"Available: {', '.join(PROMPT_BUILDERS.keys())}")
            sys.exit(1)

    # Resolve default model per provider
    if args.model is None:
        if args.provider == "gemini":
            args.model = os.environ.get("GEMINI_IMAGE_MODEL", "gemini-3-pro-image-preview")
        else:
            args.model = os.environ.get("OPENAI_IMAGE_MODEL", "gpt-image-1.5")

    if not args.dry_run:
        if args.provider == "gemini":
            gemini_key = os.environ.get("GEMINI_API_KEY") or args.api_key
            if not gemini_key:
                print("Error: GEMINI_API_KEY is required. Set it via env var or --api-key flag.")
                sys.exit(1)
            _ensure_gemini()
            _ensure_pillow()
            client = genai.Client(api_key=gemini_key)
            gen_func = generate_image_gemini
        else:
            if not args.api_key:
                print("Error: OPENAI_API_KEY is required. Set it via env var or --api-key flag.")
                sys.exit(1)
            _ensure_openai()
            _ensure_pillow()
            client = OpenAI(api_key=args.api_key)
            gen_func = generate_image
    else:
        client = None
        gen_func = None

    total = len(char_ids) * len(type_ids) * args.variations

    print()
    print("Persona AI Image Generator (v2)")
    print("=" * 55)
    print(f"  Provider:    {args.provider}")
    print(f"  Model:       {args.model}")
    print(f"  Characters:  {', '.join(characters[c]['name'] for c in char_ids)}")
    print(f"  Types:       {', '.join(image_types[t]['label'] for t in type_ids)}")
    print(f"  Variations:  {args.variations} per type")
    print(f"  Quality:     {args.quality}")
    print(f"  Total:       {total} images")
    print(f"  Output:      {os.path.abspath(args.output)}")
    if "gallery" in type_ids:
        print(f"  Gallery:     {args.gallery_path} path")
    if args.dry_run:
        print("  Mode:        DRY RUN (prompts only)")
    print("=" * 55)

    output_root = Path(args.output)

    # Write run manifest
    if not args.dry_run:
        output_root.mkdir(parents=True, exist_ok=True)
        ts = datetime.now().strftime("%Y%m%d_%H%M%S")
        manifest = {
            "timestamp": datetime.now().isoformat(),
            "model": args.model,
            "quality": args.quality,
            "variations": args.variations,
            "characters": char_ids,
            "types": type_ids,
            "gallery_path": args.gallery_path,
        }
        (output_root / f"run_{ts}.json").write_text(json.dumps(manifest, indent=2))

    generated = 0
    failed = 0
    errors = []

    # Load reference images if provided
    ref_images = {}
    if getattr(args, 'reference_dir', None) and not args.dry_run:
        _ensure_pillow()
        ref_dir = Path(args.reference_dir)
        for char_id in char_ids:
            ref_path = ref_dir / f"{char_id}.png"
            if ref_path.exists():
                ref_images[char_id] = Image.open(ref_path)
                print(f"  Reference: {ref_path.name}")
        if ref_images:
            print()

    for char_id in char_ids:
        char = characters[char_id]
        bar = "-" * (48 - len(char["name"]))
        print(f"\n--- {char['name']} {bar}")

        for type_id in type_ids:
            img_type = image_types[type_id]
            tw, th = img_type["target_w"], img_type["target_h"]

            print(f"\n  [{img_type['label']}] target: {tw}x{th}, gen: {img_type['gen_size']}")

            out_dir = CHARACTERS_DIR / char_id / "images" / type_id
            if not args.dry_run:
                out_dir.mkdir(parents=True, exist_ok=True)

            builder = PROMPT_BUILDERS[type_id]

            for v in range(1, args.variations + 1):
                var_idx = v - 1

                # Build prompt with char_id for builders that support it
                if type_id == "gallery":
                    prompt = builder(char, var_idx, gallery_path=args.gallery_path)
                elif type_id == "gallery_manifest":
                    prompt = builder(char, var_idx, char_id=char_id,
                                     gallery_path=args.gallery_path,
                                     gallery_tier=args.gallery_tier,
                                     gallery_image_idx=args.gallery_image_idx)
                elif type_id in ("neutral", "pet"):
                    prompt = builder(char, var_idx, char_id=char_id)
                else:
                    prompt = builder(char, var_idx)

                if args.dry_run:
                    print(f"  v{v} Prompt:\n    {prompt}\n")
                    continue

                # Save this variation's unique prompt
                (out_dir / f"v{v}_prompt.txt").write_text(prompt)

                tag = f"{char['name']}/{type_id} v{v}"
                try:
                    sys.stdout.write(f"    v{v}/{args.variations} generating... ")
                    sys.stdout.flush()

                    kwargs = dict(
                        prompt=prompt,
                        gen_size=img_type["gen_size"],
                        quality=args.quality,
                        background=img_type["background"],
                        model=args.model,
                    )
                    if char_id in ref_images and gen_func == generate_image_gemini:
                        kwargs["reference_image"] = ref_images[char_id]
                    raw_bytes, revised = gen_func(client, **kwargs)

                    # Determine output format (jpg or png)
                    out_fmt = img_type.get("format", "png")
                    gen_w, gen_h = map(int, img_type["gen_size"].split("x"))
                    needs_resize = (gen_w != tw) or (gen_h != th)

                    if out_fmt == "jpg":
                        # Convert to JPG and save single file (no original + resized duplication)
                        _ensure_pillow()
                        img = Image.open(BytesIO(raw_bytes)).convert("RGB")
                        if needs_resize:
                            img = img.resize((tw, th), Image.LANCZOS)
                        buf = BytesIO()
                        img.save(buf, format="JPEG", quality=92)
                        resized_bytes = buf.getvalue()
                        resized_name = f"v{v}_{tw}x{th}.jpg"
                        (out_dir / resized_name).write_bytes(resized_bytes)
                    else:
                        # Save original (full API resolution)
                        orig_name = f"v{v}_original_{img_type['gen_size']}.png"
                        (out_dir / orig_name).write_bytes(raw_bytes)

                        # Save resized to target dimensions
                        if needs_resize:
                            resized_bytes = resize_image(raw_bytes, tw, th)
                        else:
                            resized_bytes = raw_bytes

                        resized_name = f"v{v}_{tw}x{th}.png"
                        (out_dir / resized_name).write_bytes(resized_bytes)

                    # Save revised prompt if model altered it
                    if revised:
                        (out_dir / f"v{v}_revised_prompt.txt").write_text(revised)

                    generated += 1
                    print(f"done ({fmt_bytes(len(raw_bytes))} -> {fmt_bytes(len(resized_bytes))})")

                    time.sleep(args.delay)

                except Exception as e:
                    failed += 1
                    msg = f"{tag}: {e}"
                    errors.append(msg)
                    print(f"FAILED: {e}")

                    # Back off harder on rate limits
                    status = getattr(e, "status_code", None) or getattr(e, "status", None)
                    if status == 429:
                        print("    Rate limited - waiting 30s...")
                        time.sleep(30)
                    else:
                        time.sleep(args.delay)

    # ── Summary ──────────────────────────────────────────────────────────────
    print()
    print("=" * 55)
    print("Summary")
    print("=" * 55)
    print(f"  Generated: {generated}/{total}")
    print(f"  Failed:    {failed}")
    if not args.dry_run:
        print(f"  Output:    {os.path.abspath(args.output)}")

    if errors:
        print("\n  Errors:")
        for e in errors:
            print(f"    - {e}")

    # Print output tree
    if not args.dry_run and generated > 0:
        print("\nOutput structure:")
        for char_id in char_ids:
            print(f"  {char_id}/")
            for type_id in type_ids:
                d = output_root / char_id / type_id
                if d.exists():
                    pngs = [f for f in d.iterdir() if f.suffix == ".png"]
                    print(f"    {type_id}/ ({len(pngs)} images)")
        print()

    sys.exit(1 if failed > 0 and generated == 0 else 0)


if __name__ == "__main__":
    main()
