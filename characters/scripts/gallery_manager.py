#!/usr/bin/env python3
"""
Gallery Manager — local web UI for managing character gallery images and text data.

Usage:
    python characters/scripts/gallery_manager.py
    → opens http://localhost:8090

Features:
    - View all characters' gallery images in a visual grid
    - Drag & drop to reorder images within a tier
    - Delete images (removes from manifest + disk)
    - Assign gallery images as special images (paywall_sad, level_up_happy, etc.)
    - Save changes to gallery_manifest.json
    - Browse generated prompts, system prompts, scenarios, milestones, level hints
"""

import http.server
import json
import os
import shutil
import socketserver
import subprocess
import sys
import threading
import time
import urllib.parse
import webbrowser
from io import BytesIO
from pathlib import Path

CHARACTERS_DIR = Path(__file__).resolve().parent.parent
PROJECT_ROOT = CHARACTERS_DIR.parent
PORT = 8090

# Load .env at startup
try:
    from dotenv import load_dotenv
    for _d in [PROJECT_ROOT, CHARACTERS_DIR / "scripts", Path.cwd()]:
        for _n in [".env", ".env.development"]:
            _f = _d / _n
            if _f.is_file():
                load_dotenv(_f)
                break
except ImportError:
    pass

SPECIAL_ROLES = [
    "paywall_sad",
    "level_up_happy",
    "event_diary_unlock",
    "event_memory_unlock",
    "event_anniversary",
    "event_secret_unlock",
    "event_music_access",
]

# --- Deploy infrastructure ---
_deploy_lock = threading.Lock()
_deploy_state = {
    "status": "idle",       # idle | running | done | error
    "action": "",
    "lines": [],
    "started_at": 0,
}


def _start_deploy(action, target_fn, args=()):
    """Try to start a deploy. Returns (ok, message)."""
    if not _deploy_lock.acquire(blocking=False):
        return False, "A deploy is already running"
    _deploy_state["status"] = "running"
    _deploy_state["action"] = action
    _deploy_state["lines"] = []
    _deploy_state["started_at"] = time.time()
    t = threading.Thread(target=_deploy_thread, args=(target_fn, args), daemon=True)
    t.start()
    return True, "Deploy started"


def _deploy_thread(target_fn, args):
    try:
        target_fn(*args)
        _deploy_state["status"] = "done"
    except Exception as exc:
        _deploy_state["lines"].append(f"\n[ERROR] {exc}")
        _deploy_state["status"] = "error"
    finally:
        _deploy_lock.release()


def _deploy_emit(line):
    _deploy_state["lines"].append(line)


def _run_subprocess(cmd, cwd=None):
    """Run a command, streaming stdout/stderr line-by-line into deploy state."""
    _deploy_emit(f"$ {' '.join(cmd)}\n")
    proc = subprocess.Popen(
        cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
        cwd=cwd or str(PROJECT_ROOT), text=True,
    )
    for line in proc.stdout:
        _deploy_emit(line)
    proc.wait()
    if proc.returncode != 0:
        _deploy_emit(f"\n[exit code {proc.returncode}]")
        raise RuntimeError(f"Command failed with exit code {proc.returncode}")
    _deploy_emit("\n[done]")


def _run_deploy_data():
    _run_subprocess(["./scripts/deploy_remote.sh", "--seed-only"])


def _run_deploy_images(char_id):
    _run_subprocess([
        sys.executable, "-c",
        f"import sys; sys.path.insert(0, 'characters/scripts'); "
        f"from pipeline import _upload_images; _upload_images('{char_id}')",
    ])


def _run_deploy_edge_function(func_name):
    _run_subprocess(["supabase", "functions", "deploy", func_name, "--no-verify-jwt"])


def _run_delete_character(char_id):
    _run_subprocess([
        sys.executable,
        str(CHARACTERS_DIR / "scripts" / "remove_character.py"),
        char_id,
        "--yes",
    ])


# --- Concept generation infrastructure ---
import uuid as _uuid

_concepts_store = {}  # session_id -> {concepts: [...], images: {idx: path}}
_CONCEPTS_DIR = CHARACTERS_DIR / "_shared" / "generated_concepts"
_CONCEPTS_DIR.mkdir(parents=True, exist_ok=True)
# Also keep /tmp for images (large, disposable)
_CONCEPTS_IMG_DIR = Path("/tmp/persona_concepts")
_CONCEPTS_IMG_DIR.mkdir(exist_ok=True)

# Names that Claude Sonnet over-generates — force variety
_OVERUSED_AI_NAMES = [
    "Ezra", "Priya", "Callum", "Solène", "Kai", "Amara", "Rowan", "Sage",
    "Mika", "Kira", "Nico", "Freya", "Idris", "Zuri", "Ines", "Soren",
    "Adaeze", "Tobias", "Hana", "Dario", "Kenji", "Astrid", "Emeka",
    "Anika", "Lucien", "Thiago", "Yara", "Rhys", "Noor", "Elara",
    "Tomás", "Tomas", "Celeste", "Ingrid", "Darius", "Rafael", "Theo",
    "Dmitri", "Elan", "Yuki", "Meera", "Finn", "Zara",
]

# Occupations/archetypes that Sonnet generates EVERY time — ban these patterns
_OVERUSED_ARCHETYPES = [
    "marine biologist", "marine archaeologist", "marine cartographer",
    "underwater sound recordist", "deep-sea", "freediving",
    "forensic botanist", "forensic",
    "stop-motion animator", "stop-motion",
    "capoeira instructor", "capoeira",
    "olfactory", "perfume", "scent",
    "biomedical illustrator",
    "glaciologist", "ice sculpt",
    "neon sign", "glassblowing",
    "fermentation", "sourdough",
    "textile installation",
    "ethnomusicologist",
    "oral historian",
    "movement therapist",
    "sound recordist",
    "private archivist",
    "composites engineer",
    "memory athlete",
    "ceramic sound",
]

# Random variety injectors — one is picked each generation for freshness
import random as _random
_VARIETY_SEEDS = [
    "Include at least 2 characters who work NORMAL jobs (barista, nurse, marketing, accountant, teacher, mechanic) and happen to be interesting people",
    "Include at least 1 character who is messy/chaotic and at least 1 who is extremely organized",
    "Make sure at least 3 characters have occupations that require NO special degree — working class, self-taught, freelance",
    "Include at least 1 character who is an introvert homebody and 1 who is a loud extrovert",
    "At least 2 characters should work in completely mundane fields (retail, food service, office work, trades) but have fascinating inner lives",
    "Include at least 1 character over 30 who feels behind in life, and 1 who is thriving at 23",
    "At least 2 characters should have jobs you could explain to your grandmother (chef, teacher, nurse, carpenter, truck driver)",
    "Include characters with COMMON jobs that real 25-year-olds have: barista, marketing coordinator, grad student, dental hygienist, line cook",
]


def _parse_llm_json(text):
    """Parse JSON from LLM response, handling markdown fences and truncation."""
    import re
    text = text.strip()
    md_match = re.search(r'```(?:json)?\s*([\[\{].*?)\s*```', text, re.DOTALL)
    if md_match:
        text = md_match.group(1).strip()
    elif text.startswith("```"):
        text = text.split("```")[1]
        if text.startswith("json"):
            text = text[4:]
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        # Truncated array — find last complete object
        objects = list(re.finditer(r'\{[^{}]*\}', text))
        if objects:
            last_end = objects[-1].end()
            fixed = text[:last_end] + "\n]"
            return json.loads(fixed)
        raise


def _collect_banned_names():
    """Collect all names that should not be reused: existing chars + past sessions + overused."""
    existing = []
    existing_names = []
    for d in sorted(CHARACTERS_DIR.iterdir()):
        if d.is_dir() and not d.name.startswith("_") and d.name not in ("output", "scripts"):
            p = d / "profile.json"
            if p.exists():
                pd = json.loads(p.read_text())
                existing.append(f"{pd.get('name', d.name)} — {pd.get('occupation', '?')}")
                existing_names.append(pd.get("name", d.name))

    if _CONCEPTS_DIR.exists():
        for f in _CONCEPTS_DIR.glob("*.json"):
            try:
                old = json.loads(f.read_text())
                for c in (old if isinstance(old, list) else []):
                    n = c.get("name", "")
                    if n and n not in existing_names:
                        existing_names.append(n)
            except Exception:
                pass

    for n in _OVERUSED_AI_NAMES:
        if n not in existing_names:
            existing_names.append(n)

    return existing, existing_names


def _collect_used_favorites():
    """Collect favorites already used by existing characters for dedup."""
    used = {"music": [], "film_or_show": [], "book": [], "podcast_or_youtube": []}
    for d in CHARACTERS_DIR.iterdir():
        if d.is_dir() and not d.name.startswith("_"):
            tp = d / "taste_profile.json"
            if tp.exists():
                try:
                    data = json.loads(tp.read_text())
                    favs = data.get("favorites", {})
                    for key in used:
                        items = favs.get(key, [])
                        if isinstance(items, list):
                            used[key].extend(items)
                except Exception:
                    pass
    return used


def _step1_generate_identities(client, theme=""):
    """Step 1: Generate 10 character identity seeds — who they are, how they look."""
    existing, existing_names = _collect_banned_names()

    # Also collect occupations from existing + past sessions to avoid repeats
    existing_occupations = []
    for d in sorted(CHARACTERS_DIR.iterdir()):
        if d.is_dir() and not d.name.startswith("_") and d.name not in ("output", "scripts"):
            p = d / "profile.json"
            if p.exists():
                try:
                    pd = json.loads(p.read_text())
                    occ = pd.get("occupation", "")
                    if occ:
                        existing_occupations.append(occ)
                except Exception:
                    pass
    if _CONCEPTS_DIR.exists():
        for f in _CONCEPTS_DIR.glob("*.json"):
            try:
                old = json.loads(f.read_text())
                for c in (old if isinstance(old, list) else []):
                    occ = c.get("occupation", "")
                    if occ and occ not in existing_occupations:
                        existing_occupations.append(occ)
            except Exception:
                pass

    existing_str = "\n".join(f"  - {e}" for e in existing)
    banned_names_str = ", ".join(existing_names)
    banned_archetypes_str = ", ".join(_OVERUSED_ARCHETYPES)
    banned_occupations_str = ", ".join(existing_occupations[-40:]) if existing_occupations else "none"
    theme_str = f"\nTheme/vibe to explore: {theme}" if theme else ""
    variety_seed = _random.choice(_VARIETY_SEEDS)

    prompt = f"""Generate 10 unique character identities for a companion chat app.
Each needs a distinct personality, look, and vibe. Focus on WHO they are and HOW they look.

Existing characters (DO NOT duplicate):
{existing_str}
{theme_str}

=== BANNED NAMES — DO NOT USE ANY OF THESE ===
{banned_names_str}

=== BANNED OCCUPATIONS/ARCHETYPES — DO NOT USE ANYTHING SIMILAR ===
These occupations and themes are OVERUSED. Do NOT generate characters with these or similar roles:
{banned_archetypes_str}
Previously generated occupations (also avoid): {banned_occupations_str}

=== VARIETY REQUIREMENT ===
{variety_seed}

NAME RULES (CRITICAL):
- NEVER use any name from the banned list. Zero exceptions.
- Pick UNCOMMON but real names — not from an AI diversity brochure.
- Good examples: Jude, Tessa, Marco, Nell, Bea, Dex, Kit, Wren, Tate, Ellis, Paloma, Javi, Gia, Quinn, Perry, Liv, Asa, Maren, Suki, Cleo, Rio, Jules, Teo, Alma, Petra
- Think actual people you'd meet at a bar, a gym, a bookstore — not names from a UN pamphlet.

OCCUPATION RULES (CRITICAL):
- NO marine/ocean/underwater jobs — NEVER AGAIN.
- NO forensic anything. NO stop-motion. NO capoeira. NO fermentation.
- NO "rare artisan" clichés (glassblowing, neon signs, textile installation, ethnomusicology, scent design).
- Think REAL jobs that real 25-year-olds actually have: nurse, line cook, copywriter, UX designer, tattoo artist, personal trainer, bartender, grad student, electrician, photographer, dog walker, podcast editor.
- At most 2-3 can have unusual/artistic jobs. The rest should be NORMAL people with interesting personalities.

DIVERSITY RULES:
- Mix genders (roughly balanced), diverse ethnicities, ages 22-32
- Each character's LOOK must be visually distinct — vary hair color/style, build, fashion, defining features
- NOT everyone should be conventionally attractive — include different body types, imperfect features
- Real cities (mix major + smaller cities)

Return JSON array of 10 objects:
- "name": first name only (UNIQUE, not banned)
- "concept": 2-3 sentences — occupation, personality, what makes them unique
- "tagline": catchy 5-8 word tagline
- "gender": "female" or "male"
- "age": number 22-32
- "ethnicity": specific heritage (e.g. "Korean-American", "Afro-Brazilian")
- "current_city": real city
- "origin_city": where they grew up
- "languages": array of languages
- "occupation": specific job title (2-4 words)
- "pet": {{"type": "cat", "name": "Fig"}} or null
- "defining_feature": most iconic physical detail (glasses, tattoo, dimples, scar, freckles, gap teeth, etc.)
- "hair": color, texture, style
- "eyes": color and shape
- "skin": skin tone
- "build": specific body type (e.g. "tall and lean", "short and curvy", "stocky and muscular", "average height, slightly chubby", "petite", "broad-shouldered and athletic"). Be specific — this determines gallery photo consistency.
- "style_vibe": fashion/aesthetic in 3-5 words
- "color_primary": signature color name (e.g. "burnt orange", "seafoam")
- "color_hex": hex code for that color
- "hobby": unexpected or unique hobby
- "fear": a quirky or irrational fear

Return ONLY valid JSON array, no markdown."""

    print("  Step 1: Generating identities...")
    response = client.messages.create(
        model="claude-sonnet-4-6",
        max_tokens=6000,
        temperature=1.0,
        messages=[{"role": "user", "content": prompt}],
    )
    return _parse_llm_json(response.content[0].text)


def _step2_generate_taste_profiles(client, identities):
    """Step 2: Generate taste profiles for all 10 identities in one call."""
    used = _collect_used_favorites()
    dedup_music = [a for a in used["music"] if a]
    dedup_shows = [s for s in used["film_or_show"] if s]
    dedup_context = ""
    if dedup_music or dedup_shows:
        dedup_context = f"""
ALREADY USED BY EXISTING CHARACTERS (do NOT repeat — every character needs unique taste):
- Music taken: {', '.join(dedup_music[:30])}
- Films/shows taken: {', '.join(dedup_shows[:20])}
"""

    chars_summary = "\n".join(
        f"  {i+1}. {c['name']}, {c.get('age', 25)}, {c.get('occupation', '?')} in {c.get('current_city', '?')} — {c.get('concept', '')[:100]}"
        for i, c in enumerate(identities)
    )

    prompt = f"""Generate cultural taste profiles for these 10 characters in a companion chat app.
Each profile must feel like a REAL person aged 22-32 — someone you'd actually want to talk to.

CHARACTERS:
{chars_summary}
{dedup_context}
---

For EACH character (match by name), generate:

1. "bio_short" — Exactly 2 sentences. Hook + personality. Like a dating-app bio but for friendship.

2. "interests" — Array of 6 short phrases (2-4 words each) for profile chips.
   Mix: 2 profession-adjacent + 2 lifestyle/hobby + 2 unexpected/quirky. NOT all job-related.
   Good: ["Film photography", "Vinyl digging", "Late-night walks", "Hole-in-the-wall cafés", "Journalism", "Film cameras"]
   Bad: ["Travel writing", "Photography", "Cultural exploration", "World cuisine", "Storytelling", "Adventure"]

3. "favorites":
   - "music": 3 REAL artist names (modern, 2020s-relevant, at least 1 mainstream)
   - "film_or_show": 2 REAL titles (at least 1 from 2019-2026)
   - "book": ["Title — Author"] (1 real book)
   - "podcast_or_youtube": ["Name"] or null
   - "game": ["Name"] or null
   - "comfort_drink": specific (not "coffee" → "oat cortado" or "dirty chai latte")
   - "comfort_food": specific dish (not "pasta" → "spicy miso ramen at 2am")
   - "place": specific place + personal context

4. "personality_traits" — Array of 4: {{"trait": "Adjective", "value": 40-98}}
   The SHAPE matters — NOT all high. e.g. 95/40/75/25 is more interesting than 90/85/80/75.

5. "accent_color" — Single VIBRANT hex color that pops on a dark background. Must be BRIGHT and SATURATED.
   GOOD colors (use these as reference):
   - Hot pink: #FF6B9D  - Coral: #FF6B6B  - Electric purple: #8B5CF6  - Vivid blue: #3B82F6
   - Teal: #14B8A6  - Amber: #F59E0B  - Rose: #F43F5E  - Emerald: #10B981
   - Indigo: #6366F1  - Orange: #F97316  - Cyan: #06B6D4  - Lime: #84CC16
   BAD colors (NEVER use): brown (#8B6F47), olive (#6B7C5A), dark gray, muddy tones, anything dull.
   Each of the 10 characters MUST have a DIFFERENT accent_color.

6. "chip_palette" — Array of 6 hex colors for interest chips. All must be VISIBLE on dark background.
   First = accent_color. Rest = lighter/complementary tones of the same hue family. NO brown, NO gray, NO muddy.

CRITICAL RULES:
- ONLY REAL names — real artists, real movies, real books, real shows.
- MODERN & RELATABLE for ages 18-30 in 2024-2026. Not obscure world music.
- THE SURPRISE RULE: At least 1 music and 1 show must be UNRELATED to the character's profession.
- NO DUPLICATES between the 10 characters — each gets unique artists, shows, books.
- Favorites should be CONVERSATION STARTERS — things users say "oh I love that too!"

Return a JSON array of 10 objects, each with: "name", "bio_short", "interests", "favorites", "personality_traits", "accent_color", "chip_palette".

Return ONLY valid JSON array, no markdown."""

    print("  Step 2: Generating taste profiles...")
    response = client.messages.create(
        model="claude-sonnet-4-6",
        max_tokens=8000,
        temperature=1.0,
        messages=[{"role": "user", "content": prompt}],
    )
    return _parse_llm_json(response.content[0].text)


def _step3_build_portrait_prompt(identity, taste):
    """Step 3: Build a portrait prompt using the proven Nadia/Lena formula:
    1 sentence identity + 1 vivid scene + 3 mood words.
    NO clinical labels, NO 'Build:', NO 'DO NOT' — just storytelling."""
    ethnicity = identity.get("ethnicity", "")
    gender = identity.get("gender", "")
    age = identity.get("age", 25)
    hair = identity.get("hair", "")
    eyes = identity.get("eyes", "")
    skin = identity.get("skin", "")
    defining = identity.get("defining_feature", "")
    style_vibe = identity.get("style_vibe", "")
    city = identity.get("current_city", "")

    # Build a vivid scene from interests/lifestyle (not occupation)
    interests = taste.get("interests", [])
    favs = taste.get("favorites", {})
    comfort_drink = favs.get("comfort_drink", "")
    hobby = identity.get("hobby", "")

    # Pick scene elements from the character's life
    scene_options = []
    if comfort_drink and city:
        scene_options.append(f"at a cozy café in {city}, {style_vibe} outfit, holding a {comfort_drink}, looking up with a warm grin")
    if hobby:
        scene_options.append(f"enjoying {hobby}, {style_vibe} outfit, completely absorbed and happy")
    if interests:
        scene_options.append(f"browsing a market stall related to {interests[0]}, {style_vibe} outfit, eyes lit up with excitement")
    if city:
        scene_options.append(f"walking through {city} at golden hour, {style_vibe} outfit, wind in hair, candid laugh")
    # Fallback
    if not scene_options:
        scene_options.append(f"leaning on a railing at sunset, {style_vibe} outfit, warm relaxed smile")

    scene = _random.choice(scene_options)

    # 3 mood words
    mood_options = [
        "warm, candid, charming", "bright, adventurous, alive",
        "cozy, golden, intimate", "vibrant, joyful, carefree",
        "relaxed, genuine, inviting", "playful, radiant, effortless",
    ]
    mood = _random.choice(mood_options)

    # Identity: one compact sentence (same format as Nadia/Lena)
    defining_str = f", {defining}" if defining else ""
    identity_str = f"A {age}-year-old {ethnicity} {gender} with {hair}, {eyes}, {skin}{defining_str}"

    # Add accent color as a color palette hint for the whole image
    accent = taste.get("accent_color", "")
    color_name = identity.get("color_primary", "")
    color_hint = f" Color palette: {color_name} tones." if color_name else ""

    return f"{identity_str}. {scene}. {mood}.{color_hint}"


