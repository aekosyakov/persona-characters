#!/usr/bin/env python3
"""Translate taste_profile fields for all characters and merge into existing translation files.

Usage:
  python characters/scripts/translate_taste_profiles.py --lang ru
  python characters/scripts/translate_taste_profiles.py --lang ru --characters nadia aria
"""

import argparse
import json
import os
import sys
import time
from pathlib import Path

try:
    import anthropic
except ImportError:
    print("Error: anthropic package required.", file=sys.stderr)
    sys.exit(1)

PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent
CHARACTERS_DIR = PROJECT_ROOT / "characters"

try:
    from dotenv import load_dotenv
    for _d in [PROJECT_ROOT, Path.cwd()]:
        _env = _d / ".env"
        if _env.exists():
            load_dotenv(_env)
except ImportError:
    pass

LANG_NAMES = {"ru": "Russian", "es": "Spanish", "de": "German", "fr": "French"}


def extract_taste_profile_fields(tp: dict) -> dict:
    result = {}
    if tp.get("bio_short"):
        result["bio_short"] = tp["bio_short"]
    if tp.get("interests"):
        result["interests"] = tp["interests"]
    if tp.get("personality_traits"):
        result["personality_traits"] = [
            {"trait": t["trait"]} for t in tp["personality_traits"] if t.get("trait")
        ]
    favs = tp.get("favorites", {})
    if favs:
        fav_t = {}
        for key in ["comfort_drink", "comfort_food", "place"]:
            if favs.get(key):
                fav_t[key] = favs[key]
        if fav_t:
            result["favorites"] = fav_t
    return result


def translate_batch(batch: dict, lang: str, client: anthropic.Anthropic) -> dict:
    """Translate a batch of taste_profile content for multiple characters at once."""
    lang_name = LANG_NAMES.get(lang, lang)
    system = f"""You are a professional translator. Translate the taste_profile data from English to {lang_name}.

Rules:
1. Preserve EXACT JSON structure — same keys, same nesting, same array lengths.
2. Only translate string VALUES. Never translate keys.
3. Translate naturally and idiomatically, keep it casual and fun.
4. bio_short should sound natural in {lang_name}, capturing the playful tone.
5. interests should be short chip labels (1-3 words each).
6. personality trait names should be single words or short phrases.
7. comfort_drink, comfort_food, place — translate descriptively but keep brand/place names.
8. Return ONLY the translated JSON. No explanations, no code fences."""

    msg = client.messages.create(
        model="claude-sonnet-4-20250514",
        max_tokens=8000,
        system=system,
        messages=[{"role": "user", "content": json.dumps(batch, ensure_ascii=False, indent=2)}],
    )
    text = msg.content[0].text.strip()
    if text.startswith("```"):
        text = text.split("\n", 1)[1].rsplit("```", 1)[0].strip()
    return json.loads(text)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--lang", required=True)
    parser.add_argument("--characters", nargs="*")
    args = parser.parse_args()

    # Discover characters
    if args.characters:
        char_ids = args.characters
    else:
        char_ids = sorted(
            d.name for d in CHARACTERS_DIR.iterdir()
            if d.is_dir() and d.name not in ("_shared", "scripts") and (d / "taste_profile.json").exists()
        )

    # Filter: skip if already has taste_profile translation
    to_translate = []
    for cid in char_ids:
        tp_path = CHARACTERS_DIR / cid / "taste_profile.json"
        if not tp_path.exists():
            continue
        tr_path = CHARACTERS_DIR / cid / "translations" / f"{args.lang}.json"
        if tr_path.exists():
            existing = json.loads(tr_path.read_text())
            if "taste_profile" in existing:
                print(f"  {cid}: already has taste_profile translation, skipping")
                continue
        to_translate.append(cid)

    if not to_translate:
        print("All characters already have taste_profile translations.")
        return

    print(f"Translating taste_profile for {len(to_translate)} characters: {', '.join(to_translate)}")

    client = anthropic.Anthropic()

    # Process in batches of 6 to keep API calls reasonable
    batch_size = 6
    for i in range(0, len(to_translate), batch_size):
        batch_ids = to_translate[i:i + batch_size]
        batch = {}
        for cid in batch_ids:
            tp = json.loads((CHARACTERS_DIR / cid / "taste_profile.json").read_text())
            fields = extract_taste_profile_fields(tp)
            if fields:
                batch[cid] = fields

        if not batch:
            continue

        print(f"\nBatch {i // batch_size + 1}: {', '.join(batch.keys())}...")
        try:
            translated = translate_batch(batch, args.lang, client)
        except Exception as e:
            print(f"  ERROR: {e}")
            time.sleep(2)
            continue

        # Merge into existing translation files
        for cid, tp_trans in translated.items():
            tr_dir = CHARACTERS_DIR / cid / "translations"
            tr_dir.mkdir(exist_ok=True)
            tr_path = tr_dir / f"{args.lang}.json"

            if tr_path.exists():
                existing = json.loads(tr_path.read_text())
            else:
                existing = {}

            existing["taste_profile"] = tp_trans
            tr_path.write_text(json.dumps(existing, ensure_ascii=False, indent=2) + "\n")
            print(f"  {cid}: ✓ merged taste_profile into {args.lang}.json")

        time.sleep(1)  # Rate limit courtesy

    print(f"\nDone! Translated taste_profile for {len(to_translate)} characters.")


if __name__ == "__main__":
    main()
