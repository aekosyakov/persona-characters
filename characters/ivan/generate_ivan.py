#!/usr/bin/env python3
"""
Generate Pixar-style character portraits of Ivan from reference photos.

Uses Gemini image-to-image: real photo as reference → Pixar-style output.
Tries each reference photo separately + all combined, with multiple scene variations.
"""

import os
import sys
import time
from io import BytesIO
from pathlib import Path

# Load .env
try:
    from dotenv import load_dotenv
    for d in [Path(__file__).resolve().parent.parent.parent, Path.cwd()]:
        env = d / ".env"
        if env.is_file():
            load_dotenv(env)
            break
except ImportError:
    pass

from google import genai
from google.genai import types as genai_types
from PIL import Image

IVAN_DIR = Path(__file__).resolve().parent
OUTPUT_DIR = IVAN_DIR / "images" / "generated"
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

# Style directive (from _shared/style_directive.json)
STYLE = (
    "Disney Pixar-style 3D render, smooth stylized skin with NO pores NO wrinkles, "
    "dramatic cinematic lighting like a Disney movie scene, warm tones, large expressive cartoon eyes, "
    "rich atmospheric environment, polished animated film quality like a movie still, "
    "NOT photorealistic, single character only, NOT a grid, NOT multiple panels"
)

# Ivan's identity description (from his photos)
IVAN_IDENTITY = (
    "A tall 38-year-old Russian man (6'2\"), broad shoulders, lean athletic build. "
    "Medium-length wavy BROWN hair (NOT red, NOT ginger, NOT auburn — true medium BROWN with subtle sun-lightened tips), "
    "a neatly trimmed BROWN beard (NOT red). Bright blue eyes with kind laugh lines. "
    "Fair light skin with a slight warm Sicilian tan. "
    "Mature confident look — a stylish man in his late thirties, not boyish. "
    "Effortlessly cool and approachable, radiates genuine kindness."
)