def _generate_concepts(theme=""):
    """Generate 10 character concepts via 2-step pipeline: identities → taste profiles."""
    import anthropic
    client = anthropic.Anthropic()

    # Step 1: Identity seeds
    identities = _step1_generate_identities(client, theme)
    print(f"    Got {len(identities)} identities")

    # Step 2: Taste profiles for all 10
    taste_profiles = _step2_generate_taste_profiles(client, identities)
    print(f"    Got {len(taste_profiles)} taste profiles")

    # Merge: identity + taste → full concept
    taste_by_name = {t["name"]: t for t in taste_profiles if "name" in t}
    merged = []
    for identity in identities:
        name = identity.get("name", "")
        taste = taste_by_name.get(name, {})

        # Merge taste fields into identity
        concept = {**identity}
        concept["bio_short"] = taste.get("bio_short", "")
        concept["interests"] = taste.get("interests", [])
        concept["favorites"] = taste.get("favorites", {})
        concept["personality_traits"] = taste.get("personality_traits", [])
        concept["accent_color"] = taste.get("accent_color", concept.get("color_hex", "#A78BFA"))
        concept["chip_palette"] = taste.get("chip_palette", [])

        # Flatten favorites for card display (backward compat with frontend)
        favs = concept["favorites"]
        concept["music"] = favs.get("music", [])
        concept["shows"] = favs.get("film_or_show", [])
        concept["book"] = (favs.get("book", [None]) or [None])[0] if isinstance(favs.get("book"), list) else favs.get("book", "")
        concept["comfort_food"] = favs.get("comfort_food", "")
        concept["comfort_drink"] = favs.get("comfort_drink", "")

        # Build rich portrait prompt (Step 3)
        concept["visual"] = _step3_build_portrait_prompt(identity, taste)

        merged.append(concept)

    print(f"    Merged {len(merged)} concepts")
    return merged


def _generate_concept_portrait(session_id, idx, visual_desc, name):
    """Generate a portrait for a concept using Gemini."""
    try:
        from google import genai
        from google.genai import types as genai_types

        api_key = os.environ.get("GEMINI_API_KEY")
        if not api_key:
            return

        style_path = CHARACTERS_DIR / "_shared" / "style_directive.json"
        style = json.loads(style_path.read_text())["style_short"] if style_path.exists() else "Pixar-style 3D render"

        # Use the EXACT same format as Nadia/Lena gallery prompts that produce beautiful results
        prompt = (
            f"{visual_desc} "
            f"{style}, upper body focus, "
            f"soft bokeh background, warm appealing lighting, 1:1 square composition."
        )

        client = genai.Client(api_key=api_key)
        response = client.models.generate_content(
            model="gemini-3-pro-image-preview",
            contents=[prompt],
            config=genai_types.GenerateContentConfig(
                response_modalities=["IMAGE"],
                image_config=genai_types.ImageConfig(aspect_ratio="1:1"),
            ),
        )

        for part in response.candidates[0].content.parts:
            if part.inline_data is not None:
                from PIL import Image as PILImage
                from io import BytesIO as _BytesIO
                img = PILImage.open(_BytesIO(part.inline_data.data)).convert("RGB")
                out_path = _CONCEPTS_IMG_DIR / f"{session_id}_{idx}.jpg"
                img.save(out_path, "JPEG", quality=88)
                if session_id in _concepts_store:
                    _concepts_store[session_id]["images"][idx] = str(out_path)
                print(f"  Concept portrait {idx} ({name}) done")
                return
    except Exception as e:
        print(f"  Concept portrait {idx} ({name}) FAILED: {e}")


def discover_characters():
    """Find all characters that have a gallery_manifest.json."""
    chars = []
    for d in sorted(CHARACTERS_DIR.iterdir()):
        if not d.is_dir() or d.name.startswith("_") or d.name in ("output", "scripts"):
            continue
        manifest = d / "gallery_manifest.json"
        if not manifest.exists():
            continue
        profile = d / "profile.json"
        profile_data = {}
        if profile.exists():
            profile_data = json.loads(profile.read_text())
        gallery_dir = d / "images" / "gallery"
        img_count = len(list(gallery_dir.glob("*.jpg"))) if gallery_dir.exists() else 0
        # Check which special images exist
        special_dir = d / "images" / "special"
        specials = {}
        for role in SPECIAL_ROLES:
            sp = special_dir / f"{role}.jpg"
            specials[role] = sp.exists()
        # Check avatar-related images
        avatar_dir = d / "images" / "avatar_default"
        ref_img = d / "images" / "reference.png"
        avatar_candidates = []
        if avatar_dir.exists():
            for v in range(1, 6):
                orig = avatar_dir / f"v{v}_original_1024x1024.png"
                thumb = avatar_dir / f"v{v}_256x256.png"
                if orig.exists() or thumb.exists():
                    avatar_candidates.append(v)
        has_avatar = (special_dir / "avatar.jpg").exists()
        has_reference = ref_img.exists()
        # Try to identify avatar source (match against gallery images)
        avatar_source = None
        if has_avatar:
            avatar_path = special_dir / "avatar.jpg"
            avatar_size = avatar_path.stat().st_size
            gallery_dir_path = d / "images" / "gallery"
            if gallery_dir_path.exists():
                for gimg in gallery_dir_path.glob("*.jpg"):
                    if gimg.stat().st_size == avatar_size:
                        # Quick size-match heuristic
                        avatar_source = gimg.stem
                        break
        chars.append({
            "id": d.name,
            "name": profile_data.get("name", d.name.title()),
            "color": profile_data.get("colors", {}).get("primary", "#7C3AED"),
            "image_count": img_count,
            "specials": specials,
            "avatar_candidates": avatar_candidates,
            "has_avatar": has_avatar,
            "has_reference": has_reference,
            "avatar_source": avatar_source,
            "is_featured": profile_data.get("is_featured", False),
            "is_character_of_week": profile_data.get("is_character_of_week", False),
            "featured_image": (special_dir / "featured.jpg").exists(),
        })
    return chars


def load_manifest(char_id):
    """Load gallery_manifest.json for a character."""
    path = CHARACTERS_DIR / char_id / "gallery_manifest.json"
    if path.exists():
        return json.loads(path.read_text())
    return {}


def save_manifest(char_id, data):
    """Save gallery_manifest.json for a character."""
    path = CHARACTERS_DIR / char_id / "gallery_manifest.json"
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n")


def load_text_data(char_id):
    """Load all text data for a character."""
    char_dir = CHARACTERS_DIR / char_id
    result = {}

    # System prompt
    sp = char_dir / "system_prompt.txt"
    if sp.exists():
        result["system_prompt"] = sp.read_text(encoding="utf-8")

    # Knowledge facts
    kf = char_dir / "knowledge_facts.json"
    if kf.exists():
        result["knowledge_facts"] = json.loads(kf.read_text(encoding="utf-8"))

    # Scenarios
    sc = char_dir / "scenarios.json"
    if sc.exists():
        result["scenarios"] = json.loads(sc.read_text(encoding="utf-8"))

    # Level hints
    lh = char_dir / "text" / "level_hints.json"
    if lh.exists():
        result["level_hints"] = json.loads(lh.read_text(encoding="utf-8"))

    # Milestones
    ms_dir = char_dir / "milestones"
    if ms_dir.exists():
        milestones = {}
        for f in sorted(ms_dir.glob("*.json")):
            if f.stem.startswith("legacy"):
                continue
            milestones[f.stem] = json.loads(f.read_text(encoding="utf-8"))
        if milestones:
            result["milestones"] = milestones

    # Backstory
    bs = char_dir / "backstory.txt"
    if bs.exists():
        result["backstory"] = bs.read_text(encoding="utf-8")

    # Secrets
    sec = char_dir / "text" / "secrets.json"
    if sec.exists():
        result["secrets"] = json.loads(sec.read_text(encoding="utf-8"))

    return result


def discover_all_characters():
    """Find all characters (not just those with gallery)."""
    chars = []
    for d in sorted(CHARACTERS_DIR.iterdir()):
        if not d.is_dir() or d.name.startswith("_") or d.name in ("output", "scripts"):
            continue
        profile = d / "profile.json"
        if not profile.exists():
            continue
        profile_data = json.loads(profile.read_text())
        # Count text files
        text_files = 0
        for f in ("system_prompt.txt", "knowledge_facts.json", "scenarios.json", "backstory.txt"):
            if (d / f).exists():
                text_files += 1
        if (d / "text" / "level_hints.json").exists():
            text_files += 1
        ms_dir = d / "milestones"
        if ms_dir.exists():
            text_files += len([f for f in ms_dir.glob("*.json") if not f.stem.startswith("legacy")])
        chars.append({
            "id": d.name,
            "name": profile_data.get("name", d.name.title()),
            "color": profile_data.get("colors", {}).get("primary", "#7C3AED"),
            "text_files": text_files,
        })
    return chars


def character_status(char_id):
    """Get comprehensive file status for a character."""
    d = CHARACTERS_DIR / char_id
    if not d.is_dir():
        return None

    files = {}
    # Core files
    for f in ["profile.json", "backstory.txt", "backstory_seed.txt", "v2_data.json",
              "scenarios.json", "scenarios_seed.json", "knowledge_facts.json",
              "visual_dna.json", "system_prompt.txt", "gallery_manifest.json",
              "chat_photos_manifest.json", "_avatar_scenes.json"]:
        files[f] = (d / f).exists()

    # Milestones
    ms_dir = d / "milestones"
    files["milestones/flirt.json"] = (ms_dir / "flirt.json").exists()
    files["milestones/friendship.json"] = (ms_dir / "friendship.json").exists()

    # Text
    files["text/level_hints.json"] = (d / "text" / "level_hints.json").exists()
    files["text/secrets.json"] = (d / "text" / "secrets.json").exists()

    # Images
    img_dir = d / "images"
    files["images/reference.png"] = (img_dir / "reference.png").exists()

    # Avatar candidates
    av_dir = img_dir / "avatar_default"
    avatar_candidates = []
    if av_dir.exists():
        for v in range(1, 6):
            if (av_dir / f"v{v}_original_1024x1024.png").exists() or (av_dir / f"v{v}_256x256.png").exists():
                avatar_candidates.append(v)

    # Gallery image count
    gallery_dir = img_dir / "gallery"
    gallery_count = len(list(gallery_dir.glob("*.jpg"))) if gallery_dir.exists() else 0

    # Gallery manifest image count
    manifest_count = 0
    manifest_path = d / "gallery_manifest.json"
    if manifest_path.exists():
        m = json.loads(manifest_path.read_text())
        manifest_count = len(m.get("images", []))

    # Profile info
    profile = {}
    if (d / "profile.json").exists():
        profile = json.loads((d / "profile.json").read_text())

    return {
        "id": char_id,
        "name": profile.get("name", char_id.title()),
        "color": profile.get("colors", {}).get("primary", "#7C3AED"),
        "files": files,
        "avatar_candidates": avatar_candidates,
        "gallery_count": gallery_count,
        "manifest_count": manifest_count,
        "profile": profile,
    }


CATEGORIES_JSON = CHARACTERS_DIR / "_shared" / "categories.json"
CATEGORY_IMAGES_DIR = CHARACTERS_DIR / "_shared" / "images" / "categories"


def discover_categories():
    """Load categories from _shared/categories.json and check which images exist."""
    if not CATEGORIES_JSON.exists():
        return []
    data = json.loads(CATEGORIES_JSON.read_text())
    cats = data.get("categories", [])
    result = []
    for cat in cats:
        cat_id = cat["id"]
        img_path = CATEGORY_IMAGES_DIR / f"{cat_id}.jpg"
        result.append({
            "id": cat_id,
            "label": cat.get("label", cat_id.title()),
            "tile_gradient": cat.get("tile_gradient", ["#333", "#555"]),
            "has_image": img_path.exists(),
        })
    return result


