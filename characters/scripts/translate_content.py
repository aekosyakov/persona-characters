#!/usr/bin/env python3
"""Translate character content to target languages using Claude API.

Reads character JSON files, sends translatable fields to Claude for translation,
and saves results as characters/{id}/translations/{lang}.json.

The translation file mirrors the source structure but only includes translatable
text fields (no IDs, numbers, colors, etc.).

Usage:
  python scripts/translate_content.py --lang ru                    # all characters
  python scripts/translate_content.py --lang ru --characters aria   # specific
  python scripts/translate_content.py --lang ru --force             # overwrite existing
  python scripts/translate_content.py --lang ru --dry-run           # preview without API calls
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
    print("Error: anthropic package required. Install with: pip install anthropic", file=sys.stderr)
    sys.exit(1)

# Project root
PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent
CHARACTERS_DIR = PROJECT_ROOT / "characters"

# Load .env
try:
    from dotenv import load_dotenv
    for _d in [PROJECT_ROOT, Path.cwd()]:
        _env = _d / ".env"
        if _env.exists():
            load_dotenv(_env)
except ImportError:
    pass

# Language display names for prompts
LANG_NAMES = {
    "ru": "Russian",
    "es": "Spanish",
    "de": "German",
    "fr": "French",
    "pt": "Portuguese",
    "ja": "Japanese",
    "ko": "Korean",
    "zh": "Chinese (Simplified)",
}

# ---------------------------------------------------------------------------
# Extract translatable fields
# ---------------------------------------------------------------------------

def extract_profile_fields(profile: dict) -> dict:
    """Extract translatable fields from profile.json."""
    fields = {}
    for key in ["occupation", "tagline", "compatibility_hint", "voice_style"]:
        if key in profile and profile[key]:
            fields[key] = profile[key]
    if profile.get("pet", {}).get("personality"):
        fields["pet_personality"] = profile["pet"]["personality"]
    return fields


def extract_scenario_fields(scenarios: list) -> list:
    """Extract translatable fields from scenarios.json."""
    result = []
    for s in scenarios:
        item = {"id": s["id"]}  # keep id for matching
        for key in ["title", "description", "opening_message"]:
            if key in s and s[key]:
                item[key] = s[key]
        result.append(item)
    return result


def extract_milestone_fields(milestones: list) -> list:
    """Extract translatable fields from a milestones array."""
    result = []
    for m in milestones:
        item = {"level": m["level"]}  # keep level for matching
        for key in ["name", "hint", "behavior"]:
            if key in m and m[key]:
                item[key] = m[key]
        result.append(item)
    return result


def extract_secret_fields(secrets: list) -> list:
    """Extract translatable fields from secrets.json."""
    result = []
    for s in secrets:
        item = {"secret_number": s["secret_number"]}
        for key in ["depth_label", "content"]:
            if key in s and s[key]:
                item[key] = s[key]
        result.append(item)
    return result


def extract_level_hint_fields(level_hints: dict) -> dict:
    """Extract translatable fields from level_hints.json."""
    # Structure: {"romance": {"1": "hint text", ...}, "friendship": {...}, ...}
    # All values are translatable
    return level_hints  # entire structure is text


def extract_taste_profile_fields(tp: dict) -> dict:
    """Extract translatable fields from taste_profile.json.

    Music, film, book, podcast, game are proper names — keep untranslated.
    Translate: bio_short, interests, personality trait names, comfort_drink, comfort_food, place.
    """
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


def extract_v2_translatable(v2: dict) -> dict:
    """Extract translatable fields from v2_data.json.

    Only includes user-facing and behavior-defining text, not structural/numeric data.
    """
    result = {}

    # Personality
    p = v2.get("personality", {})
    if p:
        pers = {}
        for key in ["core_traits", "communication_style", "contradictions",
                     "pet_peeves", "guilty_pleasures", "verbal_tics"]:
            if key in p and p[key]:
                pers[key] = p[key]
        if pers:
            result["personality"] = pers

    # DNA - text fields only
    dna = v2.get("dna", {})
    if dna:
        dna_t = {}
        if "attachment_description" in dna:
            dna_t["attachment_description"] = dna["attachment_description"]
        # cognitive_labels
        if "cognitive_labels" in dna:
            dna_t["cognitive_labels"] = dna["cognitive_labels"]
        # psyche
        if "psyche" in dna:
            dna_t["psyche"] = dna["psyche"]
        if dna_t:
            result["dna"] = dna_t

    # Backstory data
    bs = v2.get("backstory_data", {})
    if bs:
        bs_t = {}
        for key in ["origin", "wound", "response", "present", "tension",
                     "backstory_text", "secret_dream"]:
            if key in bs and bs[key]:
                bs_t[key] = bs[key]
        if "key_relationships" in bs:
            bs_t["key_relationships"] = [
                {k: v for k, v in rel.items() if k in ["name", "role", "description"]}
                for rel in bs["key_relationships"]
            ]
        if bs_t:
            result["backstory_data"] = bs_t

    # Life details - text fields
    life = v2.get("life_details", {})
    if life:
        life_t = {}
        for key in ["favorite_sport", "comfort_food", "morning_or_night", "music_taste",
                     "random_hobby", "random_fear", "daily_routine_quirk"]:
            if key in life and life[key]:
                life_t[key] = life[key]
        pet = life.get("pet")
        if pet and pet.get("personality"):
            life_t["pet_personality"] = pet["personality"]
        if life_t:
            result["life_details"] = life_t

    # Emotional profile
    ep = v2.get("emotional_profile", {})
    if ep:
        ep_t = {}
        for key in ["default_mood", "comfort_behavior", "bad_day_behavior"]:
            if key in ep and ep[key]:
                ep_t[key] = ep[key]
        triggers = ep.get("emotional_triggers", {})
        if triggers:
            ep_t["emotional_triggers"] = {
                k: v for k, v in triggers.items()
                if k in ["lights_up", "shuts_down", "gets_intense"] and v
            }
        if ep_t:
            result["emotional_profile"] = ep_t

    # System prompt fragments - these define character voice in the target language
    spf = v2.get("system_prompt_fragments", {})
    if spf:
        spf_t = {}
        for key in ["identity_block", "communication_block", "emotional_block"]:
            if key in spf and spf[key]:
                spf_t[key] = spf[key]
        rb = spf.get("relationship_blocks", {})
        if rb:
            spf_t["relationship_blocks"] = rb
        if spf_t:
            result["system_prompt_fragments"] = spf_t

    # Domains of comfort
    doc = v2.get("domains_of_comfort", [])
    if doc:
        result["domains_of_comfort"] = [
            {"title": d.get("title", ""), "keywords": d.get("keywords", [])}
            for d in doc if d.get("title")
        ]

    return result


def extract_all_translatable(char_id: str) -> dict:
    """Extract all translatable content for a character."""
    char_dir = CHARACTERS_DIR / char_id
    content = {}

    # Profile
    profile_path = char_dir / "profile.json"
    if profile_path.exists():
        profile = json.loads(profile_path.read_text(encoding="utf-8"))
        fields = extract_profile_fields(profile)
        if fields:
            content["profile"] = fields

    # Scenarios
    scenarios_path = char_dir / "scenarios.json"
    if scenarios_path.exists():
        scenarios = json.loads(scenarios_path.read_text(encoding="utf-8"))
        fields = extract_scenario_fields(scenarios)
        if fields:
            content["scenarios"] = fields

    # Milestones
    milestones_dir = char_dir / "milestones"
    if milestones_dir.exists():
        milestones = {}
        for path_name in ("friendship", "flirt"):
            mf = milestones_dir / f"{path_name}.json"
            if mf.exists():
                data = json.loads(mf.read_text(encoding="utf-8"))
                ms = data.get("milestones", data) if isinstance(data, dict) else data
                milestones[path_name] = extract_milestone_fields(ms)
        if milestones:
            content["milestones"] = milestones

    # Secrets
    secrets_path = char_dir / "text" / "secrets.json"
    if secrets_path.exists():
        secrets = json.loads(secrets_path.read_text(encoding="utf-8"))
        fields = extract_secret_fields(secrets)
        if fields:
            content["secrets"] = fields

    # Level hints
    hints_path = char_dir / "text" / "level_hints.json"
    if hints_path.exists():
        hints = json.loads(hints_path.read_text(encoding="utf-8"))
        if hints:
            content["level_hints"] = extract_level_hint_fields(hints)

    # V2 data
    v2_path = char_dir / "v2_data.json"
    if v2_path.exists():
        v2 = json.loads(v2_path.read_text(encoding="utf-8"))
        fields = extract_v2_translatable(v2)
        if fields:
            content["v2_data"] = fields

    # Taste profile
    tp_path = char_dir / "taste_profile.json"
    if tp_path.exists():
        tp = json.loads(tp_path.read_text(encoding="utf-8"))
        fields = extract_taste_profile_fields(tp)
        if fields:
            content["taste_profile"] = fields

    return content


# ---------------------------------------------------------------------------
# Translation via Claude API
# ---------------------------------------------------------------------------

TRANSLATION_SYSTEM_PROMPT = """You are a professional translator for a character-based AI companion app.