# Batch 3 — 20 fresh scenes, all different from previous batches
SCENES = [
    # 1. Aperitivo hour — no cap, relaxed elegant
    (f"{IVAN_IDENTITY} At a marble-topped bar during aperitivo hour in Palermo, "
     "wavy brown hair styled back loosely, fitted dark navy polo shirt, "
     "holding an Aperol Spritz, warm amber late afternoon light flooding through tall windows, "
     "leaning one elbow on the bar with an easy confident smile at the viewer. "
     f"Sophisticated, relaxed, inviting. {STYLE}, upper body focus, soft bokeh background, warm amber light."),
    # 2. Pasta making close-up — cap backwards, hands focus
    (f"{IVAN_IDENTITY} Extreme close-up in the kitchen, trucker cap turned backwards, "
     "black fitted tee under a dark apron, flour on his strong hands, "
     "carefully crimping the edges of fresh ravioli with intense tender focus, "
     "warm golden overhead light, steam and flour dust floating in the air. "
     f"Intimate, skilled, passionate. {STYLE}, close-up portrait, warm cinematic kitchen light."),
    # 3. Phone call on balcony — no cap, morning
    (f"{IVAN_IDENTITY} Leaning on a wrought-iron balcony railing in morning light, "
     "wavy brown hair messy from sleep, oversized soft grey sweatshirt, "
     "phone held to his ear, laughing at something said, Palermo rooftops stretching behind him, "
     "warm golden morning sun on his face, kind crinkled eyes. "
     f"Candid, warm, natural. {STYLE}, upper body focus, soft morning golden light, natural candid feel."),
    # 4. Late night coding — cap, moody
    (f"{IVAN_IDENTITY} Alone at a table in his closed restaurant at 2 AM, "
     "olive trucker cap, worn black hoodie, "
     "face lit by the blue-white glow of a laptop screen, a half-drunk espresso nearby, "
     "focused thoughtful expression with a slight smile, the rest of the room dark and quiet. "
     f"Focused, moody, compelling. {STYLE}, upper body focus, laptop screen glow mixed with warm ambient."),
    # 5. Seaside cliffs — no cap, wind
    (f"{IVAN_IDENTITY} Standing on dramatic Sicilian seaside cliffs at golden hour, "
     "wavy brown hair whipped by wind, open white linen shirt billowing, fitted dark tee underneath, "
     "Mediterranean sea crashing below, warm sunset light painting everything gold, "
     "peaceful confident expression gazing out at the horizon. "
     f"Free, cinematic, serene. {STYLE}, upper body focus, dramatic golden hour coastal light."),
    # 6. Record shopping — cap, fun
    (f"{IVAN_IDENTITY} Browsing vinyl records at a small vintage shop in Palermo, "
     "forest green trucker cap, vintage washed denim jacket over a black tee, "
     "holding up an album cover with a delighted surprised grin, "
     "warm yellow bulb light, colorful record spines filling shelves behind him. "
     f"Playful, nostalgic, fun. {STYLE}, upper body focus, warm vintage shop lighting, colorful atmosphere."),
    # 7. Espresso bar — no cap, morning ritual
    (f"{IVAN_IDENTITY} Standing at a traditional Italian espresso bar counter, "
     "wavy brown hair neatly brushed, crisp white oxford shirt with top button undone, "
     "drinking espresso in one quick shot Italian-style, eyes closed savoring it, "
     "warm morning light through the cafe window, marble counter and brass espresso machine. "
     f"Refined, authentic, grounded. {STYLE}, upper body focus, warm soft morning cafe light."),
    # 8. Dog walking neighbor — cap, community
    (f"{IVAN_IDENTITY} Crouching down on a sunny Palermo sidewalk, "
     "sage trucker cap, fitted olive green tee and dark jeans, "
     "gently petting a neighbor's small fluffy dog with both hands, "
     "warm genuine laugh, the dog's tail blurred with wagging, warm midday Sicilian light. "
     f"Kind, gentle, lovable. {STYLE}, upper body focus, bright warm natural sunlight."),
    # 9. Tasting wine — no cap, sophisticated
    (f"{IVAN_IDENTITY} In a sun-lit Sicilian vineyard, holding a glass of red wine up to the light, "
     "wavy brown hair catching the sun, light sage linen blazer over a white crew tee, "
     "examining the wine's color with a thoughtful appreciative expression, "
     "rows of grapevines stretching behind him under blue sky. "
     f"Elegant, curious, worldly. {STYLE}, upper body focus, warm natural vineyard sunlight."),
    # 10. Scooter ride — cap, motion
    (f"{IVAN_IDENTITY} On a classic Vespa scooter zipping through a narrow Palermo alley, "
     "dark trucker cap, fitted black leather jacket over a white tee, "
     "one hand on the handlebar, warm confident smile, "
     "blurred warm terracotta walls and hanging laundry streaking past, golden light. "
     f"Dynamic, cool, free. {STYLE}, upper body focus, motion blur background, warm golden light."),
    # 11. Video call — no cap, tech past
    (f"{IVAN_IDENTITY} At his apartment desk on a video call, "
     "wavy brown hair natural, clean fitted dark green henley, "
     "gesturing expressively with one hand while talking to the camera, "
     "warm desk lamp light, a sleek monitor and some tech books visible, cozy minimal apartment. "
     f"Engaging, smart, natural. {STYLE}, upper body focus, warm desk lamp and screen glow."),
    # 12. Rain window — no cap, contemplative
    (f"{IVAN_IDENTITY} Sitting at a rain-streaked window in his apartment, "
     "wavy brown hair loose, cozy oversized cream wool sweater, "
     "holding a warm cup of tea, watching the rain fall on Palermo rooftops, "
     "soft grey natural light with warm interior lamp glow, calm reflective expression. "
     f"Contemplative, cozy, gentle. {STYLE}, upper body focus, soft grey-warm mixed lighting, rainy mood."),
    # 13. Garden herbs — cap, green thumb
    (f"{IVAN_IDENTITY} In a small rooftop herb garden above his restaurant, "
     "olive trucker cap, simple white tee with dirt smudges, "
     "carefully picking fresh basil with gentle hands, warm afternoon sun, "
     "terracotta pots of rosemary and mint surrounding him, Palermo skyline in soft focus behind. "
     f"Nurturing, peaceful, authentic. {STYLE}, upper body focus, warm natural afternoon light."),
    # 14. Street food — no cap, eating
    (f"{IVAN_IDENTITY} At a Palermo street food stall, "
     "wavy brown hair tousled, fitted moss green bomber jacket over a grey tee, "
     "biting into an arancini with eyes wide in delight, one hand catching crumbs, "
     "colorful street market atmosphere, warm evening light, locals bustling around. "
     f"Joyful, real, delightful. {STYLE}, upper body focus, warm evening street light, vibrant atmosphere."),
    # 15. Piano bar — no cap, evening out
    (f"{IVAN_IDENTITY} At an intimate piano bar in Palermo at night, "
     "wavy brown hair neatly styled, dark fitted shirt with top buttons undone, "
     "leaning back in a velvet chair with a glass of whiskey, warm low lighting, "
     "looking at the viewer with a calm knowing half-smile, jazz club atmosphere. "
     f"Smooth, confident, magnetic. {STYLE}, upper body focus, moody warm bar lighting, intimate."),
    # 16. Morning jog — cap, athletic
    (f"{IVAN_IDENTITY} Pausing during a morning jog on Palermo's waterfront promenade, "
     "dark trucker cap, fitted performance tee slightly damp, "
     "hands on hips catching his breath with a satisfied grin, "
     "Mediterranean morning light, palm trees and sea visible behind him. "
     f"Energetic, fit, fresh. {STYLE}, upper body focus, bright crisp morning light, coastal atmosphere."),
    # 17. Teaching kid — cap, heartwarming
    (f"{IVAN_IDENTITY} In his restaurant kitchen showing a young local kid how to roll pasta, "
     "trucker cap on, dark apron over a grey tee, "
     "both of them covered in flour, Ivan laughing with pure genuine joy, "
     "warm golden kitchen light, the scene full of warmth and kindness. "
     f"Heartwarming, kind, fatherly. {STYLE}, upper body focus, warm golden kitchen light."),
    # 18. Sunset sailboat — no cap, freedom
    (f"{IVAN_IDENTITY} On a small sailboat off the Sicilian coast at sunset, "
     "wavy brown hair wild from sea wind, open light blue chambray shirt over bare chest, "
     "one hand on the mast rope, the other holding the tiller, "
     "warm orange sunset and deep blue sea behind him, free happy expression. "
     f"Adventurous, free, breathtaking. {STYLE}, upper body focus, dramatic sunset over sea."),
    # 19. Market with flowers — cap, romantic
    (f"{IVAN_IDENTITY} At a Palermo flower market, "
     "sage trucker cap, fitted dark green field jacket over a white tee, "
     "holding a bunch of bright sunflowers, looking at them with a soft kind smile, "
     "colorful flower stalls all around, warm morning golden light. "
     f"Romantic, gentle, sweet. {STYLE}, upper body focus, bright warm flower market light."),
    # 20. Closing time — no cap, end of night
    (f"{IVAN_IDENTITY} Leaning in the open doorway of his restaurant at closing time, "
     "wavy brown hair slightly messy from a long shift, sleeves of his dark shirt rolled up, "
     "tired but deeply content smile, looking out at the quiet empty Palermo street, "
     "warm golden light spilling from the restaurant behind him into the cool blue night. "
     f"Satisfied, warm, peaceful. {STYLE}, upper body focus, warm interior vs cool night contrast."),
]