HTML_PAGE = r"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Gallery Manager</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #0a0a0f; color: #e0e0e0; }
  .header { padding: 16px 24px; background: #111118; border-bottom: 1px solid #2a2a3e; display: flex; align-items: center; gap: 16px; }
  .header h1 { font-size: 20px; font-weight: 600; }
  .header .subtitle { color: #888; font-size: 13px; }
  .nav-links { margin-left: auto; display: flex; gap: 4px; }
  .nav-link { padding: 6px 16px; border-radius: 6px; color: #888; text-decoration: none; font-size: 13px; font-weight: 500; transition: all 0.2s; }
  .nav-link:hover { color: #ccc; background: #1a1a2e; }
  .nav-link.active { color: #fff; background: #7C3AED; }

  .chars-bar { display: flex; gap: 8px; padding: 16px 24px; overflow-x: auto; background: #0d0d14; border-bottom: 1px solid #1a1a2e; }
  .char-btn { padding: 8px 16px; border-radius: 20px; border: 2px solid #333; background: #1a1a2e; color: #ccc; cursor: pointer; font-size: 13px; white-space: nowrap; transition: all 0.2s; display: flex; align-items: center; gap: 6px; }
  .char-btn:hover { border-color: #555; }
  .char-btn.active { border-color: var(--char-color); color: #fff; background: color-mix(in srgb, var(--char-color) 20%, #1a1a2e); }
  .char-btn .count { background: #333; padding: 2px 6px; border-radius: 10px; font-size: 11px; }
  .char-btn.active .count { background: var(--char-color); }
  .char-badge { font-size: 11px; line-height: 1; margin-right: 2px; }
  .char-badge.cotw { color: #fbbf24; }
  .char-badge.feat { color: #22c55e; font-size: 8px; }

  .main { padding: 24px; max-width: 1400px; margin: 0 auto; }
  .path-section { margin-bottom: 32px; }
  .path-header { font-size: 16px; font-weight: 600; margin-bottom: 12px; text-transform: capitalize; display: flex; align-items: center; gap: 8px; }
  .path-header .badge { font-size: 11px; background: #333; padding: 2px 8px; border-radius: 10px; }

  .tier-section { margin-bottom: 20px; margin-left: 16px; }
  .tier-header { font-size: 13px; color: #888; margin-bottom: 8px; display: flex; align-items: center; gap: 8px; }
  .tier-header .level { color: #A78BFA; }

  .image-grid { display: flex; gap: 12px; flex-wrap: wrap; min-height: 80px; padding: 8px; border-radius: 8px; border: 2px dashed transparent; transition: border-color 0.2s; }
  .image-grid.drag-over { border-color: #A78BFA; background: rgba(167, 139, 250, 0.05); }

  .image-card { position: relative; width: 150px; cursor: grab; border-radius: 8px; overflow: hidden; border: 2px solid #2a2a3e; transition: all 0.2s; }
  .image-card:hover { border-color: #555; transform: translateY(-2px); }
  .image-card.dragging { opacity: 0.4; }
  .image-card img { width: 150px; height: 200px; object-fit: cover; display: block; }
  .image-card .overlay { position: absolute; top: 0; left: 0; right: 0; display: flex; justify-content: space-between; padding: 4px; opacity: 0; transition: opacity 0.2s; }
  .image-card:hover .overlay { opacity: 1; }
  .image-card .idx { background: rgba(0,0,0,0.7); color: #fff; font-size: 11px; padding: 2px 6px; border-radius: 4px; }
  .image-card .actions { display: flex; gap: 2px; }
  .image-card .btn { width: 26px; height: 26px; border-radius: 4px; border: none; cursor: pointer; font-size: 13px; display: flex; align-items: center; justify-content: center; }
  .btn-delete { background: rgba(239,68,68,0.8); color: #fff; }
  .btn-delete:hover { background: #ef4444; }
  .btn-special { background: rgba(167,139,250,0.8); color: #fff; }
  .btn-special:hover { background: #A78BFA; }
  .image-card .flirt-badge { position: absolute; top: 4px; right: 4px; background: rgba(236,72,153,0.85); color: #fff; font-size: 10px; padding: 2px 6px; border-radius: 4px; cursor: pointer; z-index: 5; transition: all 0.15s; }
  .image-card .flirt-badge:hover { transform: scale(1.15); }
  .image-card .flirt-badge.flirt-off { background: rgba(100,100,100,0.5); color: #999; }
  .image-card .label { position: absolute; bottom: 0; left: 0; right: 0; background: rgba(0,0,0,0.7); color: #aaa; font-size: 10px; padding: 4px 6px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .image-card .missing { width: 150px; height: 200px; background: #1a1a2e; display: flex; align-items: center; justify-content: center; color: #555; font-size: 12px; }

  .special-section { position: sticky; top: 0; z-index: 30; padding: 16px; background: #111118; border-radius: 0 0 12px 12px; border: 1px solid #2a2a3e; border-top: none; }
  .special-header { font-size: 16px; font-weight: 600; margin-bottom: 12px; }
  .special-grid { display: flex; gap: 16px; flex-wrap: wrap; }
  .special-card { width: 150px; border-radius: 8px; overflow: hidden; border: 2px solid #2a2a3e; }
  .special-card .role-name { padding: 6px 8px; font-size: 11px; color: #888; background: #1a1a2e; text-align: center; }
  .special-card img { width: 150px; height: 150px; object-fit: cover; display: block; }
  .special-card .empty { width: 150px; height: 150px; background: #0d0d14; display: flex; align-items: center; justify-content: center; color: #444; font-size: 11px; }
  .special-card .btn-clear { width: 100%; padding: 4px; border: none; background: rgba(239,68,68,0.3); color: #ef4444; font-size: 11px; cursor: pointer; }
  .special-card .btn-clear:hover { background: rgba(239,68,68,0.5); }
  .special-card.drag-over { border-color: #A78BFA; box-shadow: 0 0 12px rgba(167,139,250,0.4); }

  .category-section { margin-bottom: 24px; padding: 16px; background: #111118; border-radius: 12px; border: 1px solid #2a2a3e; }
  .category-header { font-size: 16px; font-weight: 600; margin-bottom: 12px; display: flex; align-items: center; gap: 8px; }
  .category-header .badge { font-size: 11px; background: #333; padding: 2px 8px; border-radius: 10px; color: #888; }
  .category-grid { display: flex; gap: 16px; flex-wrap: wrap; }
  .category-card { width: 150px; border-radius: 8px; overflow: hidden; border: 2px solid #2a2a3e; transition: all 0.2s; }
  .category-card:hover { border-color: #555; }
  .category-card .cat-preview { width: 150px; height: 150px; display: flex; align-items: center; justify-content: center; color: #888; font-size: 13px; font-weight: 600; }
  .category-card img { width: 150px; height: 150px; object-fit: cover; display: block; }
  .category-card .cat-label { padding: 6px 8px; font-size: 11px; color: #888; background: #1a1a2e; text-align: center; }
  .category-card .btn-clear { width: 100%; padding: 4px; border: none; background: rgba(239,68,68,0.3); color: #ef4444; font-size: 11px; cursor: pointer; }
  .category-card .btn-clear:hover { background: rgba(239,68,68,0.5); }
  .category-card.drag-over { border-color: #A78BFA; box-shadow: 0 0 12px rgba(167,139,250,0.4); }

  .toast { position: fixed; bottom: 24px; right: 24px; background: #22c55e; color: #fff; padding: 12px 20px; border-radius: 8px; font-size: 14px; opacity: 0; transition: opacity 0.3s; pointer-events: none; z-index: 100; }
  .toast.show { opacity: 1; }
  .toast.error { background: #ef4444; }

  .modal-overlay { display: none; position: fixed; inset: 0; background: rgba(0,0,0,0.7); z-index: 50; align-items: center; justify-content: center; }
  .modal-overlay.show { display: flex; }
  .modal { background: #1a1a2e; border-radius: 12px; padding: 24px; max-width: 400px; width: 90%; border: 1px solid #333; }
  .modal h3 { margin-bottom: 16px; }
  .modal .role-list { display: flex; flex-direction: column; gap: 8px; max-height: 60vh; overflow-y: auto; }
  .modal .role-option { padding: 10px 16px; background: #0d0d14; border: 1px solid #333; border-radius: 8px; cursor: pointer; font-size: 14px; }
  .modal .role-option:hover { border-color: #A78BFA; background: rgba(167,139,250,0.1); }
  .modal .cancel { margin-top: 12px; padding: 8px 16px; background: none; border: 1px solid #555; color: #888; border-radius: 8px; cursor: pointer; width: 100%; }

  .empty-state { padding: 60px; text-align: center; color: #555; }
  .empty-state h2 { font-size: 18px; margin-bottom: 8px; }

  .save-bar { position: fixed; bottom: 0; left: 0; right: 0; padding: 12px 24px; background: #111118; border-top: 1px solid #2a2a3e; display: none; align-items: center; justify-content: space-between; z-index: 40; }
  .save-bar.show { display: flex; }
  .save-bar .msg { color: #F59E0B; font-size: 13px; }
  .save-bar .btn-save { padding: 8px 24px; background: #22c55e; color: #fff; border: none; border-radius: 8px; font-size: 14px; cursor: pointer; font-weight: 600; }
  .save-bar .btn-save:hover { background: #16a34a; }
  .save-bar .btn-discard { padding: 8px 16px; background: none; border: 1px solid #555; color: #888; border-radius: 8px; cursor: pointer; margin-left: 8px; }

  .btn-add { padding: 4px 10px; background: rgba(34,197,94,0.2); color: #22c55e; border: 1px solid rgba(34,197,94,0.4); border-radius: 6px; cursor: pointer; font-size: 12px; }
  .btn-add:hover { background: rgba(34,197,94,0.3); }
  .add-card { width: 150px; height: 200px; border-radius: 8px; border: 2px dashed #333; display: flex; flex-direction: column; align-items: center; justify-content: center; cursor: pointer; color: #555; font-size: 12px; gap: 4px; transition: all 0.2s; }
  .add-card:hover { border-color: #22c55e; color: #22c55e; }
  .add-card .plus { font-size: 28px; line-height: 1; }

  .path-tabs { display: flex; gap: 4px; margin-bottom: 20px; }
  .path-tab { padding: 8px 20px; border-radius: 8px; border: 2px solid #2a2a3e; background: #1a1a2e; color: #888; cursor: pointer; font-size: 14px; font-weight: 500; transition: all 0.2s; text-transform: capitalize; }
  .path-tab:hover { border-color: #555; color: #ccc; }
  .path-tab.active { border-color: var(--char-color, #A78BFA); color: #fff; background: color-mix(in srgb, var(--char-color, #A78BFA) 15%, #1a1a2e); }
  .path-tab .tab-count { font-size: 11px; color: #666; margin-left: 4px; }
  .path-tab.active .tab-count { color: #aaa; }

  .avatars-section { margin-bottom: 32px; padding: 16px; background: #111118; border-radius: 12px; border: 1px solid #2a2a3e; }
  .avatars-header { font-size: 16px; font-weight: 600; margin-bottom: 12px; }
  .avatars-row { display: flex; gap: 16px; flex-wrap: wrap; margin-bottom: 16px; }
  .avatars-row-label { font-size: 13px; color: #888; margin-bottom: 8px; }
  .avatar-card { border-radius: 8px; overflow: hidden; border: 2px solid #2a2a3e; transition: all 0.2s; }
  .avatar-card:hover { border-color: #555; }
  .avatar-card img { display: block; object-fit: cover; }
  .avatar-card .avatar-label { padding: 4px 8px; font-size: 11px; color: #888; background: #1a1a2e; text-align: center; }
  .avatar-card.selected { border-color: #22c55e; box-shadow: 0 0 12px rgba(34,197,94,0.3); }
  .avatar-card .empty { display: flex; align-items: center; justify-content: center; color: #444; font-size: 11px; background: #0d0d14; }

  .lightbox { display: none; position: fixed; inset: 0; background: rgba(0,0,0,0.92); z-index: 200; align-items: center; justify-content: center; flex-direction: column; }
  .lightbox.show { display: flex; }
  .lightbox img { max-width: 90vw; max-height: 80vh; object-fit: contain; border-radius: 8px; }
  .lightbox .lb-label { color: #888; font-size: 13px; margin-top: 12px; }
  .lightbox .lb-nav { position: absolute; top: 50%; transform: translateY(-50%); width: 48px; height: 48px; border: none; background: rgba(255,255,255,0.1); color: #fff; font-size: 24px; border-radius: 50%; cursor: pointer; display: flex; align-items: center; justify-content: center; }
  .lightbox .lb-nav:hover { background: rgba(255,255,255,0.2); }
  .lightbox .lb-prev { left: 16px; }
  .lightbox .lb-next { right: 16px; }
  .lightbox .lb-close { position: absolute; top: 16px; right: 16px; width: 40px; height: 40px; border: none; background: rgba(255,255,255,0.1); color: #fff; font-size: 20px; border-radius: 50%; cursor: pointer; display: flex; align-items: center; justify-content: center; }
  .lightbox .lb-close:hover { background: rgba(255,255,255,0.2); }
  .lightbox .lb-counter { position: absolute; top: 16px; left: 16px; color: #666; font-size: 13px; }
</style>
</head>
<body>

<div class="header">
  <h1>Gallery Manager</h1>
  <span class="subtitle">Drag to reorder &middot; Click actions to delete or assign special roles</span>
  <div class="nav-links">
    <a class="nav-link active" href="/">Gallery</a>
    <a class="nav-link" href="/studio">Studio</a>
    <a class="nav-link" href="/texts">Texts</a>
    <a class="nav-link" href="/deploy">Deploy</a>
  </div>
</div>

<div class="chars-bar" id="charsBar"></div>
<div class="main" id="main"></div>

<div class="save-bar" id="saveBar">
  <span class="msg">Unsaved changes</span>
  <div>
    <button class="btn-discard" onclick="discardChanges()">Discard</button>
    <button class="btn-save" onclick="saveChanges()">Save manifest</button>
  </div>
</div>

<div class="modal-overlay" id="modal">
  <div class="modal">
    <h3>Assign as special image</h3>
    <div class="role-list" id="roleList"></div>
    <button class="cancel" onclick="closeModal()">Cancel</button>
  </div>
</div>

<div class="lightbox" id="lightbox" onclick="if(event.target===this)closeLightbox()">
  <span class="lb-counter" id="lbCounter"></span>
  <button class="lb-close" onclick="closeLightbox()">&times;</button>
  <button class="lb-nav lb-prev" onclick="lbNavigate(-1)">&#8249;</button>
  <img id="lbImg" src="">
  <div class="lb-label" id="lbLabel"></div>
  <button class="lb-nav lb-next" onclick="lbNavigate(1)">&#8250;</button>
</div>

<div class="toast" id="toast"></div>

<script>
let characters = [];
let manifests = {};
let originalManifests = {};
let currentChar = null;
let currentPath = null;
let dirty = {};
let dragData = null;
let assignTarget = null;
let categories = [];

async function autoSaveIfDirty() {
  if (Object.keys(dirty).length > 0) {
    for (const charId of Object.keys(dirty)) {
      await fetch('/api/save-manifest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ character: charId, manifest: manifests[charId] }),
      });
      originalManifests[charId] = JSON.parse(JSON.stringify(manifests[charId]));
    }
    dirty = {};
    document.getElementById('saveBar').classList.remove('show');
    toast('Auto-saved');
  }
}

async function init() {
  const [charResp, catResp] = await Promise.all([
    fetch('/api/characters'),
    fetch('/api/categories'),
  ]);
  characters = await charResp.json();
  categories = await catResp.json();
  renderCharBar();
  if (characters.length > 0) {
    const withImages = characters.find(c => c.image_count > 0);
    await selectChar((withImages || characters[0]).id);
  }
}

function renderCharBar() {
  const bar = document.getElementById('charsBar');
  bar.innerHTML = characters.map(c => {
    const badges = [];
    if (c.is_character_of_week) badges.push('<span class="char-badge cotw" title="Character of the Week">★</span>');
    if (c.is_featured) badges.push('<span class="char-badge feat" title="Featured">●</span>');
    return `<button class="char-btn ${c.id === currentChar ? 'active' : ''}"
            style="--char-color: ${c.color}"
            onclick="selectChar('${c.id}')">
      ${badges.join('')}${c.name}
      <span class="count">${c.image_count}</span>
    </button>`;
  }).join('');
}

async function selectChar(charId) {
  if (charId === currentChar) return;
  await autoSaveIfDirty();
  currentChar = charId;
  renderCharBar();
  if (!manifests[charId]) {
    const resp = await fetch(`/api/manifest/${charId}`);
    manifests[charId] = await resp.json();
    originalManifests[charId] = JSON.parse(JSON.stringify(manifests[charId]));
  }
  // Default to first path
  const paths = Object.keys(manifests[charId] || {});
  currentPath = paths.length > 0 ? paths[0] : null;
  renderGallery();
}

async function selectPath(path) {
  if (path === currentPath) return;
  await autoSaveIfDirty();
  currentPath = path;
  renderGallery();
}

function renderGallery() {
  const main = document.getElementById('main');
  const manifest = manifests[currentChar];
  const char = characters.find(c => c.id === currentChar);
  if (!manifest || Object.keys(manifest).length === 0) {
    main.innerHTML = `<div class="empty-state"><h2>No gallery manifest</h2><p>No gallery_manifest.json found for ${char.name}</p></div>`;
    return;
  }

  let html = '';

  // Home Page Placement section
  const isFeatured = char.is_featured || false;
  const isCotw = char.is_character_of_week || false;
  const hasFeaturedImg = char.featured_image || false;
  const featuredImgSrc = hasFeaturedImg ? `/special/${currentChar}/featured.jpg?t=${Date.now()}` : null;
  html += `<div class="home-placement-section">
    <div class="hp-row">
      <span class="hp-label">Home Page</span>
      <span class="hp-pill ${isFeatured ? 'hp-on' : ''}" onclick="toggleFeatured()">${isFeatured ? '● Featured' : '○ Featured'}</span>
      <span class="hp-pill hp-cotw ${isCotw ? 'hp-on' : ''}" onclick="toggleCharacterOfWeek()">${isCotw ? '★ Character of the Week' : '☆ Character of the Week'}</span>
    </div>
    <div class="hp-featured-img">
      <div class="hp-featured-label">Featured Tile Image <span style="color:#666;font-size:11px">(landscape)</span></div>
      <div class="hp-featured-card" onclick="uploadFeaturedImage()">
        ${hasFeaturedImg
          ? `<img src="${featuredImgSrc}" onerror="this.replaceWith(createEmpty())"><button class="btn-clear" onclick="event.stopPropagation();clearFeaturedImage()">Remove</button>`
          : `<div class="empty" style="height:80px;display:flex;align-items:center;justify-content:center;color:#666;font-size:12px;cursor:pointer">Click to upload</div>`
        }
      </div>
    </div>
  </div>`;

  // Special images section
  html += `<div class="special-section"><div class="special-header">Special Images</div><div class="special-grid">`;
  const roles = ['paywall_sad', 'level_up_happy', 'event_diary_unlock', 'event_memory_unlock', 'event_anniversary', 'event_secret_unlock', 'event_music_access'];
  for (const role of roles) {
    const hasImg = char.specials[role];
    const label = role.replace(/_/g, ' ');
    html += `<div class="special-card" ondragover="onSpecialDragOver(event)" ondragleave="onSpecialDragLeave(event)" ondrop="onSpecialDrop(event, '${role}')">`;
    if (hasImg) {
      const spSrc = `/special/${currentChar}/${role}.jpg?t=${Date.now()}`;
      html += `<img src="${spSrc}" onerror="this.replaceWith(createEmpty())" style="cursor:pointer" onclick="openLightboxSrc('${spSrc}', '${role}')">`;
      html += `<button class="btn-clear" onclick="clearSpecial('${role}')">Remove</button>`;
    } else {
      html += `<div class="empty">Drop or assign</div>`;
    }
    html += `<div class="role-name">${label}</div></div>`;
  }
  html += `</div></div>`;

  // Category images section (global)
  if (categories.length > 0) {
    html += `<div class="category-section"><div class="category-header">Category Images <span class="badge">Global</span></div><div class="category-grid">`;
    for (const cat of categories) {
      const grad = cat.tile_gradient || ['#333', '#555'];
      html += `<div class="category-card" ondragover="onCategoryDragOver(event)" ondragleave="onCategoryDragLeave(event)" ondrop="onCategoryDrop(event, '${cat.id}')">`;
      if (cat.has_image) {
        const catSrc = `/category-image/${cat.id}.jpg?t=${Date.now()}`;
        html += `<img src="${catSrc}" style="cursor:pointer" onclick="openLightboxSrc('${catSrc}', '${cat.label}')">`;
        html += `<button class="btn-clear" onclick="clearCategoryImage('${cat.id}')">Remove</button>`;
      } else {
        html += `<div class="cat-preview" style="background: linear-gradient(135deg, ${grad[0]}, ${grad[1]})">${cat.label}</div>`;
      }
      html += `<div class="cat-label">${cat.label}</div></div>`;
    }
    html += `</div></div>`;
  }

  // Detect flat vs legacy manifest format
  const isFlat = Array.isArray(manifest.images);
  const allImages = isFlat ? manifest.images : [];
  const charColor = char.color;

  if (isFlat) {
    // Flat gallery: single list of images
    html += `<div class="path-tabs" style="--char-color: ${charColor}">`;
    html += `<button class="path-tab active" style="--char-color: ${charColor}">Images<span class="tab-count">${allImages.length}</span></button>`;
    html += `</div>`;

    html += `<div class="tier-section">`;
    html += `<div class="image-grid" data-path="images" data-tier="flat" ondragover="onDragOver(event)" ondragleave="onDragLeave(event)" ondrop="onDrop(event)">`;
    allImages.forEach((img, idx) => {
      const src = `/gallery/${currentChar}/${img.id}.jpg`;
      const level = img.unlock_level || '?';
      html += `
        <div class="image-card" draggable="true" data-path="images" data-tier="flat" data-idx="${idx}"
             ondragstart="onDragStart(event, 'images', 'flat', ${idx})" ondragend="onDragEnd(event)">
          <img src="${src}" onerror="this.outerHTML='<div class=\\'missing\\'>No image</div>'" loading="lazy" onclick="openLightboxFlat(${idx})">
          <div class="overlay">
            <span class="idx">#${idx + 1}</span>
            <span class="level-badge">Lv ${level}</span>
            <div class="actions">
              <button class="btn btn-special" onclick="openAssignModal('images', 'flat', ${idx})" title="Assign as special">&#9733;</button>
              <button class="btn btn-delete" onclick="deleteImage('images', 'flat', ${idx})" title="Delete">&times;</button>
            </div>
          </div>
          <div class="label">${img.id}</div>
        </div>`;
    });
    html += `</div></div>`;
  }

  // Avatar section (below gallery)
  html += `<div class="avatars-section"><div class="avatars-header">Avatar</div>`;
  html += `<div class="avatars-row">`;

  // Current avatar
  if (char.has_avatar) {
    const avSrc = `/special/${currentChar}/avatar.jpg?t=${Date.now()}`;
    const sourceLabel = char.avatar_source ? `Source: ${char.avatar_source}` : 'avatar.jpg';
    html += `<div class="avatar-card selected"><img src="${avSrc}" width="150" height="150" style="object-fit:cover;cursor:pointer" onclick="openLightboxSrc('${avSrc}', 'avatar.jpg')"><div class="avatar-label">${sourceLabel}</div></div>`;
  } else if (char.has_reference) {
    const refSrc = `/reference/${currentChar}/reference.png?t=${Date.now()}`;
    html += `<div class="avatar-card"><img src="${refSrc}" width="150" height="150" style="object-fit:cover;cursor:pointer" onclick="openLightboxSrc('${refSrc}', 'reference.png')"><div class="avatar-label">reference (no avatar.jpg)</div></div>`;
  } else {
    html += `<div class="avatar-card"><div class="empty" style="width:150px;height:150px">No avatar</div><div class="avatar-label">Set from gallery &#9733;</div></div>`;
  }

  // Reference image (if different from avatar)
  if (char.has_reference) {
    const refSrc = `/reference/${currentChar}/reference.png?t=${Date.now()}`;
    html += `<div class="avatar-card"><img src="${refSrc}" width="150" height="150" style="object-fit:cover;cursor:pointer" onclick="openLightboxSrc('${refSrc}', 'reference.png')"><div class="avatar-label">reference.png</div></div>`;
  }

  html += `</div>`;

  // Avatar candidates (collapsed, show only if present)
  if (char.avatar_candidates && char.avatar_candidates.length > 0) {
    html += `<div class="avatars-row-label" style="margin-top:12px">Candidates</div><div class="avatars-row">`;
    for (const v of char.avatar_candidates) {
      const origSrc = `/avatar_default/${currentChar}/v${v}_original_1024x1024.png`;
      const thumbSrc = `/avatar_default/${currentChar}/v${v}_256x256.png?t=${Date.now()}`;
      html += `<div class="avatar-card"><img src="${thumbSrc}" width="100" height="100" style="object-fit:cover;cursor:pointer" onclick="openLightboxSrc('${origSrc}', 'Candidate v${v}')"><div class="avatar-label">v${v}</div></div>`;
    }
    html += `</div>`;
  }

  html += `</div>`;

  main.innerHTML = html;
}

// Drag & drop
function onDragStart(e, path, tier, idx) {
  dragData = { path, tier, idx };
  e.target.closest('.image-card').classList.add('dragging');
  e.dataTransfer.effectAllowed = 'copyMove';
}
function onDragEnd(e) {
  e.target.closest('.image-card')?.classList.remove('dragging');
  document.querySelectorAll('.drag-over').forEach(el => el.classList.remove('drag-over'));
}
function onDragOver(e) {
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
  e.currentTarget.classList.add('drag-over');
}
function onDragLeave(e) {
  e.currentTarget.classList.remove('drag-over');
}
function onDrop(e) {
  e.preventDefault();
  e.currentTarget.classList.remove('drag-over');
  if (!dragData) return;
  const targetPath = e.currentTarget.dataset.path;
  const targetTier = e.currentTarget.dataset.tier;
  // Only allow reorder within same path/tier
  if (dragData.path !== targetPath || dragData.tier !== targetTier) return;

  // Find which image we dropped onto
  const cards = [...e.currentTarget.querySelectorAll('.image-card')];
  let targetIdx = cards.length - 1;
  for (let i = 0; i < cards.length; i++) {
    const rect = cards[i].getBoundingClientRect();
    if (e.clientX < rect.left + rect.width / 2) { targetIdx = i; break; }
  }
  if (targetIdx === dragData.idx) return;

  const manifest = manifests[currentChar];
  const images = getManifestImages(manifest, targetPath, targetTier);
  const [moved] = images.splice(dragData.idx, 1);
  images.splice(targetIdx > dragData.idx ? targetIdx - 1 : targetIdx, 0, moved);
  markDirty();
  renderGallery();
}

// Drag & drop onto special images
function onSpecialDragOver(e) {
  e.preventDefault();
  e.dataTransfer.dropEffect = 'copy';
  e.currentTarget.classList.add('drag-over');
}
function onSpecialDragLeave(e) {
  e.currentTarget.classList.remove('drag-over');
}
async function onSpecialDrop(e, role) {
  e.preventDefault();
  e.currentTarget.classList.remove('drag-over');
  if (!dragData) return;
  const manifest = manifests[currentChar];
  const img = getManifestImages(manifest, dragData.path, dragData.tier)[dragData.idx];
  const resp = await fetch('/api/assign-special', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ character: currentChar, image_id: img.id, role }),
  });
  const result = await resp.json();
  if (result.ok) {
    toast(`Assigned ${img.id} as ${role.replace(/_/g, ' ')}`);
    const char = characters.find(c => c.id === currentChar);
    char.specials[role] = true;
    renderGallery();
  } else {
    toast(result.error || 'Failed', true);
  }
}

// Drag & drop onto category images
function onCategoryDragOver(e) {
  e.preventDefault();
  e.dataTransfer.dropEffect = 'copy';
  e.currentTarget.classList.add('drag-over');
}
function onCategoryDragLeave(e) {
  e.currentTarget.classList.remove('drag-over');
}
async function onCategoryDrop(e, categoryId) {
  e.preventDefault();
  e.currentTarget.classList.remove('drag-over');
  if (!dragData) return;
  const manifest = manifests[currentChar];
  const img = getManifestImages(manifest, dragData.path, dragData.tier)[dragData.idx];
  const src = `/gallery/${currentChar}/${img.id}.jpg`;
  const resp = await fetch('/api/assign-category-image', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ category_id: categoryId, source: `${currentChar}/images/gallery/${img.id}.jpg` }),
  });
  const result = await resp.json();
  if (result.ok) {
    toast(`Assigned ${img.id} as ${categoryId} category image`);
    const cat = categories.find(c => c.id === categoryId);
    if (cat) cat.has_image = true;
    renderGallery();
  } else {
    toast(result.error || 'Failed', true);
  }
}

async function clearCategoryImage(categoryId) {
  if (!confirm(`Remove ${categoryId} category image?`)) return;
  const resp = await fetch('/api/clear-category-image', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ category_id: categoryId }),
  });
  const result = await resp.json();
  if (result.ok) {
    toast(`Removed ${categoryId} category image`);
    const cat = categories.find(c => c.id === categoryId);
    if (cat) cat.has_image = false;
    renderGallery();
  }
}

function deleteImage(path, tier, idx) {
  const manifest = manifests[currentChar];
  const images = getManifestImages(manifest, path, tier);
  const img = images[idx];
  if (!confirm(`Delete ${img.id}?`)) return;
  images.splice(idx, 1);
  // Also delete from disk via API
  fetch('/api/delete-image', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ character: currentChar, image_id: img.id }),
  });
  markDirty();
  renderGallery();
}

async function toggleFlirt(path, tier, idx) {
  const resp = await fetch('/api/toggle-flirt', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ character: currentChar, path, tier, idx }),
  });
  const result = await resp.json();
  if (result.ok) {
    getManifestImages(manifests[currentChar], path, tier)[idx].flirt_only = result.flirt_only;
    renderGallery();
  }
}

async function toggleCharacterOfWeek() {
  const resp = await fetch('/api/toggle-cotw', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ character: currentChar }),
  });
  const result = await resp.json();
  if (result.ok) {
    // Exclusive: clear all others, set current
    for (const c of characters) {
      c.is_character_of_week = (c.id === currentChar) ? result.is_character_of_week : false;
    }
    renderCharBar();
    renderGallery();
  }
}

async function toggleFeatured() {
  const resp = await fetch('/api/toggle-featured', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ character: currentChar }),
  });
  const result = await resp.json();
  if (result.ok) {
    const char = characters.find(c => c.id === currentChar);
    if (char) char.is_featured = result.is_featured;
    renderCharBar();
    renderGallery();
  }
}

function openAssignModal(path, tier, idx) {
  assignTarget = { path, tier, idx };
  const modal = document.getElementById('modal');
  const list = document.getElementById('roleList');
  let html = `<div class="role-option" style="color:#22c55e;font-weight:600" onclick="setAsAvatar()">Set as Avatar</div>`;
  html += `<div class="role-option" style="color:#f59e0b;font-weight:600" onclick="setAsFeaturedImage()">Set as Featured Image</div>`;
  html += `<div style="border-top:1px solid #333; margin:12px 0 8px; padding-top:8px; font-size:12px; color:#666; text-transform:uppercase; letter-spacing:1px">Special images</div>`;
  const roles = ['paywall_sad', 'level_up_happy', 'event_diary_unlock', 'event_memory_unlock', 'event_anniversary', 'event_secret_unlock', 'event_music_access'];
  html += roles.map(r => `
    <div class="role-option" onclick="assignSpecial('${r}')">${r.replace(/_/g, ' ')}</div>
  `).join('');
  if (categories.length > 0) {
    html += `<div style="border-top:1px solid #333; margin:12px 0 8px; padding-top:8px; font-size:12px; color:#666; text-transform:uppercase; letter-spacing:1px">Category image</div>`;
    html += categories.map(c => `
      <div class="role-option" onclick="assignCategoryFromModal('${c.id}')">${c.label}</div>
    `).join('');
  }
  list.innerHTML = html;
  modal.classList.add('show');
}

function closeModal() {
  document.getElementById('modal').classList.remove('show');
  assignTarget = null;
}

async function assignCategoryFromModal(categoryId) {
  if (!assignTarget) return;
  const manifest = manifests[currentChar];
  const img = getManifestImages(manifest, assignTarget.path, assignTarget.tier)[assignTarget.idx];
  closeModal();
  const resp = await fetch('/api/assign-category-image', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ category_id: categoryId, source: `${currentChar}/images/gallery/${img.id}.jpg` }),
  });
  const result = await resp.json();
  if (result.ok) {
    toast(`Assigned ${img.id} as ${categoryId} category image`);
    const cat = categories.find(c => c.id === categoryId);
    if (cat) cat.has_image = true;
    renderGallery();
  } else {
    toast(result.error || 'Failed', true);
  }
}

async function assignSpecial(role) {
  if (!assignTarget) return;
  const manifest = manifests[currentChar];
  const img = getManifestImages(manifest, assignTarget.path, assignTarget.tier)[assignTarget.idx];
  closeModal();
  const resp = await fetch('/api/assign-special', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ character: currentChar, image_id: img.id, role }),
  });
  const result = await resp.json();
  if (result.ok) {
    toast(`Assigned ${img.id} as ${role}`);
    // Update local state
    const char = characters.find(c => c.id === currentChar);
    char.specials[role] = true;
    renderGallery();
  } else {
    toast(result.error || 'Failed', true);
  }
}

async function clearSpecial(role) {
  if (!confirm(`Remove ${role.replace(/_/g, ' ')} image?`)) return;
  const resp = await fetch('/api/clear-special', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ character: currentChar, role }),
  });
  const result = await resp.json();
  if (result.ok) {
    toast(`Removed ${role}`);
    const char = characters.find(c => c.id === currentChar);
    char.specials[role] = false;
    renderGallery();
  }
}

async function setAsFeaturedImage() {
  if (!assignTarget) return;
  const manifest = manifests[currentChar];
  const img = getManifestImages(manifest, assignTarget.path, assignTarget.tier)[assignTarget.idx];
  closeModal();
  const resp = await fetch('/api/set-featured-image', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ character: currentChar, image_id: img.id }),
  });
  const result = await resp.json();
  if (result.ok) {
    toast(`Set ${img.id} as featured image`);
    const char = characters.find(c => c.id === currentChar);
    char.featured_image = img.id;
    renderGallery();
  } else {
    toast(result.error || 'Failed', true);
  }
}

function uploadFeaturedImage() {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/jpeg,image/png,image/webp';
  input.onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const formData = new FormData();
    formData.append('file', file);
    formData.append('character', currentChar);
    const resp = await fetch('/api/upload-featured-image', { method: 'POST', body: formData });
    const result = await resp.json();
    if (result.ok) {
      toast('Featured image uploaded');
      const char = characters.find(c => c.id === currentChar);
      char.featured_image = true;
      renderGallery();
    } else {
      toast(result.error || 'Upload failed', true);
    }
  };
  input.click();
}

async function clearFeaturedImage() {
  const resp = await fetch('/api/clear-featured-image', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ character: currentChar }),
  });
  const result = await resp.json();
  if (result.ok) {
    toast('Featured image removed');
    const char = characters.find(c => c.id === currentChar);
    char.featured_image = false;
    renderGallery();
  }
}

async function setAsAvatar() {
  if (!assignTarget) return;
  const manifest = manifests[currentChar];
  const img = getManifestImages(manifest, assignTarget.path, assignTarget.tier)[assignTarget.idx];
  closeModal();
  const resp = await fetch('/api/set-avatar', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ character: currentChar, image_id: img.id }),
  });
  const result = await resp.json();
  if (result.ok) {
    toast(`Set ${img.id} as avatar`);
    const char = characters.find(c => c.id === currentChar);
    char.has_avatar = true;
    char.avatar_source = img.id;
    renderGallery();
  } else {
    toast(result.error || 'Failed', true);
  }
}

function markDirty() {
  dirty[currentChar] = true;
  document.getElementById('saveBar').classList.add('show');
}

async function saveChanges() {
  for (const charId of Object.keys(dirty)) {
    await fetch('/api/save-manifest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ character: charId, manifest: manifests[charId] }),
    });
    originalManifests[charId] = JSON.parse(JSON.stringify(manifests[charId]));
  }
  dirty = {};
  document.getElementById('saveBar').classList.remove('show');
  toast('Saved!');
}

function discardChanges() {
  for (const charId of Object.keys(dirty)) {
    manifests[charId] = JSON.parse(JSON.stringify(originalManifests[charId]));
  }
  dirty = {};
  document.getElementById('saveBar').classList.remove('show');
  renderGallery();
}

function addImages(path, tier) {
  const input = document.createElement('input');
  input.type = 'file';
  input.multiple = true;
  input.accept = 'image/jpeg,image/png,image/webp';
  input.onchange = async () => {
    if (!input.files.length) return;
    const formData = new FormData();
    formData.append('character', currentChar);
    formData.append('path', path);
    formData.append('tier', tier);
    for (const f of input.files) formData.append('files', f);
    try {
      const resp = await fetch('/api/add-images', { method: 'POST', body: formData });
      const result = await resp.json();
      if (result.ok) {
        const manifest = manifests[currentChar];
        const images = getManifestImages(manifest, path, tier);
        for (const img of result.images) {
          images.push(img);
        }
        // Update image count in character bar
        const char = characters.find(c => c.id === currentChar);
        char.image_count += result.images.length;
        markDirty();
        renderCharBar();
        renderGallery();
        toast(`Added ${result.images.length} image(s)`);
      } else {
        toast(result.error || 'Upload failed', true);
      }
    } catch (err) {
      toast('Upload failed: ' + err.message, true);
    }
  };
  input.click();
}

// Lightbox
let lbImages = [];
let lbIndex = 0;

function getManifestImages(manifest, path, tier) {
  if (tier === 'flat' && Array.isArray(manifest.images)) {
    return manifest.images;
  }
  return manifest[path] && manifest[path][tier] ? manifest[path][tier].images || [] : [];
}

function openLightboxFlat(idx) {
  const manifest = manifests[currentChar];
  const images = manifest.images || [];
  lbImages = images.map(img => ({ src: `/gallery/${currentChar}/${img.id}.jpg`, label: img.id }));
  lbIndex = idx;
  showLightboxImage();
  document.getElementById('lightbox').classList.add('show');
}

function openLightbox(path, tier, idx) {
  const manifest = manifests[currentChar];
  if (tier === 'flat') { openLightboxFlat(idx); return; }
  if (path && tier !== undefined) {
    lbImages = [];
    let pos = 0;
    for (const [t, td] of Object.entries(manifest[path])) {
      for (const img of (td.images || [])) {
        lbImages.push({ src: `/gallery/${currentChar}/${img.id}.jpg`, label: img.id });
      }
      if (t === tier) { pos += idx; break; }
      pos += (td.images || []).length;
    }
    lbIndex = pos;
  }
  showLightboxImage();
  document.getElementById('lightbox').classList.add('show');
}

function openLightboxSrc(src, label) {
  lbImages = [{ src, label }];
  lbIndex = 0;
  showLightboxImage();
  document.getElementById('lightbox').classList.add('show');
}

function showLightboxImage() {
  const img = lbImages[lbIndex];
  document.getElementById('lbImg').src = img.src;
  document.getElementById('lbLabel').textContent = img.label;
  document.getElementById('lbCounter').textContent = lbImages.length > 1 ? `${lbIndex + 1} / ${lbImages.length}` : '';
}

function closeLightbox() {
  document.getElementById('lightbox').classList.remove('show');
}

function lbNavigate(dir) {
  if (lbImages.length <= 1) return;
  lbIndex = (lbIndex + dir + lbImages.length) % lbImages.length;
  showLightboxImage();
}

document.addEventListener('keydown', e => {
  if (!document.getElementById('lightbox').classList.contains('show')) return;
  if (e.key === 'Escape') closeLightbox();
  else if (e.key === 'ArrowLeft') lbNavigate(-1);
  else if (e.key === 'ArrowRight') lbNavigate(1);
});

function toast(msg, isError = false) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.className = 'toast show' + (isError ? ' error' : '');
  setTimeout(() => el.className = 'toast', 2000);
}

init();
</script>
</body>
</html>
"""


HTML_TEXTS_PAGE = r"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Texts & Prompts</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #0a0a0f; color: #e0e0e0; }
  .header { padding: 16px 24px; background: #111118; border-bottom: 1px solid #2a2a3e; display: flex; align-items: center; gap: 16px; }
  .header h1 { font-size: 20px; font-weight: 600; }
  .header .subtitle { color: #888; font-size: 13px; }
  .nav-links { margin-left: auto; display: flex; gap: 4px; }
  .nav-link { padding: 6px 16px; border-radius: 6px; color: #888; text-decoration: none; font-size: 13px; font-weight: 500; transition: all 0.2s; }
  .nav-link:hover { color: #ccc; background: #1a1a2e; }
  .nav-link.active { color: #fff; background: #7C3AED; }

  .chars-bar { display: flex; gap: 8px; padding: 16px 24px; overflow-x: auto; background: #0d0d14; border-bottom: 1px solid #1a1a2e; }
  .char-btn { padding: 8px 16px; border-radius: 20px; border: 2px solid #333; background: #1a1a2e; color: #ccc; cursor: pointer; font-size: 13px; white-space: nowrap; transition: all 0.2s; display: flex; align-items: center; gap: 6px; }
  .char-btn:hover { border-color: #555; }
  .char-btn.active { border-color: var(--char-color); color: #fff; background: color-mix(in srgb, var(--char-color) 20%, #1a1a2e); }
  .char-btn .count { background: #333; padding: 2px 6px; border-radius: 10px; font-size: 11px; }
  .char-btn.active .count { background: var(--char-color); }
  .char-badge { font-size: 11px; line-height: 1; margin-right: 2px; }
  .char-badge.cotw { color: #fbbf24; }
  .char-badge.feat { color: #22c55e; font-size: 8px; }

  .main { padding: 24px; max-width: 1200px; margin: 0 auto; padding-bottom: 60px; }

  .section-tabs { display: flex; gap: 4px; margin-bottom: 20px; flex-wrap: wrap; }
  .section-tab { padding: 8px 16px; border-radius: 8px; border: 2px solid #2a2a3e; background: #1a1a2e; color: #888; cursor: pointer; font-size: 13px; font-weight: 500; transition: all 0.2s; }
  .section-tab:hover { border-color: #555; color: #ccc; }
  .section-tab.active { border-color: var(--char-color, #A78BFA); color: #fff; background: color-mix(in srgb, var(--char-color, #A78BFA) 15%, #1a1a2e); }

  .text-card { background: #111118; border: 1px solid #2a2a3e; border-radius: 12px; padding: 20px; margin-bottom: 16px; }
  .text-card h2 { font-size: 16px; font-weight: 600; margin-bottom: 12px; color: #e0e0e0; }
  .text-card h3 { font-size: 14px; font-weight: 600; margin: 16px 0 8px; color: #A78BFA; }
  .text-card h3:first-child { margin-top: 0; }

  .prompt-block { background: #0a0a0f; border: 1px solid #1a1a2e; border-radius: 8px; padding: 16px; margin-bottom: 12px; font-size: 13px; line-height: 1.7; white-space: pre-wrap; word-wrap: break-word; color: #ccc; max-height: 600px; overflow-y: auto; }
  .prompt-block::-webkit-scrollbar { width: 6px; }
  .prompt-block::-webkit-scrollbar-track { background: transparent; }
  .prompt-block::-webkit-scrollbar-thumb { background: #333; border-radius: 3px; }

  .scenario-card { background: #0a0a0f; border: 1px solid #1a1a2e; border-radius: 8px; padding: 16px; margin-bottom: 12px; }
  .scenario-card .sc-header { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
  .scenario-card .sc-title { font-weight: 600; font-size: 14px; }
  .scenario-card .sc-id { font-size: 11px; color: #666; background: #1a1a2e; padding: 2px 8px; border-radius: 4px; }
  .scenario-card .sc-desc { font-size: 13px; color: #999; margin-bottom: 8px; font-style: italic; }
  .scenario-card .sc-opening { font-size: 13px; color: #ccc; line-height: 1.6; background: #111118; padding: 12px; border-radius: 6px; border-left: 3px solid var(--char-color, #A78BFA); }

  .fact-row { display: flex; gap: 8px; align-items: flex-start; padding: 8px 0; border-bottom: 1px solid #1a1a2e; }
  .fact-row:last-child { border-bottom: none; }
  .fact-cat { font-size: 11px; background: #1a1a2e; color: #A78BFA; padding: 2px 8px; border-radius: 4px; white-space: nowrap; min-width: 80px; text-align: center; flex-shrink: 0; }
  .fact-text { font-size: 13px; color: #ccc; line-height: 1.5; }

  .milestone-card { background: #0a0a0f; border: 1px solid #1a1a2e; border-radius: 8px; padding: 16px; margin-bottom: 8px; }
  .milestone-card .ms-header { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
  .milestone-card .ms-level { font-size: 12px; font-weight: 700; color: #A78BFA; background: rgba(167,139,250,0.15); padding: 2px 8px; border-radius: 4px; }
  .milestone-card .ms-name { font-weight: 600; font-size: 14px; }
  .milestone-card .ms-hint { font-size: 13px; color: #888; margin-bottom: 4px; }
  .milestone-card .ms-hint b { color: #999; }
  .milestone-card .ms-behavior { font-size: 13px; color: #ccc; line-height: 1.5; }
  .milestone-card .ms-unlocks { font-size: 11px; color: #22c55e; margin-top: 4px; }

  .path-tabs { display: flex; gap: 4px; margin-bottom: 12px; }
  .path-tab { padding: 6px 14px; border-radius: 6px; border: 1px solid #2a2a3e; background: #1a1a2e; color: #888; cursor: pointer; font-size: 12px; font-weight: 500; transition: all 0.2s; text-transform: capitalize; }
  .path-tab:hover { border-color: #555; color: #ccc; }
  .path-tab.active { border-color: var(--char-color, #A78BFA); color: #fff; background: color-mix(in srgb, var(--char-color, #A78BFA) 15%, #1a1a2e); }

  .hint-grid { display: grid; grid-template-columns: auto 1fr; gap: 4px 12px; font-size: 13px; }
  .hint-level { color: #A78BFA; font-weight: 600; text-align: right; padding: 4px 0; }
  .hint-text { color: #ccc; padding: 4px 0; border-bottom: 1px solid #0d0d14; }

  .secret-card { background: #12121e; border: 1px solid #2a2a3e; border-radius: 8px; padding: 14px 16px; margin-bottom: 10px; transition: border-color 0.2s; }
  .secret-card:hover { border-color: #444; }
  .secret-header { display: flex; align-items: center; gap: 10px; margin-bottom: 8px; }
  .secret-number { font-size: 12px; font-weight: 700; color: #A78BFA; background: rgba(167,139,250,0.15); padding: 2px 8px; border-radius: 4px; white-space: nowrap; }
  .secret-level { font-size: 11px; color: #666; }
  .secret-depth { font-size: 11px; color: #f59e0b; font-weight: 500; text-transform: uppercase; letter-spacing: 0.5px; }
  .secret-content { font-size: 13px; color: #ccc; line-height: 1.6; }

  .empty-state { padding: 60px; text-align: center; color: #555; }
  .empty-state h2 { font-size: 18px; margin-bottom: 8px; }

  .copy-btn { padding: 4px 10px; background: rgba(167,139,250,0.15); color: #A78BFA; border: 1px solid rgba(167,139,250,0.3); border-radius: 6px; cursor: pointer; font-size: 11px; float: right; transition: all 0.2s; }
  .copy-btn:hover { background: rgba(167,139,250,0.3); }

  .toast { position: fixed; bottom: 24px; right: 24px; background: #22c55e; color: #fff; padding: 12px 20px; border-radius: 8px; font-size: 14px; opacity: 0; transition: opacity 0.3s; pointer-events: none; z-index: 100; }
  .toast.show { opacity: 1; }
</style>
</head>
<body>

<div class="header">
  <h1>Texts & Prompts</h1>
  <span class="subtitle">Generated prompts, scenarios, milestones, and hints</span>
  <div class="nav-links">
    <a class="nav-link" href="/">Gallery</a>
    <a class="nav-link active" href="/texts">Texts</a>
    <a class="nav-link" href="/deploy">Deploy</a>
  </div>
</div>

<div class="chars-bar" id="charsBar"></div>
<div class="main" id="main"></div>
<div class="toast" id="toast"></div>

<script>
let characters = [];
let textData = {};
let currentChar = null;
let currentSection = 'system_prompt';

const SECTIONS = [
  { key: 'system_prompt', label: 'System Prompt' },
  { key: 'scenarios', label: 'Scenarios' },
  { key: 'knowledge_facts', label: 'Knowledge Facts' },
  { key: 'milestones', label: 'Milestones' },
  { key: 'level_hints', label: 'Level Hints' },
  { key: 'secrets', label: 'Secrets' },
  { key: 'backstory', label: 'Backstory' },
];

async function init() {
  const resp = await fetch('/api/text-characters');
  characters = await resp.json();
  renderCharBar();
  if (characters.length > 0) {
    await selectChar(characters[0].id);
  }
}

function renderCharBar() {
  const bar = document.getElementById('charsBar');
  bar.innerHTML = characters.map(c => `
    <button class="char-btn ${c.id === currentChar ? 'active' : ''}"
            style="--char-color: ${c.color}"
            onclick="selectChar('${c.id}')">
      ${c.name}
      <span class="count">${c.text_files}</span>
    </button>
  `).join('');
}

async function selectChar(charId) {
  if (charId === currentChar) return;
  currentChar = charId;
  renderCharBar();
  if (!textData[charId]) {
    const resp = await fetch(`/api/text-data/${charId}`);
    textData[charId] = await resp.json();
  }
  // Auto-select first available section
  const data = textData[charId];
  const available = SECTIONS.filter(s => data[s.key]);
  if (available.length > 0 && !data[currentSection]) {
    currentSection = available[0].key;
  }
  renderContent();
}

function selectSection(key) {
  currentSection = key;
  renderContent();
}

function renderContent() {
  const main = document.getElementById('main');
  const data = textData[currentChar];
  const char = characters.find(c => c.id === currentChar);
  if (!data || Object.keys(data).length === 0) {
    main.innerHTML = `<div class="empty-state"><h2>No text data</h2><p>No generated text files found for ${char.name}</p></div>`;
    return;
  }

  let html = '';

  // Section tabs
  html += `<div class="section-tabs" style="--char-color: ${char.color}">`;
  for (const s of SECTIONS) {
    if (!data[s.key]) continue;
    html += `<button class="section-tab ${currentSection === s.key ? 'active' : ''}" style="--char-color: ${char.color}" onclick="selectSection('${s.key}')">${s.label}</button>`;
  }
  html += `</div>`;

  // Section content
  if (currentSection === 'system_prompt' && data.system_prompt) {
    html += renderSystemPrompt(data.system_prompt);
  } else if (currentSection === 'scenarios' && data.scenarios) {
    html += renderScenarios(data.scenarios, char);
  } else if (currentSection === 'knowledge_facts' && data.knowledge_facts) {
    html += renderKnowledgeFacts(data.knowledge_facts);
  } else if (currentSection === 'milestones' && data.milestones) {
    html += renderMilestones(data.milestones, char);
  } else if (currentSection === 'level_hints' && data.level_hints) {
    html += renderLevelHints(data.level_hints, char);
  } else if (currentSection === 'secrets' && data.secrets) {
    html += renderSecrets(data.secrets, char);
  } else if (currentSection === 'backstory' && data.backstory) {
    html += renderBackstory(data.backstory);
  }

  main.innerHTML = html;
}

function renderSystemPrompt(text) {
  // Parse sections from markdown-like format
  const sections = text.split(/^# /m).filter(Boolean);
  let html = `<div class="text-card"><h2>System Prompt <button class="copy-btn" onclick="copyText('system_prompt')">Copy all</button></h2>`;
  html += `<div class="prompt-block" id="system_prompt_text">`;
  html += escapeHtml(text);
  html += `</div></div>`;
  return html;
}

function renderBackstory(text) {
  let html = `<div class="text-card"><h2>Backstory <button class="copy-btn" onclick="copyText('backstory_text')">Copy</button></h2>`;
  html += `<div class="prompt-block" id="backstory_text">${escapeHtml(text)}</div></div>`;
  return html;
}

function renderScenarios(scenarios, char) {
  let html = `<div class="text-card"><h2>Scenarios (${scenarios.length})</h2>`;
  for (const sc of scenarios) {
    html += `<div class="scenario-card" style="--char-color: ${char.color}">`;
    html += `<div class="sc-header"><span class="sc-title">${escapeHtml(sc.title || '')}</span><span class="sc-id">${escapeHtml(sc.id || '')}</span></div>`;
    if (sc.description) html += `<div class="sc-desc">${escapeHtml(sc.description)}</div>`;
    if (sc.opening_message) html += `<div class="sc-opening">${escapeHtml(sc.opening_message)}</div>`;
    html += `</div>`;
  }
  html += `</div>`;
  return html;
}

function renderKnowledgeFacts(facts) {
  let html = `<div class="text-card"><h2>Knowledge Facts (${facts.length})</h2>`;
  for (const f of facts) {
    html += `<div class="fact-row"><span class="fact-cat">${escapeHtml(f.category || '')}</span><span class="fact-text">${escapeHtml(f.fact || '')}</span></div>`;
  }
  html += `</div>`;
  return html;
}

function renderMilestones(milestones, char) {
  const paths = Object.keys(milestones);
  let html = '';

  // Path sub-tabs
  if (!window._msPath || !milestones[window._msPath]) window._msPath = paths[0];
  html += `<div class="path-tabs" style="--char-color: ${char.color}">`;
  for (const p of paths) {
    html += `<button class="path-tab ${window._msPath === p ? 'active' : ''}" style="--char-color: ${char.color}" onclick="window._msPath='${p}';renderContent()">${p}</button>`;
  }
  html += `</div>`;

  const msData = milestones[window._msPath];
  const items = msData.milestones || msData;
  html += `<div class="text-card"><h2>Milestones — ${window._msPath} (${Array.isArray(items) ? items.length : 0})</h2>`;
  if (Array.isArray(items)) {
    for (const m of items) {
      html += `<div class="milestone-card">`;
      html += `<div class="ms-header"><span class="ms-level">Lv ${m.level}</span><span class="ms-name">${escapeHtml(m.name || '')}</span></div>`;
      if (m.hint) html += `<div class="ms-hint"><b>Hint:</b> ${escapeHtml(m.hint)}</div>`;
      if (m.behavior) html += `<div class="ms-behavior">${escapeHtml(m.behavior)}</div>`;
      if (m.unlocks && m.unlocks.length > 0) html += `<div class="ms-unlocks">Unlocks: ${m.unlocks.join(', ')}</div>`;
      html += `</div>`;
    }
  }
  html += `</div>`;
  return html;
}

function renderLevelHints(hints, char) {
  const paths = Object.keys(hints);
  let html = '';

  if (!window._lhPath || !hints[window._lhPath]) window._lhPath = paths[0];
  html += `<div class="path-tabs" style="--char-color: ${char.color}">`;
  for (const p of paths) {
    const count = Object.keys(hints[p]).length;
    html += `<button class="path-tab ${window._lhPath === p ? 'active' : ''}" style="--char-color: ${char.color}" onclick="window._lhPath='${p}';renderContent()">${p} (${count})</button>`;
  }
  html += `</div>`;

  const pathHints = hints[window._lhPath];
  const levels = Object.keys(pathHints).sort((a, b) => Number(a) - Number(b));
  html += `<div class="text-card"><h2>Level Hints — ${window._lhPath} (${levels.length} levels)</h2>`;
  html += `<div class="hint-grid">`;
  for (const lv of levels) {
    html += `<div class="hint-level">${lv}</div><div class="hint-text">${escapeHtml(pathHints[lv])}</div>`;
  }
  html += `</div></div>`;
  return html;
}

function renderSecrets(secrets, char) {
  let html = `<div class="text-card"><h2>Secrets (${secrets.length})</h2>`;
  for (const s of secrets) {
    html += `<div class="secret-card">`;
    html += `<div class="secret-header">`;
    html += `<span class="secret-number">#${s.secret_number}</span>`;
    html += `<span class="secret-depth">${escapeHtml(s.depth_label)}</span>`;
    html += `<span class="secret-level">Unlock: Lv ${s.unlock_level}</span>`;
    html += `</div>`;
    html += `<div class="secret-content">${escapeHtml(s.content)}</div>`;
    html += `</div>`;
  }
  html += `</div>`;
  return html;
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

function copyText(id) {
  const el = document.getElementById(id);
  if (!el) return;
  navigator.clipboard.writeText(el.textContent).then(() => toast('Copied!'));
}

function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.className = 'toast show';
  setTimeout(() => el.className = 'toast', 2000);
}

init();
</script>
</body>
</html>
"""


HTML_STUDIO_PAGE = r"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Character Studio</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #0a0a0f; color: #e0e0e0; }
  .header { padding: 16px 24px; background: #111118; border-bottom: 1px solid #2a2a3e; display: flex; align-items: center; gap: 16px; }
  .header h1 { font-size: 20px; font-weight: 600; }
  .header .subtitle { color: #888; font-size: 13px; }
  .nav-links { margin-left: auto; display: flex; gap: 4px; }
  .nav-link { padding: 6px 16px; border-radius: 6px; color: #888; text-decoration: none; font-size: 13px; font-weight: 500; transition: all 0.2s; }
  .nav-link:hover { color: #ccc; background: #1a1a2e; }
  .nav-link.active { color: #fff; background: #7C3AED; }

  .layout { display: flex; height: calc(100vh - 57px); }
  .sidebar { width: 200px; background: #111118; border-right: 1px solid #2a2a3e; overflow-y: auto; flex-shrink: 0; }
  .sidebar .char-item { padding: 10px 16px; cursor: pointer; font-size: 13px; border-left: 3px solid transparent; transition: all 0.15s; display: flex; align-items: center; gap: 8px; }
  .sidebar .char-item:hover { background: #1a1a2e; }
  .sidebar .char-item.active { background: #1a1a2e; border-left-color: var(--c); color: #fff; }
  .sidebar .char-item .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--c); flex-shrink: 0; }
  .sidebar .char-item .status-icons { margin-left: auto; font-size: 10px; color: #666; }
  .sidebar .create-btn { padding: 12px 16px; cursor: pointer; font-size: 13px; font-weight: 600; color: #22c55e; border-bottom: 1px solid #2a2a3e; display: flex; align-items: center; gap: 6px; }
  .sidebar .create-btn:hover { background: rgba(34,197,94,0.1); }

  .main-panel { flex: 1; overflow-y: auto; padding: 24px; }

  .section { background: #111118; border: 1px solid #2a2a3e; border-radius: 12px; padding: 20px; margin-bottom: 16px; }
  .section h2 { font-size: 16px; font-weight: 600; margin-bottom: 4px; }
  .section h3 { font-size: 14px; font-weight: 600; margin: 16px 0 8px; color: #A78BFA; }
  .section .desc { font-size: 13px; color: #888; margin-bottom: 12px; }

  .form-row { display: flex; gap: 12px; margin-bottom: 12px; align-items: center; }
  .form-row label { font-size: 13px; color: #aaa; width: 80px; flex-shrink: 0; }
  .form-row input, .form-row textarea { flex: 1; padding: 8px 12px; border-radius: 8px; border: 1px solid #333; background: #1a1a2e; color: #e0e0e0; font-size: 13px; font-family: inherit; }
  .form-row input:focus, .form-row textarea:focus { outline: none; border-color: #A78BFA; }
  .form-row textarea { min-height: 60px; resize: vertical; }

  .btn { padding: 8px 20px; border-radius: 8px; border: none; font-size: 13px; font-weight: 600; cursor: pointer; transition: all 0.2s; }
  .btn:disabled { opacity: 0.4; cursor: not-allowed; }
  .btn-primary { background: #7C3AED; color: #fff; }
  .btn-primary:hover:not(:disabled) { background: #6D28D9; }
  .btn-green { background: #22c55e; color: #fff; }
  .btn-green:hover:not(:disabled) { background: #16a34a; }
  .btn-secondary { background: #1a1a2e; color: #A78BFA; border: 1px solid #A78BFA; }
  .btn-secondary:hover:not(:disabled) { background: rgba(167,139,250,0.15); }
  .btn-sm { padding: 4px 12px; font-size: 12px; }
  .btn-danger { background: #dc2626; color: #fff; }
  .home-placement-section { margin-bottom: 20px; }
  .hp-row { display: flex; align-items: center; gap: 12px; margin-bottom: 12px; }
  .hp-label { font-size: 11px; font-weight: 700; color: #555; text-transform: uppercase; letter-spacing: 1px; white-space: nowrap; }
  .hp-pill { display: inline-block; padding: 7px 14px; border-radius: 20px; font-size: 12px; font-weight: 500; cursor: pointer; border: 1.5px solid #2a2a3e; background: #13131f; color: #666; transition: all 0.15s; white-space: nowrap; user-select: none; }
  .hp-pill:hover { border-color: #555; background: #1a1a2e; color: #999; }
  .hp-pill.hp-on { border-color: #22c55e; background: rgba(34,197,94,0.1); color: #4ade80; font-weight: 600; }
  .hp-pill.hp-cotw.hp-on { border-color: #A78BFA; background: rgba(124,58,237,0.12); color: #c4b5fd; font-weight: 600; }
  .hp-featured-img { margin-top: 4px; }
  .hp-featured-label { font-size: 11px; font-weight: 600; color: #888; margin-bottom: 6px; }
  .hp-featured-card { width: 200px; border-radius: 10px; overflow: hidden; border: 1.5px dashed #2a2a3e; cursor: pointer; position: relative; background: #13131f; }
  .hp-featured-card:hover { border-color: #555; }
  .hp-featured-card img { width: 100%; height: 100px; object-fit: cover; display: block; }
  .hp-featured-card .btn-clear { position: absolute; top: 4px; right: 4px; background: rgba(239,68,68,0.85); color: white; border: none; border-radius: 6px; padding: 2px 8px; font-size: 10px; cursor: pointer; }

  .file-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 4px; }
  .file-row { display: flex; align-items: center; gap: 8px; padding: 6px 10px; border-radius: 6px; font-size: 13px; }
  .file-row:hover { background: #1a1a2e; }
  .file-row .icon { font-size: 14px; width: 20px; text-align: center; }
  .file-row .fname { flex: 1; color: #ccc; }
  .file-row .missing { color: #666; font-style: italic; }
  .file-row .action-btn { font-size: 11px; padding: 2px 8px; border-radius: 4px; border: 1px solid #444; background: transparent; color: #888; cursor: pointer; }
  .file-row .action-btn:hover { border-color: #A78BFA; color: #A78BFA; }

  .step-grid { display: flex; flex-wrap: wrap; gap: 8px; }
  .step-btn { padding: 8px 16px; border-radius: 8px; border: 1px solid #333; background: #1a1a2e; color: #ccc; cursor: pointer; font-size: 12px; font-weight: 500; transition: all 0.15s; }
  .step-btn:hover { border-color: #A78BFA; color: #A78BFA; }
  .step-btn:disabled { opacity: 0.4; cursor: not-allowed; }
  .step-btn.running { border-color: #60a5fa; color: #60a5fa; animation: pulse 1.5s infinite; }
  @keyframes pulse { 0%,100% { opacity: 1; } 50% { opacity: 0.6; } }

  .avatar-grid { display: flex; gap: 12px; flex-wrap: wrap; margin-top: 8px; }
  .avatar-card { border: 2px solid #333; border-radius: 12px; overflow: hidden; cursor: pointer; transition: all 0.2s; position: relative; }
  .avatar-card:hover { border-color: #A78BFA; transform: scale(1.02); }
  .avatar-card.selected { border-color: #22c55e; box-shadow: 0 0 12px rgba(34,197,94,0.3); }
  .avatar-card img { width: 140px; height: 140px; object-fit: cover; display: block; }
  .avatar-card .av-label { text-align: center; padding: 4px; font-size: 11px; color: #888; background: #111; }
  .avatar-card .av-check { position: absolute; top: 6px; right: 6px; background: #22c55e; color: #fff; border-radius: 50%; width: 22px; height: 22px; font-size: 14px; display: flex; align-items: center; justify-content: center; }

  .console { background: #0a0a0f; border: 1px solid #1a1a2e; border-radius: 8px; padding: 16px; font-family: 'SF Mono', 'Fira Code', monospace; font-size: 12px; line-height: 1.6; color: #aaa; min-height: 120px; max-height: 400px; overflow-y: auto; white-space: pre-wrap; word-break: break-all; }
  .console::-webkit-scrollbar { width: 6px; }
  .console::-webkit-scrollbar-thumb { background: #333; border-radius: 3px; }
  .console .cmd { color: #60a5fa; }
  .console .err { color: #ef4444; }
  .console .ok { color: #22c55e; }

  .status-badge { font-size: 12px; padding: 2px 10px; border-radius: 10px; font-weight: 500; }
  .status-badge.idle { background: #1a1a2e; color: #666; }
  .status-badge.running { background: rgba(59,130,246,0.2); color: #60a5fa; }
  .status-badge.done { background: rgba(34,197,94,0.2); color: #22c55e; }
  .status-badge.error { background: rgba(239,68,68,0.2); color: #ef4444; }

  .modal-overlay { position: fixed; inset: 0; background: rgba(0,0,0,0.7); z-index: 200; display: none; align-items: center; justify-content: center; }
  .modal-overlay.show { display: flex; }
  .modal { background: #111118; border: 1px solid #2a2a3e; border-radius: 16px; width: 700px; max-width: 90vw; max-height: 85vh; display: flex; flex-direction: column; }
  .modal-header { padding: 16px 20px; border-bottom: 1px solid #2a2a3e; display: flex; align-items: center; justify-content: space-between; }
  .modal-header h3 { font-size: 15px; }
  .modal-close { background: none; border: none; color: #888; font-size: 20px; cursor: pointer; }
  .modal-body { padding: 20px; flex: 1; overflow-y: auto; }
  .modal-body textarea { width: 100%; min-height: 400px; padding: 12px; border-radius: 8px; border: 1px solid #333; background: #0a0a0f; color: #e0e0e0; font-family: 'SF Mono', 'Fira Code', monospace; font-size: 12px; line-height: 1.5; resize: vertical; }
  .modal-body textarea:focus { outline: none; border-color: #A78BFA; }
  .modal-footer { padding: 12px 20px; border-top: 1px solid #2a2a3e; display: flex; gap: 8px; justify-content: flex-end; }

  .toast { position: fixed; bottom: 24px; right: 24px; background: #22c55e; color: #fff; padding: 12px 20px; border-radius: 8px; font-size: 14px; opacity: 0; transition: opacity 0.3s; pointer-events: none; z-index: 300; }
  .toast.show { opacity: 1; }
  .toast.error { background: #ef4444; }

  .empty-state { text-align: center; padding: 80px 24px; color: #666; }
  .empty-state h2 { font-size: 18px; margin-bottom: 8px; color: #888; }
</style>
</head>
<body>

<div class="header">
  <h1>Character Studio</h1>
  <span class="subtitle">Create, manage, and deploy characters</span>
  <div class="nav-links">
    <a class="nav-link" href="/">Gallery</a>
    <a class="nav-link active" href="/studio">Studio</a>
    <a class="nav-link" href="/texts">Texts</a>
    <a class="nav-link" href="/deploy">Deploy</a>
  </div>
</div>

<div class="layout">
  <div class="sidebar" id="sidebar">
    <div class="create-btn" onclick="showCreateForm()">+ Create New</div>
  </div>
  <div class="main-panel" id="mainPanel">
    <div class="empty-state">
      <h2>Character Studio</h2>
      <p>Select a character or create a new one</p>
      <button class="btn btn-green" style="margin-top:20px;font-size:15px;padding:12px 32px;" onclick="showCreateForm()">+ Create New</button>
    </div>
  </div>
</div>

<div class="modal-overlay" id="editorModal">
  <div class="modal">
    <div class="modal-header">
      <h3 id="editorTitle">Edit File</h3>
      <button class="modal-close" onclick="closeEditor()">&times;</button>
    </div>
    <div class="modal-body">
      <textarea id="editorContent" spellcheck="false"></textarea>
    </div>
    <div class="modal-footer">
      <button class="btn btn-secondary" onclick="closeEditor()">Cancel</button>
      <button class="btn btn-green" onclick="saveEditor()">Save</button>
    </div>
  </div>
</div>

<div class="toast" id="toast"></div>

<script>
let characters = [];
let currentChar = null;
let currentStatus = null;
let polling = null;
let lineCursor = 0;
let editorFile = null;

async function init() {
  const resp = await fetch('/api/studio/characters');
  characters = await resp.json();
  renderSidebar();
}

function renderSidebar() {
  const sb = document.getElementById('sidebar');
  let html = '<div class="create-btn" onclick="showCreateForm()">+ Create New</div>';
  for (const c of characters) {
    const fileCount = Object.values(c.files || {}).filter(Boolean).length;
    const totalFiles = Object.keys(c.files || {}).length;
    const active = currentChar === c.id ? 'active' : '';
    html += `<div class="char-item ${active}" style="--c:${c.color}" onclick="selectChar('${c.id}')">
      <span class="dot"></span>
      ${c.name}
      <span class="status-icons">${fileCount}/${totalFiles}</span>
    </div>`;
  }
  sb.innerHTML = html;
}

let conceptsSessionId = null;
let conceptsPollTimer = null;

function showCreateForm() {
  currentChar = null;
  renderSidebar();
  const mp = document.getElementById('mainPanel');
  mp.innerHTML = `
    <div class="section">
      <h2>Explore Ideas</h2>
      <div class="desc">Generate 10 character concepts with portraits. Click one to use it.</div>
      <div class="form-row"><label>Theme</label><input id="ideaTheme" placeholder="optional: dark & mysterious, sunshine & warmth, nerdy, artsy..."></div>
      <div style="margin-top:8px;">
        <button class="btn btn-primary" id="btnIdeas" onclick="generateIdeas()">Generate 10 Variations</button>
      </div>
      <div id="conceptsGrid" style="margin-top:16px;"></div>
    </div>
    <div class="section">
      <h2>Create Character</h2>
      <div class="desc">Enter name and concept manually, or click an idea above to pre-fill.</div>
      <div class="form-row"><label>Name</label><input id="newName" placeholder="e.g. Iris"></div>
      <div class="form-row"><label>Concept</label><input id="newConcept" placeholder="e.g. forensic botanist who solves cold cases"></div>
      <div style="margin-top:16px; display:flex; gap:8px;">
        <button class="btn btn-green" id="btnCreate" onclick="createCharacter()">Create Character</button>
        <button class="btn btn-secondary" onclick="createCharacter(true)">Generate Text Only (skip avatars)</button>
      </div>
    </div>
    <div class="section" id="createConsoleSection" style="display:none">
      <h2>Progress <span class="status-badge idle" id="createBadge">idle</span></h2>
      <div class="console" id="createConsole">Ready.</div>
    </div>`;
}

async function generateIdeas() {
  const theme = document.getElementById('ideaTheme').value.trim();
  const btn = document.getElementById('btnIdeas');
  btn.disabled = true;
  btn.textContent = 'Generating concepts...';

  const grid = document.getElementById('conceptsGrid');
  grid.innerHTML = `<div style="padding:40px;text-align:center;">
    <div style="color:#A78BFA;font-size:14px;margin-bottom:8px;">Step 1/3: Generating character identities...</div>
    <div style="color:#666;font-size:12px;">2-step pipeline: identities → taste profiles → portraits</div>
    <div style="margin-top:16px;display:flex;justify-content:center;gap:6px;">
      ${[...Array(3)].map((_,i) => `<div style="width:10px;height:10px;border-radius:50%;background:#333;animation:pulse 1.5s infinite ${i*0.4}s;"></div>`).join('')}
    </div>
    <div style="color:#555;font-size:11px;margin-top:12px;">~30 seconds total</div>
  </div>`;

  try {
    const resp = await fetch('/api/studio/generate-concepts', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({theme}),
    });
    const data = await resp.json();
    if (!data.ok) {
      grid.innerHTML = `<div style="color:#ef4444;padding:20px;">Error: ${data.error}</div>`;
      btn.disabled = false;
      btn.textContent = 'Generate 10 Variations';
      return;
    }

    conceptsSessionId = data.session_id;
    toast('Pipeline started! Generating identities...');

    // Poll for progress (identities → profiles → portraits)
    if (conceptsPollTimer) clearInterval(conceptsPollTimer);
    conceptsPollTimer = setInterval(pollConceptImages, 2000);
  } catch (err) {
    grid.innerHTML = `<div style="color:#ef4444;padding:20px;">Failed: ${err.message}</div>`;
    btn.disabled = false;
    btn.textContent = 'Generate 10 Variations';
  }
}

function renderConceptCards(concepts, images) {
  const grid = document.getElementById('conceptsGrid');
  if (!grid) return;
  let html = '<div style="display:grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap:12px;">';
  concepts.forEach((c, i) => {
    const imgSrc = images[i]
      ? `/concept-image/${conceptsSessionId}_${i}.jpg?t=${Date.now()}`
      : null;
    const imgHtml = imgSrc
      ? `<img src="${imgSrc}" style="width:100%;aspect-ratio:1;object-fit:cover;border-radius:8px 8px 0 0;">`
      : `<div style="width:100%;aspect-ratio:1;background:#1a1a2e;border-radius:8px 8px 0 0;display:flex;align-items:center;justify-content:center;color:#444;font-size:12px;">Generating portrait...</div>`;
    const accentColor = c.accent_color || c.color_hex || '#A78BFA';
    const colorDot = `<span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${accentColor};margin-right:6px;vertical-align:middle;"></span>`;
    const petStr = c.pet ? `${c.pet.type} "${c.pet.name}"` : 'no pet';
    const buildStr = c.build || '';

    // Interest chips with palette colors
    const interests = c.interests || [];
    const palette = c.chip_palette || [];
    const chipsHtml = interests.slice(0, 6).map((tag, j) => {
      const chipColor = palette[j] || accentColor;
      return `<span style="display:inline-block;padding:2px 8px;margin:2px;border-radius:10px;font-size:10px;background:${chipColor}18;border:1px solid ${chipColor}30;color:${chipColor};">${tag}</span>`;
    }).join('');

    // Favorites row
    const musicStr = (c.music || []).join(', ');
    const showsStr = (c.shows || []).join(', ');
    const bookStr = c.book || '';
    const bioShort = c.bio_short || '';

    html += `
      <div style="background:#111118;border:1px solid #2a2a3e;border-radius:8px;cursor:pointer;transition:all 0.2s;overflow:hidden;" onclick="pickConcept(${i})" onmouseenter="this.style.borderColor='${accentColor}'" onmouseleave="this.style.borderColor='#2a2a3e'">
        ${imgHtml}
        <div style="padding:12px;">
          <div style="font-weight:600;font-size:14px;margin-bottom:2px;">${colorDot}${c.name}, ${c.age}</div>
          <div style="font-size:11px;color:${accentColor};margin-bottom:4px;">${c.occupation || ''} &middot; ${c.current_city || ''}</div>
          <div style="font-size:12px;color:#888;margin-bottom:6px;font-style:italic;">"${c.tagline}"</div>
          ${bioShort ? `<div style="font-size:11px;color:#999;margin-bottom:6px;line-height:1.4;">${bioShort}</div>` : ''}
          ${chipsHtml ? `<div style="margin-bottom:6px;line-height:1.8;">${chipsHtml}</div>` : ''}
          ${musicStr ? `<div style="font-size:10px;color:#777;margin-bottom:2px;">🎵 ${musicStr}</div>` : ''}
          ${showsStr ? `<div style="font-size:10px;color:#777;margin-bottom:2px;">🎬 ${showsStr}</div>` : ''}
          ${bookStr ? `<div style="font-size:10px;color:#777;margin-bottom:2px;">📚 ${bookStr}</div>` : ''}
          <div style="font-size:10px;color:#555;margin-top:4px;">${c.ethnicity || ''} &middot; ${buildStr ? buildStr + ' &middot; ' : ''}${c.defining_feature || ''} &middot; ${petStr}</div>
          ${c.comfort_food ? `<div style="font-size:10px;color:#555;">☕ ${c.comfort_drink || ''} &middot; 🍜 ${c.comfort_food || ''}</div>` : ''}
        </div>
      </div>`;
  });
  html += '</div>';
  grid.innerHTML = html;
}

async function pollConceptImages() {
  if (!conceptsSessionId) return;
  try {
    const resp = await fetch(`/api/studio/concepts/${conceptsSessionId}`);
    const data = await resp.json();
    const grid = document.getElementById('conceptsGrid');
    const btn = document.getElementById('btnIdeas');
    const status = data.status || '';

    // Show step progress
    if (status === 'generating_identities' && (!data.concepts || data.concepts.length === 0)) {
      grid.innerHTML = `<div style="padding:40px;text-align:center;">
        <div style="color:#A78BFA;font-size:14px;margin-bottom:8px;">Step 1/3: Generating character identities...</div>
        <div style="color:#666;font-size:12px;">Creating 10 unique characters via Claude</div>
        <div style="margin-top:16px;display:flex;justify-content:center;gap:6px;">
          ${[...Array(3)].map((_,i) => '<div style="width:10px;height:10px;border-radius:50%;background:#333;animation:pulse 1.5s infinite ' + (i*0.4) + 's;"></div>').join('')}
        </div>
      </div>`;
      return;
    }

    if (status === 'generating_profiles') {
      // Show identity cards without taste data yet
      if (data.concepts && data.concepts.length > 0) {
        renderConceptCards(data.concepts, data.images);
        if (grid) {
          grid.insertAdjacentHTML('beforebegin',
            '<div id="pipelineStatus" style="text-align:center;padding:8px;color:#A78BFA;font-size:13px;">Step 2/3: Generating taste profiles (music, interests, favorites)...</div>');
          const old = document.querySelectorAll('#pipelineStatus');
          if (old.length > 1) old[0].remove();
        }
      }
      return;
    }

    if (status.startsWith('error:')) {
      grid.innerHTML = `<div style="color:#ef4444;padding:20px;">Pipeline error: ${status.slice(7)}</div>`;
      clearInterval(conceptsPollTimer);
      conceptsPollTimer = null;
      if (btn) { btn.disabled = false; btn.textContent = 'Generate 10 Variations'; }
      return;
    }

    // Remove status banner if it exists
    const statusBanner = document.getElementById('pipelineStatus');
    if (statusBanner) statusBanner.remove();

    // Render cards with full data
    if (data.concepts && data.concepts.length > 0) {
      renderConceptCards(data.concepts, data.images);
    }

    // Stop polling when all images are done
    if (data.concepts && data.concepts.length > 0 &&
        Object.keys(data.images).length >= data.concepts.length) {
      clearInterval(conceptsPollTimer);
      conceptsPollTimer = null;
      if (btn) { btn.disabled = false; btn.textContent = 'Generate 10 Variations'; }
      toast(`Done! ${data.concepts.length} concepts with portraits ready.`);
    }
  } catch (err) {}
}

let selectedConceptData = null;

async function pickConcept(idx) {
  if (!conceptsSessionId) return;
  const resp = await fetch(`/api/studio/concepts/${conceptsSessionId}`);
  const data = await resp.json();
  const c = data.concepts[idx];
  if (!c) return;
  selectedConceptData = c;
  document.getElementById('newName').value = c.name;
  document.getElementById('newConcept').value = c.concept;
  document.getElementById('newName').style.borderColor = '#22c55e';
  document.getElementById('newConcept').style.borderColor = '#22c55e';
  setTimeout(() => {
    document.getElementById('newName').style.borderColor = '';
    document.getElementById('newConcept').style.borderColor = '';
  }, 1500);
  toast(`Selected: ${c.name} — ${c.occupation}`);
  document.getElementById('newName').scrollIntoView({behavior:'smooth', block:'center'});
}

async function createCharacter(skipAvatars = false) {
  const name = document.getElementById('newName').value.trim();
  const concept = document.getElementById('newConcept').value.trim();
  if (!name || !concept) { toast('Name and concept required', true); return; }

  document.getElementById('btnCreate').disabled = true;
  document.getElementById('createConsoleSection').style.display = 'block';
  document.getElementById('createConsole').textContent = '';

  const phases = skipAvatars ? 'validate,v2data,codegen' : 'all';
  const resp = await fetch('/api/studio/create', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({name, concept, phases}),
  });
  const result = await resp.json();
  if (!result.ok) { toast(result.error, true); return; }

  lineCursor = 0;
  startPolling('createBadge', 'createConsole', async () => {
    // Refresh characters list after creation
    const resp2 = await fetch('/api/studio/characters');
    characters = await resp2.json();
    renderSidebar();
    const charId = name.toLowerCase().replace(/\s+/g, '_');
    selectChar(charId);
  });
}

async function selectChar(charId) {
  currentChar = charId;
  renderSidebar();
  const resp = await fetch(`/api/studio/status/${charId}`);
  currentStatus = await resp.json();
  renderCharPanel();
}

function renderCharPanel() {
  const s = currentStatus;
  if (!s) return;
  const mp = document.getElementById('mainPanel');

  // File status
  const requiredFiles = [
    'profile.json', 'backstory.txt', 'v2_data.json', 'visual_dna.json',
    'scenarios.json', 'knowledge_facts.json', 'gallery_manifest.json',
    'milestones/flirt.json', 'milestones/friendship.json',
    'text/level_hints.json', 'text/secrets.json',
    'chat_photos_manifest.json', 'system_prompt.txt',
  ];
  const optionalFiles = ['backstory_seed.txt', 'scenarios_seed.json', '_avatar_scenes.json'];

  let filesHtml = '<div class="file-grid">';
  for (const f of requiredFiles) {
    const exists = s.files[f];
    const icon = exists ? '<span style="color:#22c55e">&#10003;</span>' : '<span style="color:#ef4444">&#10007;</span>';
    const editBtn = exists ? `<button class="action-btn" onclick="editFile('${f}')">edit</button>` : '';
    filesHtml += `<div class="file-row">${icon}<span class="fname">${f}</span>${editBtn}</div>`;
  }
  filesHtml += '</div>';

  // Pipeline steps
  const steps = [
    {id: 'generate', label: 'Generate Profile', desc: 'Claude API: profile + backstory + scenarios + visual_dna'},
    {id: 'milestones', label: 'Milestones', desc: 'Claude API: flirt + friendship milestones'},
    {id: 'level-hints', label: 'Level Hints', desc: 'Claude API: hints for levels 1-24'},
    {id: 'secrets', label: 'Secrets', desc: 'Claude API: 8 unlockable secrets'},
    {id: 'v2data', label: 'V2 Data (DNA)', desc: 'Claude API: full personality/psychology DNA'},
    {id: 'gallery-entries', label: 'Gallery Entries', desc: 'Claude API: generate image descriptions'},
    {id: 'fix-levels', label: 'Fix Levels', desc: 'Recalculate unlock levels'},
    {id: 'avatars', label: 'Gen Avatars (5)', desc: 'Gemini API: generate 5 avatar candidates'},
    {id: 'gallery-images', label: 'Gen Gallery Images', desc: 'Gemini API: generate all gallery images'},
    {id: 'codegen', label: 'Regen seed.sql', desc: 'Regenerate SQL from JSON files'},
    {id: 'deploy-data', label: 'Deploy Data', desc: 'Push seed SQL to remote Supabase'},
    {id: 'deploy-images', label: 'Deploy Images', desc: 'Upload images to Supabase Storage'},
  ];

  let stepsHtml = '<div class="step-grid">';
  for (const step of steps) {
    stepsHtml += `<button class="step-btn" onclick="runStep('${step.id}')" title="${step.desc}">${step.label}</button>`;
  }
  stepsHtml += '</div>';

  // Avatar candidates
  let avatarHtml = '';
  if (s.avatar_candidates.length > 0) {
    avatarHtml = '<h3>Avatar Candidates</h3><div class="desc">Click to set as reference image</div><div class="avatar-grid">';
    for (const v of s.avatar_candidates) {
      const isRef = s.files['images/reference.png'];
      const thumbSrc = `/avatar_default/${s.id}/v${v}_256x256.png?t=${Date.now()}`;
      avatarHtml += `<div class="avatar-card" onclick="selectReference(${v})">
        <img src="${thumbSrc}" onerror="this.src='data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22 width=%22140%22 height=%22140%22><rect fill=%22%23222%22 width=%22140%22 height=%22140%22/><text fill=%22%23666%22 x=%2270%22 y=%2270%22 text-anchor=%22middle%22 dy=%220.35em%22>?</text></svg>'">
        <div class="av-label">v${v}</div>
      </div>`;
    }
    if (s.files['images/reference.png']) {
      const refSrc = `/reference/${s.id}/reference.png?t=${Date.now()}`;
      avatarHtml += `<div class="avatar-card selected">
        <img src="${refSrc}">
        <div class="av-check">&#10003;</div>
        <div class="av-label">reference</div>
      </div>`;
    }
    avatarHtml += '</div>';
  }

  mp.innerHTML = `
    <div class="section">
      <h2 style="display:flex;align-items:center;gap:12px;">
        <span style="width:12px;height:12px;border-radius:50%;background:${s.color}"></span>
        ${s.name}
        <span style="font-size:13px;color:#888;font-weight:400">${s.id}</span>
        <span style="font-size:13px;color:#888;font-weight:400;margin-left:auto">${s.gallery_count} images / ${s.manifest_count} in manifest</span>
      </h2>
      <h3>Files</h3>
      ${filesHtml}
      ${avatarHtml}
    </div>
    <div class="section">
      <h2>Pipeline Steps</h2>
      <div class="desc">Run individual pipeline steps. Each step generates or regenerates specific files.</div>
      ${stepsHtml}
    </div>
    <div class="section">
      <h2>Output <span class="status-badge idle" id="stepBadge">idle</span></h2>
      <div class="console" id="stepConsole">Ready. Click a pipeline step to run it.</div>
    </div>
    <div class="section" style="border-top:1px solid #2a2a3e;margin-top:24px;padding-top:24px">
      <h2 style="color:#ef4444">Danger Zone</h2>
      <div class="desc">Permanently remove this character from all sources: database, both repos, and redeploy.</div>
      <button class="btn btn-danger" style="margin-top:8px" onclick="deleteCharacter('${s.id}', '${s.name}')">Delete ${s.name} Forever</button>
    </div>`;
}

async function runStep(stepId) {
  if (!currentChar) return;

  // For generate step, need name + concept
  let extra = {};
  if (stepId === 'generate') {
    const name = prompt('Character name:', currentStatus?.name || currentChar);
    if (!name) return;
    const concept = prompt('Character concept:');
    if (!concept) return;
    extra = {name, concept};
  }

  document.querySelectorAll('.step-btn').forEach(b => b.disabled = true);
  document.getElementById('stepConsole').textContent = '';

  const resp = await fetch('/api/studio/run-step', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({character: currentChar, step: stepId, ...extra}),
  });
  const result = await resp.json();
  if (!result.ok) { toast(result.error, true); document.querySelectorAll('.step-btn').forEach(b => b.disabled = false); return; }

  lineCursor = 0;
  startPolling('stepBadge', 'stepConsole', async () => {
    document.querySelectorAll('.step-btn').forEach(b => b.disabled = false);
    // Refresh status
    const resp2 = await fetch(`/api/studio/status/${currentChar}`);
    currentStatus = await resp2.json();
    // Refresh sidebar + re-fetch characters
    const resp3 = await fetch('/api/studio/characters');
    characters = await resp3.json();
    renderSidebar();
    renderCharPanel();
  });
}

async function deleteCharacter(charId, charName) {
  if (!confirm(`Are you sure you want to permanently delete ${charName} (${charId})?\n\nThis will:\n- Delete from remote database\n- Remove all local files\n- Remove from Flutter app\n- Redeploy seed data\n\nThis cannot be undone.`)) return;
  if (!confirm(`FINAL CONFIRMATION: Delete ${charName} forever?`)) return;

  const console = document.getElementById('stepConsole');
  const badge = document.getElementById('stepBadge');
  console.textContent = `Deleting ${charName}...`;
  badge.className = 'status-badge running';
  badge.textContent = 'running';

  const resp = await fetch('/api/studio/delete-character', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({character: charId}),
  });
  const result = await resp.json();

  if (result.ok) {
    lineCursor = 0;
    startPolling('stepBadge', 'stepConsole', async () => {
      // Refresh characters list
      const resp2 = await fetch('/api/studio/characters');
      characters = await resp2.json();
      currentChar = characters.length > 0 ? characters[0].id : null;
      renderSidebar();
      if (currentChar) {
        const resp3 = await fetch(`/api/studio/status/${currentChar}`);
        currentStatus = await resp3.json();
        renderCharPanel();
      }
    });
  } else {
    console.textContent = `Error: ${result.error}`;
    badge.className = 'status-badge error';
    badge.textContent = 'error';
  }
}

async function selectReference(variant) {
  if (!currentChar) return;
  const resp = await fetch('/api/studio/select-reference', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({character: currentChar, variant}),
  });
  const result = await resp.json();
  if (result.ok) {
    toast('Reference image set to v' + variant);
    await selectChar(currentChar);
  } else {
    toast(result.error || 'Failed', true);
  }
}

async function editFile(filename) {
  editorFile = filename;
  document.getElementById('editorTitle').textContent = `${currentChar}/${filename}`;
  const resp = await fetch(`/api/studio/file/${currentChar}/${encodeURIComponent(filename)}`);
  const data = await resp.json();
  document.getElementById('editorContent').value = data.content || '';
  document.getElementById('editorModal').classList.add('show');
}

function closeEditor() {
  document.getElementById('editorModal').classList.remove('show');
  editorFile = null;
}

async function saveEditor() {
  if (!editorFile || !currentChar) return;
  const content = document.getElementById('editorContent').value;

  // Validate JSON if applicable
  if (editorFile.endsWith('.json')) {
    try { JSON.parse(content); } catch (e) {
      toast('Invalid JSON: ' + e.message, true);
      return;
    }
  }

  const resp = await fetch(`/api/studio/file/${currentChar}/${encodeURIComponent(editorFile)}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({content}),
  });
  const result = await resp.json();
  if (result.ok) {
    toast('Saved ' + editorFile);
    closeEditor();
    await selectChar(currentChar);
  } else {
    toast(result.error || 'Save failed', true);
  }
}

function startPolling(badgeId, consoleId, onDone) {
  if (polling) clearInterval(polling);
  const badge = document.getElementById(badgeId);
  badge.textContent = 'running';
  badge.className = 'status-badge running';

  polling = setInterval(async () => {
    try {
      const resp = await fetch(`/api/deploy/status?since=${lineCursor}`);
      const data = await resp.json();

      badge.textContent = data.status;
      badge.className = 'status-badge ' + data.status;

      if (data.lines && data.lines.length > 0) {
        const out = document.getElementById(consoleId);
        for (const line of data.lines) {
          const span = document.createElement('span');
          if (line.startsWith('$ ')) span.className = 'cmd';
          else if (line.includes('[ERROR]') || line.includes('FAILED') || line.includes('[exit code')) span.className = 'err';
          else if (line.includes('[done]') || line.includes('[OK]')) span.className = 'ok';
          span.textContent = line;
          out.appendChild(span);
        }
        lineCursor = data.cursor;
        out.scrollTop = out.scrollHeight;
      }

      if (data.status !== 'running') {
        clearInterval(polling);
        polling = null;
        if (onDone) onDone();
      }
    } catch (err) {}
  }, 500);
}

function toast(msg, isError = false) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.className = 'toast show' + (isError ? ' error' : '');
  setTimeout(() => el.className = 'toast', 2500);
}

init();
</script>
</body>
</html>
"""


HTML_DEPLOY_PAGE = r"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Deploy — Gallery Manager</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #0a0a0f; color: #e0e0e0; }
  .header { padding: 16px 24px; background: #111118; border-bottom: 1px solid #2a2a3e; display: flex; align-items: center; gap: 16px; }
  .header h1 { font-size: 20px; font-weight: 600; }
  .header .subtitle { color: #888; font-size: 13px; }
  .nav-links { margin-left: auto; display: flex; gap: 4px; }
  .nav-link { padding: 6px 16px; border-radius: 6px; color: #888; text-decoration: none; font-size: 13px; font-weight: 500; transition: all 0.2s; }
  .nav-link:hover { color: #ccc; background: #1a1a2e; }
  .nav-link.active { color: #fff; background: #7C3AED; }

  .main { padding: 24px; max-width: 1000px; margin: 0 auto; }

  .deploy-section { background: #111118; border: 1px solid #2a2a3e; border-radius: 12px; padding: 20px; margin-bottom: 16px; }
  .deploy-section h2 { font-size: 16px; font-weight: 600; margin-bottom: 4px; }
  .deploy-section .desc { font-size: 13px; color: #888; margin-bottom: 12px; }
  .deploy-section .controls { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }

  .btn-deploy { padding: 8px 20px; border-radius: 8px; border: none; font-size: 13px; font-weight: 600; cursor: pointer; transition: all 0.2s; }
  .btn-deploy:disabled { opacity: 0.4; cursor: not-allowed; }
  .btn-deploy.primary { background: #22c55e; color: #fff; }
  .btn-deploy.primary:hover:not(:disabled) { background: #16a34a; }
  .btn-deploy.secondary { background: #1a1a2e; color: #A78BFA; border: 1px solid #A78BFA; }
  .btn-deploy.secondary:hover:not(:disabled) { background: rgba(167,139,250,0.15); }

  select.deploy-select { padding: 8px 12px; border-radius: 8px; border: 1px solid #333; background: #1a1a2e; color: #e0e0e0; font-size: 13px; cursor: pointer; }
  select.deploy-select:focus { outline: none; border-color: #A78BFA; }

  .edge-btns { display: flex; gap: 6px; flex-wrap: wrap; }

  .console-section { background: #111118; border: 1px solid #2a2a3e; border-radius: 12px; padding: 20px; }
  .console-section h2 { font-size: 16px; font-weight: 600; margin-bottom: 12px; display: flex; align-items: center; gap: 8px; }
  .console-status { font-size: 12px; padding: 2px 10px; border-radius: 10px; font-weight: 500; }
  .console-status.idle { background: #1a1a2e; color: #666; }
  .console-status.running { background: rgba(59,130,246,0.2); color: #60a5fa; }
  .console-status.done { background: rgba(34,197,94,0.2); color: #22c55e; }
  .console-status.error { background: rgba(239,68,68,0.2); color: #ef4444; }

  .console-output { background: #0a0a0f; border: 1px solid #1a1a2e; border-radius: 8px; padding: 16px; font-family: 'SF Mono', 'Fira Code', 'Cascadia Code', monospace; font-size: 12px; line-height: 1.6; color: #aaa; min-height: 200px; max-height: 500px; overflow-y: auto; white-space: pre-wrap; word-break: break-all; }
  .console-output::-webkit-scrollbar { width: 6px; }
  .console-output::-webkit-scrollbar-track { background: transparent; }
  .console-output::-webkit-scrollbar-thumb { background: #333; border-radius: 3px; }
  .console-output .cmd { color: #60a5fa; }
  .console-output .err { color: #ef4444; }
  .console-output .ok { color: #22c55e; }

  .toast { position: fixed; bottom: 24px; right: 24px; background: #22c55e; color: #fff; padding: 12px 20px; border-radius: 8px; font-size: 14px; opacity: 0; transition: opacity 0.3s; pointer-events: none; z-index: 100; }
  .toast.show { opacity: 1; }
  .toast.error { background: #ef4444; }
</style>
</head>
<body>

<div class="header">
  <h1>Deploy</h1>
  <span class="subtitle">Push character data, images, and edge functions to production</span>
  <div class="nav-links">
    <a class="nav-link" href="/">Gallery</a>
    <a class="nav-link" href="/texts">Texts</a>
    <a class="nav-link active" href="/deploy">Deploy</a>
  </div>
</div>

<div class="main">

  <div class="deploy-section">
    <h2>Character Data</h2>
    <div class="desc">Regenerates seed.sql and pushes all character data to the remote Supabase database.</div>
    <div class="controls">
      <button class="btn-deploy primary" id="btnData" onclick="deployData()">Deploy All Character Data</button>
    </div>
  </div>

  <div class="deploy-section">
    <h2>Character Images</h2>
    <div class="desc">Uploads images for a selected character to Supabase Storage.</div>
    <div class="controls">
      <select class="deploy-select" id="charSelect"></select>
      <button class="btn-deploy primary" id="btnImages" onclick="deployImages()">Deploy Images</button>
    </div>
  </div>

  <div class="deploy-section">
    <h2>Edge Functions</h2>
    <div class="desc">Deploy individual edge functions with --no-verify-jwt.</div>
    <div class="edge-btns" id="edgeBtns"></div>
  </div>

  <div class="console-section">
    <h2>Output <span class="console-status idle" id="statusBadge">idle</span></h2>
    <div class="console-output" id="consoleOutput">Ready. Click a deploy button to start.</div>
  </div>

</div>

<div class="toast" id="toast"></div>

<script>
let polling = null;
let lineCursor = 0;

async function init() {
  // Populate character dropdown
  const chars = await (await fetch('/api/text-characters')).json();
  const sel = document.getElementById('charSelect');
  sel.innerHTML = chars.map(c => `<option value="${c.id}">${c.name}</option>`).join('');

  // Populate edge function buttons
  const fns = await (await fetch('/api/edge-functions')).json();
  const container = document.getElementById('edgeBtns');
  container.innerHTML = fns.map(f =>
    `<button class="btn-deploy secondary edge-fn-btn" onclick="deployEdgeFunction('${f}')">${f}</button>`
  ).join('');

  // Check if a deploy is already running
  const st = await (await fetch('/api/deploy/status?since=0')).json();
  if (st.status === 'running') {
    setButtonsDisabled(true);
    startPolling();
  }
}

function setButtonsDisabled(disabled) {
  document.getElementById('btnData').disabled = disabled;
  document.getElementById('btnImages').disabled = disabled;
  document.querySelectorAll('.edge-fn-btn').forEach(b => b.disabled = disabled);
}

async function deployData() {
  await startDeploy('/api/deploy/data', {});
}

async function deployImages() {
  const charId = document.getElementById('charSelect').value;
  if (!charId) { toast('Select a character first', true); return; }
  await startDeploy('/api/deploy/images', { character: charId });
}

async function deployEdgeFunction(name) {
  await startDeploy('/api/deploy/edge-function', { function: name });
}

async function startDeploy(url, body) {
  try {
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const result = await resp.json();
    if (!result.ok) {
      toast(result.error || 'Deploy failed to start', true);
      return;
    }
    lineCursor = 0;
    document.getElementById('consoleOutput').textContent = '';
    setButtonsDisabled(true);
    startPolling();
  } catch (err) {
    toast('Failed: ' + err.message, true);
  }
}

function startPolling() {
  if (polling) clearInterval(polling);
  polling = setInterval(pollStatus, 500);
  pollStatus();
}

async function pollStatus() {
  try {
    const resp = await fetch(`/api/deploy/status?since=${lineCursor}`);
    const data = await resp.json();

    // Update status badge
    const badge = document.getElementById('statusBadge');
    badge.textContent = data.status;
    badge.className = 'console-status ' + data.status;

    // Append new lines
    if (data.lines && data.lines.length > 0) {
      const out = document.getElementById('consoleOutput');
      for (const line of data.lines) {
        const span = document.createElement('span');
        if (line.startsWith('$ ')) span.className = 'cmd';
        else if (line.includes('[ERROR]') || line.includes('[exit code')) span.className = 'err';
        else if (line.includes('[done]')) span.className = 'ok';
        span.textContent = line;
        out.appendChild(span);
      }
      lineCursor = data.cursor;
      out.scrollTop = out.scrollHeight;
    }

    // Stop polling when done
    if (data.status !== 'running') {
      clearInterval(polling);
      polling = null;
      setButtonsDisabled(false);
    }
  } catch (err) {
    // Network error — keep trying
  }
}

function toast(msg, isError = false) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.className = 'toast show' + (isError ? ' error' : '');
  setTimeout(() => el.className = 'toast', 2500);
}

init();
</script>
</body>
</html>
"""


class GalleryHandler(http.server.BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        """Suppress default request logging for cleaner output."""
        pass

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path

        if path == "/":
            self._serve_html()
        elif path == "/studio":
            self._serve_studio_html()
        elif path == "/texts":
            self._serve_texts_html()
        elif path == "/deploy":
            self._serve_deploy_html()
        elif path == "/api/studio/characters":
            chars = []
            for d in sorted(CHARACTERS_DIR.iterdir()):
                if not d.is_dir() or d.name.startswith("_") or d.name in ("output", "scripts"):
                    continue
                if not (d / "profile.json").exists():
                    continue
                s = character_status(d.name)
                if s:
                    chars.append(s)
            self._json_response(chars)
        elif path.startswith("/api/studio/status/"):
            char_id = path.split("/")[-1]
            s = character_status(char_id)
            if s:
                self._json_response(s)
            else:
                self._json_response({"error": "not found"}, 404)
        elif path.startswith("/api/studio/file/"):
            # GET /api/studio/file/{char_id}/{filename}
            parts = path[len("/api/studio/file/"):].split("/", 1)
            if len(parts) == 2:
                char_id, filename = parts[0], urllib.parse.unquote(parts[1])
                file_path = CHARACTERS_DIR / char_id / filename
                if file_path.exists():
                    self._json_response({"content": file_path.read_text()})
                else:
                    self._json_response({"content": "", "missing": True})
            else:
                self._json_response({"error": "bad path"}, 400)
        elif path.startswith("/api/studio/concepts/"):
            # GET /api/studio/concepts/{session_id}
            session_id = path.split("/")[-1]
            data = _concepts_store.get(session_id)
            if data:
                self._json_response({
                    "concepts": data["concepts"],
                    "images": data["images"],
                    "status": data.get("status", "done"),
                })
            else:
                self._json_response({"error": "not found"}, 404)
        elif path.startswith("/concept-image/"):
            # Serve concept portrait image
            fname = path.split("/")[-1]
            img_path = _CONCEPTS_IMG_DIR / fname
            if img_path.exists():
                self.send_response(200)
                self.send_header("Content-Type", "image/jpeg")
                self.send_header("Cache-Control", "max-age=3600")
                self.end_headers()
                self.wfile.write(img_path.read_bytes())
            else:
                self._not_found()
        elif path == "/api/deploy/status":
            self._handle_deploy_status(parsed)
        elif path == "/api/edge-functions":
            self._handle_list_edge_functions()
        elif path == "/api/characters":
            self._json_response(discover_characters())
        elif path == "/api/categories":
            self._json_response(discover_categories())
        elif path.startswith("/category-image/"):
            self._serve_category_image(path)
        elif path == "/api/text-characters":
            self._json_response(discover_all_characters())
        elif path.startswith("/api/text-data/"):
            char_id = path.split("/")[-1]
            self._json_response(load_text_data(char_id))
        elif path.startswith("/api/manifest/"):
            char_id = path.split("/")[-1]
            self._json_response(load_manifest(char_id))
        elif path.startswith("/gallery/"):
            self._serve_image(path, "gallery")
        elif path.startswith("/special/"):
            self._serve_image(path, "special")
        elif path.startswith("/avatar_default/"):
            self._serve_image(path, "avatar_default")
        elif path.startswith("/avatars/"):
            self._serve_image(path, "avatars")
        elif path.startswith("/reference/"):
            # /reference/{char_id}/reference.png
            parts = path.strip("/").split("/")
            if len(parts) >= 2:
                char_id = parts[1]
                file_path = CHARACTERS_DIR / char_id / "images" / "reference.png"
                if file_path.exists():
                    self.send_response(200)
                    self.send_header("Content-Type", "image/png")
                    self.send_header("Cache-Control", "max-age=3600")
                    self.end_headers()
                    self.wfile.write(file_path.read_bytes())
                    return
            self._not_found()
            return
        else:
            self._not_found()

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path

        if path == "/api/add-images":
            self._handle_add_images()
            return
        if path == "/api/upload-featured-image":
            self._handle_upload_featured_image()
            return

        content_length = int(self.headers.get("Content-Length", 0))
        body = json.loads(self.rfile.read(content_length)) if content_length else {}

        if path == "/api/save-manifest":
            self._handle_save_manifest(body)
        elif path == "/api/delete-image":
            self._handle_delete_image(body)
        elif path == "/api/set-avatar":
            self._handle_set_avatar(body)
        elif path == "/api/set-featured-image":
            self._handle_set_featured_image(body)
        elif path == "/api/clear-featured-image":
            self._handle_clear_featured_image(body)
        elif path == "/api/assign-special":
            self._handle_assign_special(body)
        elif path == "/api/clear-special":
            self._handle_clear_special(body)
        elif path == "/api/toggle-flirt":
            self._handle_toggle_flirt(body)
        elif path == "/api/toggle-featured":
            self._handle_toggle_featured(body)
        elif path == "/api/toggle-cotw":
            self._handle_toggle_cotw(body)
        elif path == "/api/assign-category-image":
            self._handle_assign_category_image(body)
        elif path == "/api/clear-category-image":
            self._handle_clear_category_image(body)
        elif path.startswith("/api/studio/file/"):
            # POST /api/studio/file/{char_id}/{filename} — save file
            parts = path[len("/api/studio/file/"):].split("/", 1)
            if len(parts) == 2:
                char_id, filename = parts[0], urllib.parse.unquote(parts[1])
                file_path = CHARACTERS_DIR / char_id / filename
                file_path.parent.mkdir(parents=True, exist_ok=True)
                file_path.write_text(body.get("content", ""))
                print(f"  Studio: saved {char_id}/{filename}")
                self._json_response({"ok": True})
            else:
                self._json_response({"error": "bad path"}, 400)
        elif path == "/api/studio/generate-concepts":
            self._handle_generate_concepts(body)
        elif path == "/api/studio/create":
            self._handle_studio_create(body)
        elif path == "/api/studio/run-step":
            self._handle_studio_run_step(body)
        elif path == "/api/studio/select-reference":
            self._handle_studio_select_reference(body)
        elif path == "/api/studio/delete-character":
            char_id = body.get("character", "")
            if not char_id:
                self._json_response({"ok": False, "error": "No character specified"}, 400)
            else:
                self._handle_deploy_start(
                    f"Delete {char_id}",
                    _run_delete_character,
                    (char_id,),
                )
        elif path == "/api/deploy/data":
            self._handle_deploy_start("Character Data", _run_deploy_data)
        elif path == "/api/deploy/images":
            char_id = body.get("character", "")
            if not char_id:
                self._json_response({"ok": False, "error": "No character selected"}, 400)
            else:
                self._handle_deploy_start(f"Images ({char_id})", _run_deploy_images, (char_id,))
        elif path == "/api/deploy/edge-function":
            func_name = body.get("function", "")
            if not func_name:
                self._json_response({"ok": False, "error": "No function specified"}, 400)
            else:
                self._handle_deploy_start(f"Edge Function ({func_name})", _run_deploy_edge_function, (func_name,))
        else:
            self._not_found()

    def _serve_html(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.end_headers()
        self.wfile.write(HTML_PAGE.encode())

    def _serve_texts_html(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.end_headers()
        self.wfile.write(HTML_TEXTS_PAGE.encode())

    def _serve_studio_html(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.end_headers()
        self.wfile.write(HTML_STUDIO_PAGE.encode())

    def _serve_deploy_html(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.end_headers()
        self.wfile.write(HTML_DEPLOY_PAGE.encode())

    def _handle_generate_concepts(self, body):
        theme = body.get("theme", "")
        session_id = str(_uuid.uuid4())[:8]
        _concepts_store[session_id] = {
            "concepts": [],
            "images": {},
            "status": "generating_identities",
        }

        def _run_pipeline():
            try:
                import anthropic
                client = anthropic.Anthropic()

                # Step 1: Identity seeds
                _concepts_store[session_id]["status"] = "generating_identities"
                identities = _step1_generate_identities(client, theme)
                # Show identities immediately (no taste data yet)
                _concepts_store[session_id]["concepts"] = identities

                # Step 2: Taste profiles
                _concepts_store[session_id]["status"] = "generating_profiles"
                taste_profiles = _step2_generate_taste_profiles(client, identities)

                # Merge
                taste_by_name = {t["name"]: t for t in taste_profiles if "name" in t}
                merged = []
                for identity in identities:
                    name = identity.get("name", "")
                    taste = taste_by_name.get(name, {})
                    concept = {**identity}
                    concept["bio_short"] = taste.get("bio_short", "")
                    concept["interests"] = taste.get("interests", [])
                    concept["favorites"] = taste.get("favorites", {})
                    concept["personality_traits"] = taste.get("personality_traits", [])
                    concept["accent_color"] = taste.get("accent_color", concept.get("color_hex", "#A78BFA"))
                    concept["chip_palette"] = taste.get("chip_palette", [])
                    favs = concept["favorites"]
                    concept["music"] = favs.get("music", [])
                    concept["shows"] = favs.get("film_or_show", [])
                    book_val = favs.get("book")
                    concept["book"] = (book_val[0] if isinstance(book_val, list) and book_val else book_val) or ""
                    concept["comfort_food"] = favs.get("comfort_food", "")
                    concept["comfort_drink"] = favs.get("comfort_drink", "")
                    concept["visual"] = _step3_build_portrait_prompt(identity, taste)
                    merged.append(concept)

                _concepts_store[session_id]["concepts"] = merged
                _concepts_store[session_id]["status"] = "generating_images"

                # Save concepts for name dedup
                _CONCEPTS_DIR.mkdir(parents=True, exist_ok=True)
                concepts_file = _CONCEPTS_DIR / f"{session_id}.json"
                concepts_file.write_text(json.dumps(merged, indent=2, ensure_ascii=False))

                # Step 3: Generate portraits in parallel
                for i, c in enumerate(merged):
                    t = threading.Thread(
                        target=_generate_concept_portrait,
                        args=(session_id, i, c.get("visual", ""), c.get("name", "")),
                        daemon=True,
                    )
                    t.start()

            except Exception as e:
                _concepts_store[session_id]["status"] = f"error: {e}"
                print(f"  Concept pipeline error: {e}")

        t = threading.Thread(target=_run_pipeline, daemon=True)
        t.start()
        self._json_response({"ok": True, "session_id": session_id})

    def _handle_studio_create(self, body):
        name = body.get("name", "").strip()
        concept = body.get("concept", "").strip()
        phases = body.get("phases", "all")
        if not name or not concept:
            self._json_response({"ok": False, "error": "Name and concept required"}, 400)
            return
        cmd = [
            sys.executable, str(CHARACTERS_DIR / "scripts" / "pipeline.py"),
            "create", "--name", name, "--concept", concept,
            "--phases"] + phases.split(",") + ["--force"]
        ok, msg = _start_deploy(f"Create: {name}", lambda: _run_subprocess(cmd))
        self._json_response({"ok": ok, "error": msg if not ok else None})

    def _handle_studio_run_step(self, body):
        char_id = body.get("character", "").strip()
        step = body.get("step", "").strip()
        if not char_id or not step:
            self._json_response({"ok": False, "error": "Missing character or step"}, 400)
            return

        py = sys.executable
        scripts = str(CHARACTERS_DIR / "scripts")

        step_cmds = {
            "generate": lambda: [py, f"{scripts}/generate_text.py", "generate",
                                  "--name", body.get("name", char_id),
                                  "--concept", body.get("concept", ""), "--force"],
            "milestones": lambda: [py, f"{scripts}/generate_text.py",
                                    "generate-milestones", "--character", char_id],
            "level-hints": lambda: [py, f"{scripts}/generate_text.py",
                                     "generate-level-hints", "--character", char_id],
            "secrets": lambda: [py, f"{scripts}/generate_text.py",
                                 "generate-secrets", "--character", char_id],
            "v2data": lambda: [py, f"{scripts}/generate_text.py",
                                "generate-v2", "--character", char_id, "--force"],
            "gallery-entries": lambda: [py, f"{scripts}/add_gallery_images.py",
                                         "--count", "5", "--characters", char_id],
            "fix-levels": lambda: [py, f"{scripts}/fix_gallery_levels.py"],
            "avatars": lambda: [py, f"{scripts}/generate_images.py",
                                 "--characters", char_id, "--types", "avatar_default",
                                 "--variations", "5", "--provider", "gemini"],
            "gallery-images": lambda: [py, f"{scripts}/generate_gallery.py",
                                        "--characters", char_id],
            "codegen": lambda: [py, f"{scripts}/generate_seed_sql.py"],
            "deploy-data": lambda: ["bash", str(PROJECT_ROOT / "scripts" / "deploy_remote.sh"),
                                     "--seed-only"],
            "deploy-images": lambda: [py, "-c",
                f"import sys; sys.path.insert(0, 'characters/scripts'); "
                f"from pipeline import _upload_images; _upload_images('{char_id}')"],
        }

        if step not in step_cmds:
            self._json_response({"ok": False, "error": f"Unknown step: {step}"}, 400)
            return

        cmd = step_cmds[step]()
        ok, msg = _start_deploy(f"{step} ({char_id})", lambda: _run_subprocess(cmd))
        self._json_response({"ok": ok, "error": msg if not ok else None})

    def _handle_studio_select_reference(self, body):
        import shutil as _shutil
        from PIL import Image as _Image
        char_id = body.get("character", "")
        variant = body.get("variant", 0)
        if not char_id or not variant:
            self._json_response({"ok": False, "error": "Missing character or variant"}, 400)
            return
        candidates_dir = CHARACTERS_DIR / char_id / "images" / "avatar_default"
        ref_path = CHARACTERS_DIR / char_id / "images" / "reference.png"
        src = candidates_dir / f"v{variant}_original_1024x1024.png"
        if not src.exists():
            # Try any original size
            for p in candidates_dir.glob(f"v{variant}_original_*"):
                src = p
                break
        if not src.exists():
            self._json_response({"ok": False, "error": f"Candidate v{variant} not found"}, 400)
            return
        ref_path.parent.mkdir(parents=True, exist_ok=True)
        _shutil.copy2(src, ref_path)
        # Create avatar.jpg from reference (default avatar = reference)
        special_dir = CHARACTERS_DIR / char_id / "images" / "special"
        special_dir.mkdir(parents=True, exist_ok=True)
        avatar_path = special_dir / "avatar.jpg"
        img = _Image.open(ref_path)
        img.save(avatar_path, "JPEG", quality=90)
        # Add reference as first gallery image
        gallery_dir = CHARACTERS_DIR / char_id / "images" / "gallery"
        gallery_dir.mkdir(parents=True, exist_ok=True)
        ref_id = f"{char_id}_reference"
        gallery_jpg = gallery_dir / f"{ref_id}.jpg"
        img.save(gallery_jpg, "JPEG", quality=90)
        manifest_path = CHARACTERS_DIR / char_id / "gallery_manifest.json"
        manifest = {}
        if manifest_path.exists():
            manifest = json.loads(manifest_path.read_text())
        images = manifest.get("images", [])
        images = [i for i in images if i.get("id") != ref_id]
        images.insert(0, {"id": ref_id, "alt": "Character reference portrait", "unlock_level": 1})
        manifest["images"] = images
        manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n")
        print(f"  Studio: set reference for {char_id} = v{variant} (avatar.jpg + gallery updated)")
        self._json_response({"ok": True})

    def _handle_deploy_status(self, parsed):
        qs = urllib.parse.parse_qs(parsed.query)
        since = int(qs.get("since", [0])[0])
        new_lines = _deploy_state["lines"][since:]
        self._json_response({
            "status": _deploy_state["status"],
            "action": _deploy_state["action"],
            "lines": new_lines,
            "cursor": since + len(new_lines),
        })

    def _handle_list_edge_functions(self):
        funcs_dir = PROJECT_ROOT / "supabase" / "functions"
        funcs = sorted(
            d.name for d in funcs_dir.iterdir()
            if d.is_dir() and not d.name.startswith("_")
        ) if funcs_dir.exists() else []
        self._json_response(funcs)

    def _handle_deploy_start(self, action, target_fn, args=()):
        ok, msg = _start_deploy(action, target_fn, args)
        if ok:
            print(f"  Deploy started: {action}")
            self._json_response({"ok": True})
        else:
            self._json_response({"ok": False, "error": msg}, 409)

    def _json_response(self, data, status=200):
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(json.dumps(data).encode())

    def _serve_image(self, url_path, img_type):
        """Serve image from characters/{id}/images/{type}/{filename}."""
        parts = url_path.strip("/").split("/")
        if len(parts) < 3:
            self._not_found()
            return
        # /gallery/{char_id}/{filename} or /special/{char_id}/{filename}
        char_id = parts[1]
        filename = parts[2].split("?")[0]  # strip query params
        type_dirs = {
            "gallery": "gallery",
            "special": "special",
            "avatar_default": "avatar_default",
            "avatars": "avatars",
        }
        subdir = type_dirs.get(img_type, img_type)
        file_path = CHARACTERS_DIR / char_id / "images" / subdir / filename
        if not file_path.exists():
            self._not_found()
            return
        self.send_response(200)
        ctype = "image/png" if filename.endswith(".png") else "image/jpeg"
        self.send_header("Content-Type", ctype)
        self.send_header("Cache-Control", "max-age=3600")
        self.end_headers()
        self.wfile.write(file_path.read_bytes())

    def _handle_save_manifest(self, body):
        char_id = body.get("character")
        manifest = body.get("manifest")
        if not char_id or manifest is None:
            self._json_response({"error": "missing character or manifest"}, 400)
            return
        save_manifest(char_id, manifest)
        print(f"  Saved manifest for {char_id}")
        self._json_response({"ok": True})

    def _handle_toggle_flirt(self, body):
        char_id = body.get("character")
        path = body.get("path")
        tier = body.get("tier")
        idx = body.get("idx")
        if not all([char_id, path, tier]) or idx is None:
            self._json_response({"error": "missing params"}, 400)
            return
        manifest = load_manifest(char_id)
        try:
            if tier == "flat" and "images" in manifest:
                img = manifest["images"][idx]
            else:
                img = manifest[path][tier]["images"][idx]
            img["flirt_only"] = not img.get("flirt_only", False)
            save_manifest(char_id, manifest)
            print(f"  Toggled flirt_only={img['flirt_only']} for {img['id']}")
            self._json_response({"ok": True, "flirt_only": img["flirt_only"], "image_id": img["id"]})
        except (KeyError, IndexError) as e:
            self._json_response({"error": str(e)}, 400)

    def _handle_delete_image(self, body):
        char_id = body.get("character")
        image_id = body.get("image_id")
        if not char_id or not image_id:
            self._json_response({"error": "missing params"}, 400)
            return
        # Delete file from disk
        img_path = CHARACTERS_DIR / char_id / "images" / "gallery" / f"{image_id}.jpg"
        txt_path = CHARACTERS_DIR / char_id / "images" / "gallery" / f"{image_id}.txt"
        deleted = False
        if img_path.exists():
            img_path.unlink()
            deleted = True
        if txt_path.exists():
            txt_path.unlink()
        print(f"  Deleted {image_id} from {char_id} (file: {deleted})")
        self._json_response({"ok": True, "deleted": deleted})

    def _handle_set_avatar(self, body):
        """Set a gallery image as the character's avatar.jpg."""
        char_id = body.get("character")
        image_id = body.get("image_id")
        if not char_id or not image_id:
            self._json_response({"error": "missing params"}, 400)
            return
        src = CHARACTERS_DIR / char_id / "images" / "gallery" / f"{image_id}.jpg"
        if not src.exists():
            self._json_response({"error": f"source image not found: {image_id}"}, 404)
            return
        dest_dir = CHARACTERS_DIR / char_id / "images" / "special"
        dest_dir.mkdir(parents=True, exist_ok=True)
        dest = dest_dir / "avatar.jpg"
        shutil.copy2(src, dest)
        print(f"  Set avatar for {char_id} from {image_id}")
        self._json_response({"ok": True})

    def _handle_set_featured_image(self, body):
        """Set a gallery image as the character's featured card image."""
        char_id = body.get("character")
        image_id = body.get("image_id")
        if not char_id or not image_id:
            self._json_response({"error": "missing params"}, 400)
            return
        src = CHARACTERS_DIR / char_id / "images" / "gallery" / f"{image_id}.jpg"
        if not src.exists():
            self._json_response({"error": f"source image not found: {image_id}"}, 404)
            return
        dest_dir = CHARACTERS_DIR / char_id / "images" / "special"
        dest_dir.mkdir(parents=True, exist_ok=True)
        dest = dest_dir / "featured.jpg"
        shutil.copy2(src, dest)
        print(f"  Set featured image for {char_id} from {image_id}")
        self._json_response({"ok": True})

    def _handle_upload_featured_image(self):
        """Handle multipart upload of a custom featured image."""
        content_type = self.headers.get("Content-Type", "")
        if "multipart/form-data" not in content_type:
            self._json_response({"error": "expected multipart/form-data"}, 400)
            return
        boundary = None
        for part in content_type.split(";"):
            part = part.strip()
            if part.startswith("boundary="):
                boundary = part[9:].strip('"')
        if not boundary:
            self._json_response({"error": "no boundary"}, 400)
            return
        content_length = int(self.headers.get("Content-Length", 0))
        raw = self.rfile.read(content_length)
        boundary_bytes = boundary.encode()
        parts = raw.split(b"--" + boundary_bytes)
        fields = {}
        file_data = None
        for p in parts:
            if p in (b"", b"--\r\n", b"--"):
                continue
            p = p.strip(b"\r\n")
            if p == b"--":
                continue
            if b"\r\n\r\n" not in p:
                continue
            header_block, body = p.split(b"\r\n\r\n", 1)
            if body.endswith(b"\r\n"):
                body = body[:-2]
            headers_str = header_block.decode("utf-8", errors="replace")
            name = None
            filename = None
            for line in headers_str.split("\r\n"):
                if "Content-Disposition" in line:
                    for token in line.split(";"):
                        token = token.strip()
                        if token.startswith("name="):
                            name = token[5:].strip('"')
                        elif token.startswith("filename="):
                            filename = token[9:].strip('"')
            if name == "file" and filename:
                file_data = body
            elif name:
                fields[name] = body.decode("utf-8", errors="replace")
        char_id = fields.get("character")
        if not char_id or file_data is None:
            self._json_response({"error": "missing character or file"}, 400)
            return
        dest_dir = CHARACTERS_DIR / char_id / "images" / "special"
        dest_dir.mkdir(parents=True, exist_ok=True)
        dest = dest_dir / "featured.jpg"
        # Convert to JPG if needed
        try:
            from PIL import Image as PILImage
            img = PILImage.open(BytesIO(file_data))
            if img.mode in ("RGBA", "P"):
                img = img.convert("RGB")
            img.save(str(dest), "JPEG", quality=92)
        except ImportError:
            dest.write_bytes(file_data)
        print(f"  Uploaded featured image for {char_id}")
        self._json_response({"ok": True})

    def _handle_clear_featured_image(self, body):
        """Remove the featured image for a character."""
        char_id = body.get("character")
        if not char_id:
            self._json_response({"error": "missing character"}, 400)
            return
        dest = CHARACTERS_DIR / char_id / "images" / "special" / "featured.jpg"
        if dest.exists():
            dest.unlink()
        print(f"  Cleared featured image for {char_id}")
        self._json_response({"ok": True})

    def _handle_toggle_featured(self, body):
        """Toggle is_featured in profile.json and regenerate seed.sql."""
        char_id = body.get("character")
        if not char_id:
            self._json_response({"error": "missing character"}, 400)
            return
        profile_path = CHARACTERS_DIR / char_id / "profile.json"
        if not profile_path.exists():
            self._json_response({"error": f"profile.json not found for {char_id}"}, 404)
            return
        profile = json.loads(profile_path.read_text())
        new_val = not profile.get("is_featured", False)
        profile["is_featured"] = new_val
        profile_path.write_text(json.dumps(profile, indent=2, ensure_ascii=False) + "\n")
        # Regenerate seed.sql
        try:
            subprocess.run(
                [sys.executable, "-c",
                 "from pipeline import phase_codegen; phase_codegen([])"],
                cwd=str(CHARACTERS_DIR / "scripts"),
                capture_output=True, timeout=30,
            )
            print(f"  Toggled featured={new_val} for {char_id}, seed.sql regenerated")
        except Exception as e:
            print(f"  Warning: seed.sql regen failed: {e}")
        self._json_response({"ok": True, "is_featured": new_val})

    def _handle_toggle_cotw(self, body):
        """Toggle is_character_of_week — exclusive, only one at a time."""
        char_id = body.get("character")
        if not char_id:
            self._json_response({"error": "missing character"}, 400)
            return
        profile_path = CHARACTERS_DIR / char_id / "profile.json"
        if not profile_path.exists():
            self._json_response({"error": f"profile.json not found for {char_id}"}, 404)
            return
        profile = json.loads(profile_path.read_text())
        new_val = not profile.get("is_character_of_week", False)
        # Clear all others first
        for d in sorted(CHARACTERS_DIR.iterdir()):
            if not d.is_dir() or d.name.startswith("_") or d.name in ("output", "scripts"):
                continue
            p = d / "profile.json"
            if not p.exists():
                continue
            other = json.loads(p.read_text())
            if other.get("is_character_of_week", False):
                other["is_character_of_week"] = False
                p.write_text(json.dumps(other, indent=2, ensure_ascii=False) + "\n")
        # Set the target
        profile["is_character_of_week"] = new_val
        profile_path.write_text(json.dumps(profile, indent=2, ensure_ascii=False) + "\n")
        # Regenerate seed.sql
        try:
            subprocess.run(
                [sys.executable, "-c",
                 "from pipeline import phase_codegen; phase_codegen([])"],
                cwd=str(CHARACTERS_DIR / "scripts"),
                capture_output=True, timeout=30,
            )
            print(f"  Toggled character_of_week={new_val} for {char_id}, seed.sql regenerated")
        except Exception as e:
            print(f"  Warning: seed.sql regen failed: {e}")
        self._json_response({"ok": True, "is_character_of_week": new_val})

    def _handle_assign_special(self, body):
        char_id = body.get("character")
        image_id = body.get("image_id")
        role = body.get("role")
        if not all([char_id, image_id, role]):
            self._json_response({"error": "missing params"}, 400)
            return
        if role not in SPECIAL_ROLES:
            self._json_response({"error": f"invalid role: {role}"}, 400)
            return
        src = CHARACTERS_DIR / char_id / "images" / "gallery" / f"{image_id}.jpg"
        if not src.exists():
            self._json_response({"error": f"source image not found: {image_id}"}, 404)
            return
        dest_dir = CHARACTERS_DIR / char_id / "images" / "special"
        dest_dir.mkdir(parents=True, exist_ok=True)
        dest = dest_dir / f"{role}.jpg"
        shutil.copy2(src, dest)
        print(f"  Assigned {image_id} as {role} for {char_id}")
        self._json_response({"ok": True})

    def _handle_clear_special(self, body):
        char_id = body.get("character")
        role = body.get("role")
        if not char_id or not role:
            self._json_response({"error": "missing params"}, 400)
            return
        path = CHARACTERS_DIR / char_id / "images" / "special" / f"{role}.jpg"
        if path.exists():
            path.unlink()
        print(f"  Cleared {role} for {char_id}")
        self._json_response({"ok": True})

    def _serve_category_image(self, url_path):
        """Serve category image from _shared/images/categories/{id}.jpg."""
        parts = url_path.strip("/").split("/")
        if len(parts) < 2:
            self._not_found()
            return
        filename = parts[1].split("?")[0]  # strip query params
        file_path = CATEGORY_IMAGES_DIR / filename
        if not file_path.exists():
            self._not_found()
            return
        self.send_response(200)
        self.send_header("Content-Type", "image/jpeg")
        self.send_header("Cache-Control", "max-age=3600")
        self.end_headers()
        self.wfile.write(file_path.read_bytes())

    def _handle_assign_category_image(self, body):
        category_id = body.get("category_id")
        source = body.get("source")
        if not category_id or not source:
            self._json_response({"error": "missing category_id or source"}, 400)
            return
        # Validate category_id exists
        cats = discover_categories()
        valid_ids = [c["id"] for c in cats]
        if category_id not in valid_ids:
            self._json_response({"error": f"invalid category: {category_id}"}, 400)
            return
        src_path = CHARACTERS_DIR / source
        if not src_path.exists():
            self._json_response({"error": f"source image not found: {source}"}, 404)
            return
        CATEGORY_IMAGES_DIR.mkdir(parents=True, exist_ok=True)
        dest = CATEGORY_IMAGES_DIR / f"{category_id}.jpg"
        shutil.copy2(src_path, dest)
        print(f"  Assigned category image for {category_id} from {source}")
        self._json_response({"ok": True})

    def _handle_clear_category_image(self, body):
        category_id = body.get("category_id")
        if not category_id:
            self._json_response({"error": "missing category_id"}, 400)
            return
        path = CATEGORY_IMAGES_DIR / f"{category_id}.jpg"
        if path.exists():
            path.unlink()
        print(f"  Cleared category image for {category_id}")
        self._json_response({"ok": True})

    def _handle_add_images(self):
        """Handle multipart upload of new gallery images."""
        content_type = self.headers.get("Content-Type", "")
        if "multipart/form-data" not in content_type:
            self._json_response({"error": "expected multipart/form-data"}, 400)
            return

        # Parse boundary from Content-Type header
        boundary = None
        for part in content_type.split(";"):
            part = part.strip()
            if part.startswith("boundary="):
                boundary = part[9:].strip('"')
        if not boundary:
            self._json_response({"error": "no boundary in content-type"}, 400)
            return

        content_length = int(self.headers.get("Content-Length", 0))
        raw = self.rfile.read(content_length)

        # Parse multipart form data
        boundary_bytes = boundary.encode()
        parts = raw.split(b"--" + boundary_bytes)
        fields = {}
        files = []

        for part in parts:
            if part in (b"", b"--\r\n", b"--"):
                continue
            part = part.strip(b"\r\n")
            if part == b"--":
                continue
            if b"\r\n\r\n" not in part:
                continue
            header_block, body = part.split(b"\r\n\r\n", 1)
            # Strip trailing boundary marker
            if body.endswith(b"\r\n"):
                body = body[:-2]
            headers_str = header_block.decode("utf-8", errors="replace")
            # Parse Content-Disposition
            name = None
            filename = None
            for line in headers_str.split("\r\n"):
                if "Content-Disposition" in line:
                    for token in line.split(";"):
                        token = token.strip()
                        if token.startswith("name="):
                            name = token[5:].strip('"')
                        elif token.startswith("filename="):
                            filename = token[9:].strip('"')
            if name == "files" and filename:
                files.append({"filename": filename, "data": body})
            elif name:
                fields[name] = body.decode("utf-8", errors="replace")

        char_id = fields.get("character")
        img_path = fields.get("path")
        img_tier = fields.get("tier")

        if not all([char_id, img_path, img_tier]):
            self._json_response({"error": "missing character, path, or tier"}, 400)
            return
        if not files:
            self._json_response({"error": "no files uploaded"}, 400)
            return

        gallery_dir = CHARACTERS_DIR / char_id / "images" / "gallery"
        gallery_dir.mkdir(parents=True, exist_ok=True)

        # Find next sequence number for this path/tier
        prefix = f"{char_id}_{img_path}_{img_tier}_"
        existing = list(gallery_dir.glob(f"{prefix}*.jpg"))
        max_seq = 0
        for f in existing:
            try:
                seq = int(f.stem.split("_")[-1])
                max_seq = max(max_seq, seq)
            except ValueError:
                pass

        added = []
        for file_info in files:
            max_seq += 1
            image_id = f"{prefix}{max_seq:02d}"
            dest = gallery_dir / f"{image_id}.jpg"

            # Convert to JPG if needed
            raw_data = file_info["data"]
            fname_lower = file_info["filename"].lower()
            if fname_lower.endswith((".png", ".webp")):
                try:
                    from PIL import Image
                    img = Image.open(BytesIO(raw_data)).convert("RGB")
                    buf = BytesIO()
                    img.save(buf, format="JPEG", quality=92)
                    raw_data = buf.getvalue()
                except ImportError:
                    # No PIL — save raw and hope it's JPEG-compatible
                    pass

            dest.write_bytes(raw_data)
            added.append({
                "id": image_id,
                "description": f"Added manually",
            })
            print(f"  Added {image_id} to {char_id}")

        self._json_response({"ok": True, "images": added})

    def _not_found(self):
        self.send_response(404)
        self.end_headers()
        self.wfile.write(b"Not found")


class ReusableTCPServer(socketserver.TCPServer):
    allow_reuse_address = True


def main():
    os.chdir(CHARACTERS_DIR.parent)
    server = ReusableTCPServer(("", PORT), GalleryHandler)
    url = f"http://localhost:{PORT}"
    print(f"\nGallery Manager running at {url}")
    print(f"  Characters dir: {CHARACTERS_DIR}")
    print(f"  Press Ctrl+C to stop\n")

    # Open browser after a short delay
    threading.Timer(0.5, lambda: webbrowser.open(url)).start()

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down.")
        server.shutdown()


if __name__ == "__main__":
    main()