You translate character content (personality descriptions, dialogue, milestones, secrets) from English to {lang_name}.

Rules:
1. Preserve the EXACT JSON structure — same keys, same nesting, same array lengths.
2. Only translate string VALUES. Never translate keys, IDs, numbers, or level numbers.
3. Keep character names untranslated (Aria stays Aria, not Ария).
4. Keep pet names untranslated (Chief stays Chief).
5. Preserve markdown formatting (*italics*, line breaks).
6. Preserve the character's unique voice and personality in translation.
7. For "opening_message" fields: preserve *action text* formatting (e.g., *sets down her bow*).
8. For system_prompt_fragments: these are instructions TO an AI model. Translate the content but keep the instructional tone. The AI should understand these instructions in {lang_name}.
9. For verbal_tics: adapt idioms naturally rather than translating literally.
10. Translate naturally and idiomatically — not word-for-word.
11. For taste_profile: translate bio_short, interests, personality trait names, comfort_drink, comfort_food, place. Keep the tone casual and fun.
12. Return ONLY the translated JSON. No explanations, no markdown code fences."""


def translate_character(char_id: str, content: dict, lang: str, client: anthropic.Anthropic) -> dict:
    """Send character content to Claude for translation."""
    lang_name = LANG_NAMES.get(lang, lang)

    # Split into chunks if content is very large (v2_data can be big)
    # For now, send as one request — most characters fit within limits
    content_json = json.dumps(content, indent=2, ensure_ascii=False)

    print(f"  Translating {char_id} ({len(content_json)} chars)...")

    response = client.messages.create(
        model="claude-sonnet-4-6",
        max_tokens=16000,
        system=TRANSLATION_SYSTEM_PROMPT.format(lang_name=lang_name),
        messages=[
            {
                "role": "user",
                "content": f"Translate the following character content for '{char_id}' to {lang_name}. Return the translated JSON with the exact same structure:\n\n{content_json}"
            }
        ],
    )

    # Extract text content
    text = response.content[0].text.strip()

    # Strip markdown code fences if present
    if text.startswith("```"):
        lines = text.split("\n")
        # Remove first line (```json) and last line (```)
        text = "\n".join(lines[1:-1] if lines[-1].strip() == "```" else lines[1:])

    try:
        translated = json.loads(text)
    except json.JSONDecodeError as e:
        print(f"  WARNING: Failed to parse translation for {char_id}: {e}", file=sys.stderr)
        print(f"  Raw response (first 500 chars): {text[:500]}", file=sys.stderr)
        return {}

    return translated


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

def discover_characters() -> list[str]:
    """Discover all valid character IDs."""
    chars = []
    for entry in sorted(CHARACTERS_DIR.iterdir()):
        if entry.is_dir() and not entry.name.startswith("_") and entry.name not in ("scripts", "output"):
            if (entry / "profile.json").exists():
                chars.append(entry.name)
    return chars


def main():
    parser = argparse.ArgumentParser(description="Translate character content using Claude API")
    parser.add_argument("--lang", "-l", required=True, help="Target language code (ru, es, etc.)")
    parser.add_argument("--characters", "-c", nargs="+", metavar="CHAR", help="Specific characters to translate")
    parser.add_argument("--force", "-f", action="store_true", help="Overwrite existing translations")
    parser.add_argument("--dry-run", action="store_true", help="Extract content without calling API")
    args = parser.parse_args()

    lang = args.lang
    lang_name = LANG_NAMES.get(lang, lang)

    if args.characters:
        characters = args.characters
    else:
        characters = discover_characters()

    print(f"Translating {len(characters)} characters to {lang_name} ({lang})")

    if not args.dry_run:
        api_key = os.environ.get("ANTHROPIC_API_KEY")
        if not api_key:
            print("Error: ANTHROPIC_API_KEY not set", file=sys.stderr)
            sys.exit(1)
        client = anthropic.Anthropic(api_key=api_key)

    total_chars = 0
    translated_count = 0
    skipped_count = 0

    for char_id in characters:
        out_dir = CHARACTERS_DIR / char_id / "translations"
        out_file = out_dir / f"{lang}.json"

        # Skip if exists and not forced
        if out_file.exists() and not args.force:
            print(f"  {char_id}: already translated, skipping (use --force to overwrite)")
            skipped_count += 1
            continue

        # Extract translatable content
        content = extract_all_translatable(char_id)
        if not content:
            print(f"  {char_id}: no translatable content found, skipping")
            skipped_count += 1
            continue

        content_json = json.dumps(content, indent=2, ensure_ascii=False)
        total_chars += len(content_json)

        if args.dry_run:
            print(f"  {char_id}: {len(content_json)} chars to translate")
            # Save extracted content for review
            out_dir.mkdir(parents=True, exist_ok=True)
            dry_file = out_dir / f"{lang}_source.json"
            dry_file.write_text(content_json, encoding="utf-8")
            print(f"    Saved source to {dry_file.relative_to(PROJECT_ROOT)}")
            continue

        # Translate via Claude
        translated = translate_character(char_id, content, lang, client)
        if not translated:
            print(f"  {char_id}: translation failed, skipping")
            continue

        # Save translation
        out_dir.mkdir(parents=True, exist_ok=True)
        translated_json = json.dumps(translated, indent=2, ensure_ascii=False)
        out_file.write_text(translated_json, encoding="utf-8")
        print(f"  {char_id}: saved to {out_file.relative_to(PROJECT_ROOT)} ({len(translated_json)} chars)")
        translated_count += 1

        # Brief pause to avoid rate limiting
        time.sleep(0.5)

    print(f"\nDone: {translated_count} translated, {skipped_count} skipped, {total_chars} total chars processed")


if __name__ == "__main__":
    main()