# Reference instructions for Gemini
REFERENCE_INSTRUCTIONS = (
    "These are reference photos of a REAL PERSON. Create a Pixar/Disney-style "
    "3D animated character that LOOKS LIKE THIS PERSON — match the face shape, facial structure, "
    "jawline, nose, brow shape, eye color, skin tone as closely as possible. "
    "The result must be clearly recognizable as this specific person in Pixar style. "
    "\n\n"
    "CRITICAL HAIR COLOR RULES — READ CAREFULLY:\n"
    "- His hair is MEDIUM BROWN. Not red, not ginger, not auburn, not copper, not strawberry blonde.\n"
    "- His beard is BROWN. Not red, not ginger.\n"
    "- Look at the reference photos — the hair and beard are clearly BROWN colored.\n"
    "- If you make the hair or beard ANY shade of red or ginger, the image is WRONG.\n"
    "\n"
    "BODY: He is TALL (6'2\"/188cm) with broad shoulders and a lean athletic build. "
    "Show his height — he should look noticeably tall in the scene.\n"
    "\n"
    "Do NOT copy the outfit, accessories, or background from the reference photos — "
    "those come from the scene description.\n"
    "QUALITY: exactly two arms, two hands with five fingers each. "
    "No scars, wounds, or blemishes — clean smooth stylized skin. "
    "No extra limbs, no deformed hands. Kind, attractive, stylish character.\n\n"
    "Generate this character in the following new scene:\n\n"
)


def load_reference_photos():
    """Load all reference photos as PIL Images."""
    photos = []
    for i in range(1, 4):
        path = IVAN_DIR / "images" / f"ref_photo_{i}.jpg"
        if path.exists():
            img = Image.open(path)
            # Resize to reasonable size for API
            img.thumbnail((1024, 1024), Image.LANCZOS)
            photos.append((path.name, img))
            print(f"  Loaded {path.name} ({img.size[0]}x{img.size[1]})")
    return photos


