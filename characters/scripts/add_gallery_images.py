#!/usr/bin/env python3
"""
Add new gallery image entries to characters' gallery_manifest.json.

Reads v2_data.json and profile.json to generate contextually appropriate
alt texts, then appends them to the manifest.

Usage:
    python characters/scripts/add_gallery_images.py --count 5              # 5 per character
    python characters/scripts/add_gallery_images.py --count 5 --characters nadia kai
    python characters/scripts/add_gallery_images.py --count 3 --dry-run
"""

import argparse
import json
import os
import sys
from pathlib import Path

CHARACTERS_DIR = Path(__file__).resolve().parent.parent

# Load .env
try:
    from dotenv import load_dotenv
    for d in [CHARACTERS_DIR.parent, Path.cwd()]:
        env = d / ".env"
        if env.is_file():
            load_dotenv(env)
            break
except ImportError:
    pass


def load_json(path):
    with open(path) as f:
        return json.load(f)


def generate_alt_texts(char_id, v2_data, profile, count):
    """Use Claude to generate contextually appropriate alt texts."""
    import anthropic

    client = anthropic.Anthropic()

    canon = v2_data.get("canon", {})
    backstory = v2_data.get("backstory_data", {})
    life = v2_data.get("life_details", {})
    visual = v2_data.get("visual_identity", {})
    pet_info = profile.get("pet", {})
    pet_str = ""
    if pet_info and pet_info.get("has_pet"):
        pet_str = f"Pet: {pet_info.get('type', '')} named {pet_info.get('name', '')} — {pet_info.get('personality', '')}."

    prompt = f"""Generate {count} gallery photo descriptions for a character named {profile['name']}.

Character info:
- Age: {profile.get('age')}
- Gender: {profile.get('gender')}
- Occupation: {canon.get('profession', profile.get('occupation', ''))}
- Current city: {canon.get('current_city', '')}
- Origin: {canon.get('origin_city', '')}
- Languages: {', '.join(canon.get('languages', []))}
- Appearance: {visual.get('physical_description', '')}
- Signature look: {visual.get('signature_look', '')}
- {pet_str}
- Comfort food: {life.get('comfort_food', '')}
- Hobby: {life.get('random_hobby', '')}
- Sport: {life.get('favorite_sport', '')}
- Music: {life.get('music_taste', '')}
- Daily quirk: {life.get('daily_routine_quirk', '')}
- Backstory summary: {backstory.get('present', '')}

Rules:
1. Each description is 1-2 sentences, vivid and specific
2. Include clothing details, lighting, setting, expression, body language
3. Set scenes in their current city or on trips (they travel for work/fun)
4. Mix casual friend vibes and intimate romantic vibes
5. Include their pet in 1-2 scenes if they have one
6. Reference their hobbies, job, or personality naturally
7. NO generic descriptions — each should feel like a unique moment captured

Return ONLY a JSON array of strings, no explanation. Example:
["Leaning against a bookshelf in a cozy cafe, oversized sweater, laughing at something on her phone while rain streaks the window behind her", "Teaching her cat to high-five in the kitchen, flour on her cheek from baking, genuine delighted grin"]"""

    response = client.messages.create(
        model="claude-sonnet-4-6",
        max_tokens=1024,
        messages=[{"role": "user", "content": prompt}],
    )

    text = response.content[0].text.strip()
    # Parse JSON array from response
    if text.startswith("```"):
        text = text.split("```")[1]
        if text.startswith("json"):
            text = text[4:]
    return json.loads(text)


def add_images(char_id, count, dry_run=False):
    """Add new images to a character's gallery manifest."""
    char_dir = CHARACTERS_DIR / char_id
    manifest_path = char_dir / "gallery_manifest.json"
    v2_path = char_dir / "v2_data.json"
    profile_path = char_dir / "profile.json"

    if not manifest_path.exists() or not v2_path.exists():
        print(f"  {char_id}: SKIP (missing files)")
        return 0

    manifest = load_json(manifest_path)
    v2_data = load_json(v2_path)
    profile = load_json(profile_path) if profile_path.exists() else {}

    # Get current max sequence number for new IDs
    images = manifest.get("images", [])
    existing_new = [img["id"] for img in images if "_new_" in img["id"]]
    if existing_new:
        max_seq = max(int(eid.split("_")[-1]) for eid in existing_new)
    else:
        max_seq = 0

    print(f"  {char_id}: generating {count} alt texts...", end="", flush=True)

    if dry_run:
        print(" (dry run, skipping API call)")
        return 0

    alt_texts = generate_alt_texts(char_id, v2_data, profile, count)
    print(f" got {len(alt_texts)}")

    new_images = []
    for i, alt in enumerate(alt_texts[:count], start=max_seq + 1):
        new_images.append({
            "id": f"{char_id}_new_{i:02d}",
            "alt": alt,
            "unlock_level": 1,  # will be recalculated by fix_gallery_levels
        })

    manifest["images"].extend(new_images)
    manifest_path.write_text(
        json.dumps(manifest, indent=2, ensure_ascii=False) + "\n"
    )
    return len(new_images)


def main():
    parser = argparse.ArgumentParser(description="Add new gallery images")
    parser.add_argument("--count", type=int, default=5, help="Images per character")
    parser.add_argument("--characters", nargs="+", default=None)
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    if not os.environ.get("ANTHROPIC_API_KEY"):
        print("ERROR: ANTHROPIC_API_KEY not set")
        sys.exit(1)

    # Discover characters
    if args.characters:
        char_ids = args.characters
    else:
        char_ids = sorted([
            d.name for d in CHARACTERS_DIR.iterdir()
            if d.is_dir() and not d.name.startswith(("_", "."))
            and d.name not in ("scripts", "output")
            and (d / "gallery_manifest.json").exists()
        ])

    print(f"\nAdding {args.count} images per character ({len(char_ids)} characters)\n")

    total = 0
    for cid in char_ids:
        added = add_images(cid, args.count, dry_run=args.dry_run)
        total += added

    print(f"\nTotal added: {total}")
    print("Next: python characters/scripts/fix_gallery_levels.py")


if __name__ == "__main__":
    main()