def get_gemini_clients():
    """Create Gemini clients from available API keys."""
    keys = []
    for var in ["GEMINI_API_KEY", "GEMINI_API_KEY_2", "GEMINI_API_KEY_3"]:
        k = os.environ.get(var, "")
        if k:
            keys.append(k)
    if not keys:
        print("ERROR: No GEMINI_API_KEY found in environment")
        sys.exit(1)
    print(f"  Found {len(keys)} Gemini API key(s)")
    clients = [genai.Client(api_key=k) for k in keys]
    return clients


def generate_portrait(client, scene_prompt, ref_photos, aspect="3:4"):
    """Generate a single portrait using Gemini with reference photos."""
    # Build contents: reference photos + instructions + scene prompt
    contents = []

    # Add reference instruction
    full_prompt = REFERENCE_INSTRUCTIONS + scene_prompt

    # Add all reference photos first, then the prompt
    if len(ref_photos) == 1:
        contents = [
            full_prompt,
            ref_photos[0],
        ]
    else:
        # Multiple reference photos — add them all
        contents.append("Here are multiple reference photos of the same person from different angles:")
        for photo in ref_photos:
            contents.append(photo)
        contents.append(full_prompt)

    max_retries = 4
    for attempt in range(max_retries + 1):
        try:
            response = client.models.generate_content(
                model="gemini-3-pro-image-preview",
                contents=contents,
                config=genai_types.GenerateContentConfig(
                    response_modalities=["IMAGE"],
                    image_config=genai_types.ImageConfig(aspect_ratio=aspect),
                ),
            )
            for part in response.candidates[0].content.parts:
                if part.inline_data is not None:
                    img = Image.open(BytesIO(part.inline_data.data))
                    return img
            raise RuntimeError("No image in Gemini response")
        except Exception as e:
            err = str(e)
            if ("429" in err or "RESOURCE_EXHAUSTED" in err) and attempt < max_retries:
                wait = 15 * (attempt + 1)
                print(f"    Rate limited, waiting {wait}s...", flush=True)
                time.sleep(wait)
                continue
            raise


def main():
    print("=" * 60)
    print("  Ivan — Pixar Character Generator")
    print("=" * 60)

    # Load photos
    print("\nLoading reference photos...")
    photos = load_reference_photos()
    if not photos:
        print("ERROR: No reference photos found!")
        sys.exit(1)

    # Get API clients
    print("\nSetting up Gemini...")
    clients = get_gemini_clients()
    client_idx = 0

    def next_client():
        nonlocal client_idx
        client_idx = (client_idx + 1) % len(clients)
        return clients[client_idx]

    generated = []
    scene_names = [
        "b3_aperitivo", "b3_pasta_closeup_cap", "b3_balcony_phone",
        "b3_late_coding_cap", "b3_seaside_cliffs", "b3_records_cap",
        "b3_espresso_bar", "b3_dog_walk_cap", "b3_vineyard_wine",
        "b3_vespa_motion_cap", "b3_video_call", "b3_rain_window",
        "b3_herb_garden_cap", "b3_street_food", "b3_piano_bar",
        "b3_morning_jog_cap", "b3_teaching_kid_cap", "b3_sailboat_sunset",
        "b3_flower_market_cap", "b3_closing_time",
    ]

    # Generate ALL scenes
    scenes_to_gen = list(enumerate(SCENES))
    print(f"\n  Generating {len(scenes_to_gen)} scenes (all 3 ref photos combined)...\n")

    all_imgs = [img for _, img in photos]
    for scene_idx, scene in scenes_to_gen:
        name = scene_names[scene_idx]
        out_path = OUTPUT_DIR / f"ivan_{name}.jpg"

        print(f"  [{scene_idx+1}/{len(SCENES)}] {name}...", end="  ", flush=True)

        try:
            client = clients[client_idx]
            img = generate_portrait(client, scene, all_imgs, aspect="3:4")
            img.convert("RGB").save(out_path, "JPEG", quality=95)
            print(f"OK → {out_path.name}")
            generated.append(out_path)
        except Exception as e:
            print(f"FAILED: {e}")

        next_client()
        time.sleep(3)

    # Summary
    print(f"\n{'='*60}")
    print(f"  DONE! Generated {len(generated)} images")
    print(f"  Output: {OUTPUT_DIR}")
    print(f"{'='*60}")
    for p in generated:
        print(f"    {p.name}")


if __name__ == "__main__":
    main()
