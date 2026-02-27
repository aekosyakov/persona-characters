#!/usr/bin/env python3
"""
Persona AI — Dart Source Generator

Reads character JSON files from characters/{id}/ directories and generates
four Dart source files in output/dart/:

  1. character_data.dart       — CharacterData class with allCharacters list
  2. character_stories.dart    — CharacterStories class with backstory + scenarios
  3. character_milestones.dart — CharacterMilestones class
  4. character_gallery.dart    — CharacterGallery class

Input files per character directory:
  - profile.json   — id, name, age, occupation, tagline, colors, tags, etc.
  - backstory.txt  — plain-text backstory
  - scenarios.json — list of scenario objects

Usage:
    python characters/scripts/generate_dart.py
    python characters/scripts/generate_dart.py --characters sofia maya kai
    python characters/scripts/generate_dart.py --output /path/to/output
"""

import argparse
import json
import re
import sys
import textwrap
from pathlib import Path

# ---------------------------------------------------------------------------
# Constants
# ---------------------------------------------------------------------------

CHARACTERS_DIR = "characters"
DEFAULT_OUTPUT = "output/dart"

# Valid enum values (for validation)
VALID_GENDERS = {"female", "male"}
VALID_CATEGORIES = {
    "romance", "comfort", "intellectual", "adventure", "fun", "mentor",
}
VALID_TAGS = {
    "romantic", "flirty", "passionate",
    "caring", "empathetic", "gentle",
    "philosophical", "analytical", "creative",
    "bold", "spontaneous", "mysterious",
    "playful", "witty", "cheerful",
    "wise", "motivating", "patient",
    "sophisticated", "confident",
}
VALID_INTENTS = {"self_growth", "companionship", "romance", "fun"}


# ---------------------------------------------------------------------------
# Dart string helpers
# ---------------------------------------------------------------------------

def fix_surrogate_pairs(s: str) -> str:
    """Convert escaped surrogate pair sequences to actual Unicode characters.

    Handles both \\\\uD83E\\\\uDD50 (double-escaped in raw file) and
    \\uD83E\\uDD50 (single-escaped after JSON parse).
    """
    def replace_pair(match: re.Match) -> str:
        high = int(match.group(1), 16)
        low = int(match.group(2), 16)
        code_point = 0x10000 + (high - 0xD800) * 0x400 + (low - 0xDC00)
        return chr(code_point)
    # Match \\uHHHH\\uHHHH (double-backslash, as in raw JSON file text)
    s = re.sub(r'\\\\u(D[89A-Fa-f][0-9A-Fa-f]{2})\\\\u(D[C-Fc-f][0-9A-Fa-f]{2})', replace_pair, s)
    # Also match \uHHHH\uHHHH (single-backslash, after JSON decoding)
    s = re.sub(r'\\u(D[89A-Fa-f][0-9A-Fa-f]{2})\\u(D[C-Fc-f][0-9A-Fa-f]{2})', replace_pair, s)
    return s


def fix_unicode_escapes(s: str) -> str:
    """Convert remaining \\uXXXX escape sequences to actual Unicode characters.

    Handles both \\\\uXXXX (double-escaped, raw file) and \\uXXXX (single-escaped).
    Must be called AFTER fix_surrogate_pairs since surrogates need special handling.
    """
    def replace_escape(match: re.Match) -> str:
        return chr(int(match.group(1), 16))
    # Double-backslash first
    s = re.sub(r'\\\\u([0-9A-Fa-f]{4})', replace_escape, s)
    # Single-backslash
    s = re.sub(r'\\u([0-9A-Fa-f]{4})', replace_escape, s)
    return s


def dart_single_quote_escape(s: str) -> str:
    """Escape a string for use inside Dart single-quoted literals.

    Handles: backslash, single-quote, and dollar sign.
    """
    s = s.replace("\\", "\\\\")
    s = s.replace("'", "\\'")
    s = s.replace("$", "\\$")
    return s


def dart_multiline_string(text: str, indent: int) -> str:
    """Convert a multi-line/long text into Dart adjacent string literals.

    Produces the pattern used in the existing files:
        'Line one '
        'line two '
        'line three'
    Each literal is indented by *indent* spaces.
    """
    pad = " " * indent
    # Normalise: convert literal \n sequences (from extracted Dart strings)
    # to real newlines, then normalise line endings.
    text = text.replace("\\n", "\n")
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    # Collapse runs of 3+ newlines to exactly 2 (paragraph break)
    while "\n\n\n" in text:
        text = text.replace("\n\n\n", "\n\n")
    paragraphs = text.split("\n")

    # We want to emit adjacent string literals.  Each physical paragraph
    # becomes one or more Dart string literals, joined by \n within.
    dart_parts: list[str] = []
    for i, para in enumerate(paragraphs):
        para = para.strip()
        if para == "":
            # Empty paragraph → emit the newline separator.
            # Append a \n\n between paragraphs (matching the existing file style).
            if dart_parts:
                # Append newlines to the previous part
                dart_parts[-1] = dart_parts[-1] + "\\n\\n"
            continue

        # Wrap long paragraphs into ~70-char chunks for readability.
        # The existing files use roughly 72-char lines inside the quotes.
        wrapped = textwrap.wrap(para, width=68, break_long_words=False,
                                break_on_hyphens=False)
        for j, line in enumerate(wrapped):
            escaped = dart_single_quote_escape(line)
            # Add trailing space for continuation (except very last piece)
            dart_parts.append(escaped)

    # Now build the final output.  Join adjacent parts with a trailing space
    # separator inside the quote (matching existing style).
    if not dart_parts:
        return f"{pad}''"

    lines: list[str] = []
    for idx, part in enumerate(dart_parts):
        is_last = idx == len(dart_parts) - 1
        # Add trailing space for continuation unless last or ends with \n\n
        if not is_last and not part.endswith("\\n\\n") and not part.endswith("\\n"):
            part = part + " "
        lines.append(f"{pad}'{part}'")

    return "\n".join(lines)


def dart_short_string(text: str) -> str:
    """Wrap a short string as a single Dart literal.

    Uses double quotes when the string contains apostrophes (to avoid escaping).
    """
    if "'" in text and '"' not in text:
        # Use double quotes — only need to escape backslash and dollar
        escaped = text.replace("\\", "\\\\").replace("$", "\\$")
        return f'"{escaped}"'
    return f"'{dart_single_quote_escape(text)}'"


# ---------------------------------------------------------------------------
# Character loading
# ---------------------------------------------------------------------------

def discover_characters(root: Path) -> list[str]:
    """Return list of character IDs that have a profile.json, in canonical order."""
    chars_dir = root / CHARACTERS_DIR
    if not chars_dir.is_dir():
        return []

    # Find all characters with profile.json AND (system_prompt.txt OR v2_data.json)
    available = set()
    for entry in chars_dir.iterdir():
        if entry.is_dir() and not entry.name.startswith("_") and entry.name not in ("scripts", "output"):
            has_profile = (entry / "profile.json").is_file()
            has_prompt = (entry / "system_prompt.txt").is_file() or (entry / "v2_data.json").is_file()
            if has_profile and has_prompt:
                available.add(entry.name)

    # Use character_order.json for ordering if it exists
    order_file = chars_dir / "_shared" / "character_order.json"
    if order_file.is_file():
        with open(order_file, "r", encoding="utf-8") as f:
            order = json.load(f)
        # Ordered characters first, then any remaining alphabetically
        result = [c for c in order if c in available]
        remaining = sorted(available - set(result))
        return result + remaining

    return sorted(available)


def load_character(root: Path, char_id: str) -> dict:
    """Load profile.json, backstory.txt, scenarios.json, milestones, and gallery for a character."""
    char_dir = root / CHARACTERS_DIR / char_id

    # profile.json (required)
    profile_path = char_dir / "profile.json"
    if not profile_path.is_file():
        raise FileNotFoundError(f"Missing {profile_path}")
    with open(profile_path, "r", encoding="utf-8") as f:
        profile = json.load(f)

    # backstory.txt (required)
    backstory_path = char_dir / "backstory.txt"
    if not backstory_path.is_file():
        raise FileNotFoundError(f"Missing {backstory_path}")
    with open(backstory_path, "r", encoding="utf-8") as f:
        backstory = f.read().strip()

    # scenarios.json (required)
    scenarios_path = char_dir / "scenarios.json"
    if not scenarios_path.is_file():
        raise FileNotFoundError(f"Missing {scenarios_path}")
    with open(scenarios_path, "r", encoding="utf-8") as f:
        raw = f.read()
    # Fix escaped surrogate pairs (\\uD83E\\uDD50 → actual emoji) and other Unicode escapes
    raw = fix_surrogate_pairs(raw)
    raw = fix_unicode_escapes(raw)
    scenarios = json.loads(raw)

    # milestones (optional, per-path)
    milestones = {}
    milestones_dir = char_dir / "milestones"
    for path_name in ("romance", "friendship", "mentor"):
        milestone_file = milestones_dir / f"{path_name}.json"
        if milestone_file.is_file():
            with open(milestone_file, "r", encoding="utf-8") as f:
                data = json.load(f)
            if isinstance(data, dict) and "milestones" in data:
                milestones[path_name] = data["milestones"]
            elif isinstance(data, list):
                milestones[path_name] = data

    # gallery_manifest.json (optional)
    gallery_path = char_dir / "gallery_manifest.json"
    gallery = None
    if gallery_path.is_file():
        with open(gallery_path, "r", encoding="utf-8") as f:
            gallery = json.load(f)

    return {
        "profile": profile,
        "backstory": backstory,
        "scenarios": scenarios,
        "milestones": milestones,
        "gallery": gallery,
    }


def validate_profile(profile: dict, char_id: str) -> list[str]:
    """Validate a profile dict. Returns list of error messages (empty = ok)."""
    errors = []

    required = ["id", "name", "age", "occupation", "tagline", "gender",
                 "primary_category", "tags", "intent_tags", "colors"]
    for key in required:
        if key not in profile:
            errors.append(f"{char_id}: missing required field '{key}'")

    if profile.get("id") != char_id:
        errors.append(
            f"{char_id}: profile id '{profile.get('id')}' != directory name '{char_id}'"
        )

    gender = profile.get("gender", "")
    if gender not in VALID_GENDERS:
        errors.append(f"{char_id}: invalid gender '{gender}'")

    cat = profile.get("primary_category", "")
    if cat not in VALID_CATEGORIES:
        errors.append(f"{char_id}: invalid primary_category '{cat}'")

    for tag in profile.get("tags", []):
        if tag not in VALID_TAGS:
            errors.append(f"{char_id}: invalid tag '{tag}'")

    for it in profile.get("intent_tags", []):
        if it not in VALID_INTENTS:
            errors.append(f"{char_id}: invalid intent_tag '{it}'")

    colors = profile.get("colors", {})
    if "primary" not in colors:
        errors.append(f"{char_id}: missing colors.primary")

    return errors


def validate_scenarios(scenarios: list, char_id: str) -> list[str]:
    """Validate scenarios list. Returns list of error messages."""
    errors = []
    if not scenarios:
        errors.append(f"{char_id}: scenarios list is empty")
    for i, sc in enumerate(scenarios):
        for key in ["id", "title", "emoji", "description", "opening_message"]:
            if key not in sc:
                errors.append(f"{char_id}: scenario[{i}] missing '{key}'")
    return errors


# ---------------------------------------------------------------------------
# Dart code generation — character_data.dart
# ---------------------------------------------------------------------------

def generate_character_bundle(profile: dict) -> str:
    """Generate a single CharacterBundle(...) entry."""
    char_id = profile["id"]
    name = dart_short_string(profile["name"])
    age = profile["age"]
    occupation = dart_short_string(profile["occupation"])
    tagline = dart_short_string(profile["tagline"])
    color_hex = dart_short_string(profile["colors"]["primary"])
    intent_tags = ", ".join(f"'{it}'" for it in profile["intent_tags"])
    gender = f"CharacterGender.{profile['gender']}"
    categories = ", ".join(f"CharacterCategory.{c}" for c in profile.get("categories", [profile.get("primary_category", "romance")]))
    tags = ", ".join(f"CharacterTag.{t}" for t in profile["tags"])

    return (
        f"    CharacterBundle(\n"
        f"      id: '{char_id}',\n"
        f"      name: {name},\n"
        f"      age: {age},\n"
        f"      occupation: {occupation},\n"
        f"      tagline: {tagline},\n"
        f"      colorHex: {color_hex},\n"
        f"      intentTags: [{intent_tags}],\n"
        f"      gender: {gender},\n"
        f"      categories: [{categories}],\n"
        f"      tags: [{tags}],\n"
        f"    )"
    )


def generate_character_data_dart(characters: list[dict]) -> str:
    """Generate the full character_data.dart file content."""
    bundles = ",\n".join(
        generate_character_bundle(c["profile"]) for c in characters
    )

    return (
        "import 'package:persona_ai/data/models/character_bundle.dart';\n"
        "import 'package:persona_ai/data/models/character_category.dart';\n"
        "import 'package:persona_ai/data/models/character_tag.dart';\n"
        "import 'package:persona_ai/data/models/user_intent.dart';\n"
        "\n"
        "abstract final class CharacterData {\n"
        "  static const List<CharacterBundle> allCharacters = [\n"
        f"{bundles},\n"
        "  ];\n"
        "\n"
        "  static List<CharacterBundle> sortedByIntent(UserIntent? intent) {\n"
        "    if (intent == null) return List.of(allCharacters);\n"
        "\n"
        "    final tag = intent.seedValue;\n"
        "    final matching = <CharacterBundle>[];\n"
        "    final rest = <CharacterBundle>[];\n"
        "\n"
        "    for (final character in allCharacters) {\n"
        "      if (character.intentTags.contains(tag)) {\n"
        "        matching.add(character);\n"
        "      } else {\n"
        "        rest.add(character);\n"
        "      }\n"
        "    }\n"
        "\n"
        "    return [...matching, ...rest];\n"
        "  }\n"
        "}\n"
    )


# ---------------------------------------------------------------------------
# Dart code generation — character_stories.dart
# ---------------------------------------------------------------------------

def generate_scenario(sc: dict, indent: int) -> str:
    """Generate a single CharacterScenario(...) entry."""
    pad = " " * indent
    inner = " " * (indent + 2)

    sc_id = sc["id"]
    title = dart_short_string(sc["title"])
    emoji = dart_short_string(sc["emoji"])

    desc_text = sc["description"]
    msg_text = sc["opening_message"]

    # For description and openingMessage, check if they need multi-line
    desc_escaped = dart_single_quote_escape(desc_text)
    msg_escaped = dart_single_quote_escape(msg_text)

    # Use multi-line (adjacent string literals) if the line would be too long
    desc_inline_len = len(inner) + len("description: '") + len(desc_escaped) + len("',")
    msg_inline_len = len(inner) + len("openingMessage: '") + len(msg_escaped) + len("',")

    if desc_inline_len <= 80:
        desc_dart = f"{inner}description:\n{inner}    '{desc_escaped}',"
    else:
        desc_dart = f"{inner}description:\n{dart_multiline_string(desc_text, indent + 6)},"

    if msg_inline_len <= 80:
        msg_dart = f"{inner}openingMessage:\n{inner}    '{msg_escaped}',"
    else:
        msg_dart = f"{inner}openingMessage:\n{dart_multiline_string(msg_text, indent + 6)},"

    return (
        f"{pad}CharacterScenario(\n"
        f"{inner}id: '{sc_id}',\n"
        f"{inner}title: {title},\n"
        f"{inner}emoji: {emoji},\n"
        f"{desc_dart}\n"
        f"{msg_dart}\n"
        f"{pad})"
    )


def generate_character_story_entry(char: dict) -> str:
    """Generate one map entry for CharacterStories.all."""
    char_id = char["profile"]["id"]
    backstory = char["backstory"]
    compat = char["profile"].get("compatibility_hint", "")
    scenarios = char["scenarios"]

    # Backstory as multi-line adjacent string literals (10 spaces indent)
    backstory_dart = dart_multiline_string(backstory, 10)

    # Compatibility hint
    compat_dart = dart_short_string(compat)

    # Scenarios
    scenario_entries = []
    for sc in scenarios:
        scenario_entries.append(generate_scenario(sc, 8))
    scenarios_dart = ",\n".join(scenario_entries)

    return (
        f"    '{char_id}': CharacterStory(\n"
        f"      backstory:\n"
        f"{backstory_dart},\n"
        f"      compatibilityHint: {compat_dart},\n"
        f"      scenarios: [\n"
        f"{scenarios_dart},\n"
        f"      ],\n"
        f"    )"
    )


def generate_character_stories_dart(characters: list[dict]) -> str:
    """Generate the full character_stories.dart file content."""
    entries = ",\n".join(
        generate_character_story_entry(c) for c in characters
    )

    return (
        "import 'package:persona_ai/data/models/character_story.dart';\n"
        "\n"
        "abstract final class CharacterStories {\n"
        "  static const Map<String, CharacterStory> all = {\n"
        f"{entries},\n"
        "  };\n"
        "\n"
        "  static CharacterStory? forId(String characterId) => all[characterId];\n"
        "}\n"
    )


# ---------------------------------------------------------------------------
# Dart code generation — character_milestones.dart
# ---------------------------------------------------------------------------

def generate_milestone_entry(m: dict, indent: int) -> str:
    """Generate a single Milestone(...) entry."""
    pad = " " * indent
    name = dart_short_string(m["name"])
    hint = dart_short_string(m["hint"])
    unlocks = ", ".join(f"'{dart_single_quote_escape(u)}'" for u in m.get("unlocks", []))
    return (
        f"{pad}Milestone(\n"
        f"{pad}  level: {m['level']},\n"
        f"{pad}  name: {name},\n"
        f"{pad}  hint: {hint},\n"
        f"{pad}  unlocks: [{unlocks}],\n"
        f"{pad})"
    )


def generate_character_milestones_dart(characters: list[dict]) -> str:
    """Generate the full character_milestones.dart file content."""
    entries = []
    for char in characters:
        char_id = char["profile"]["id"]
        milestones = char.get("milestones", {})
        if not milestones:
            continue

        path_entries = []
        for path_name in ("romantic", "friend", "mentor"):
            # JSON files use romance/friendship, Dart keys use romantic/friend
            json_key = {"romantic": "romance", "friend": "friendship", "mentor": "mentor"}[path_name]
            ms = milestones.get(json_key, [])
            if not ms:
                continue
            ms_entries = ",\n".join(generate_milestone_entry(m, 10) for m in ms)
            path_entries.append(
                f"        '{path_name}': [\n"
                f"{ms_entries},\n"
                f"        ]"
            )

        if path_entries:
            inner = ",\n".join(path_entries)
            entries.append(
                f"    '{char_id}': {{\n"
                f"{inner},\n"
                f"    }}"
            )

    all_entries = ",\n".join(entries)

    return (
        "import 'package:persona_ai/data/models/milestone.dart';\n"
        "\n"
        "abstract final class CharacterMilestones {\n"
        "  static const Map<String, Map<String, List<Milestone>>> all = {\n"
        f"{all_entries},\n"
        "  };\n"
        "\n"
        "  static List<Milestone> forCharacterPath(String characterId, String path) {\n"
        "    return all[characterId]?[path] ?? [];\n"
        "  }\n"
        "}\n"
    )


# ---------------------------------------------------------------------------
# Dart code generation — character_gallery.dart
# ---------------------------------------------------------------------------

def generate_gallery_image(img: dict, indent: int) -> str:
    """Generate a single GalleryImage(...) entry."""
    pad = " " * indent
    return (
        f"{pad}GalleryImage(\n"
        f"{pad}  id: '{dart_single_quote_escape(img['id'])}',\n"
        f"{pad}  alt: {dart_short_string(img['alt'])},\n"
        f"{pad}  style: {dart_short_string(img['style'])},\n"
        f"{pad})"
    )


def generate_gallery_tier(tier_data: dict, indent: int) -> str:
    """Generate a single GalleryTier(...) entry."""
    pad = " " * indent
    image_items = [generate_gallery_image(img, indent + 2) for img in tier_data["images"]]
    unlock_level = tier_data.get('unlock_level', 0)
    if image_items:
        images_block = ",\n".join(image_items) + ",\n"
    else:
        images_block = ""
    return (
        f"{pad}GalleryTier(\n"
        f"{pad}  unlockLevel: {unlock_level},\n"
        f"{pad}  images: [\n"
        f"{images_block}"
        f"{pad}  ],\n"
        f"{pad})"
    )


def generate_character_gallery_dart(characters: list[dict]) -> str:
    """Generate the full character_gallery.dart file content."""
    entries = []
    for char in characters:
        char_id = char["profile"]["id"]
        gallery = char.get("gallery")
        if not gallery:
            continue

        path_entries = []
        for path_name in ("romantic", "friend", "mentor"):
            json_key = {"romantic": "romance", "friend": "friendship", "mentor": "mentor"}[path_name]
            path_data = gallery.get(json_key)
            if not path_data:
                continue

            # Generate tiers — use empty tier with unlock_level if tier data is missing
            empty_tier = {"unlock_level": 0, "images": []}
            tier1 = generate_gallery_tier(path_data.get("tier1", empty_tier), 10)
            tier2 = generate_gallery_tier(path_data.get("tier2", empty_tier), 10)
            tier3 = generate_gallery_tier(path_data.get("tier3", empty_tier), 10)
            tier4 = generate_gallery_tier(path_data.get("tier4", empty_tier), 10)
            path_entries.append(
                f"        '{path_name}': GalleryPath(\n"
                f"          tier1:\n{tier1},\n"
                f"          tier2:\n{tier2},\n"
                f"          tier3:\n{tier3},\n"
                f"          tier4:\n{tier4},\n"
                f"        )"
            )

        if path_entries:
            inner = ",\n".join(path_entries)
            entries.append(
                f"    '{char_id}': {{\n"
                f"{inner},\n"
                f"    }}"
            )

    all_entries = ",\n".join(entries)

    return (
        "import 'package:persona_ai/data/models/gallery_manifest.dart';\n"
        "\n"
        "abstract final class CharacterGallery {\n"
        "  static const Map<String, Map<String, GalleryPath>> all = {\n"
        f"{all_entries},\n"
        "  };\n"
        "\n"
        "  static GalleryPath? forCharacterPath(String characterId, String path) {\n"
        "    return all[characterId]?[path];\n"
        "  }\n"
        "}\n"
    )


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

def main() -> int:
    parser = argparse.ArgumentParser(
        description="Generate Dart source files from character JSON data.",
    )
    parser.add_argument(
        "--output",
        default=None,
        help=f"Output directory for generated .dart files (default: {DEFAULT_OUTPUT})",
    )
    parser.add_argument(
        "--characters",
        nargs="*",
        default=None,
        help="Character IDs to include (default: all with profile.json)",
    )
    args = parser.parse_args()

    # Resolve project root (script lives in characters/scripts/)
    script_dir = Path(__file__).resolve().parent
    root = script_dir.parent.parent

    output_dir = Path(args.output) if args.output else root / DEFAULT_OUTPUT
    output_dir = output_dir.resolve()

    if not output_dir.is_dir():
        output_dir.mkdir(parents=True, exist_ok=True)
        print(f"  Created output directory: {output_dir}")

    # Discover characters
    available = discover_characters(root)
    if not available:
        print("Error: no characters with profile.json found in characters/", file=sys.stderr)
        return 1

    # Filter to requested characters
    if args.characters:
        requested = args.characters
        missing = [c for c in requested if c not in available]
        if missing:
            print(f"Error: characters not found (no profile.json): {', '.join(missing)}",
                  file=sys.stderr)
            return 1
        char_ids = [c for c in available if c in requested]
    else:
        char_ids = available

    print(f"Generating Dart for {len(char_ids)} characters: {', '.join(char_ids)}")

    # Load and validate
    characters: list[dict] = []
    all_errors: list[str] = []
    for cid in char_ids:
        try:
            char = load_character(root, cid)
        except FileNotFoundError as e:
            all_errors.append(str(e))
            continue

        errors = validate_profile(char["profile"], cid)
        errors.extend(validate_scenarios(char["scenarios"], cid))
        if errors:
            all_errors.extend(errors)
            continue

        characters.append(char)

    if all_errors:
        print("Validation errors:", file=sys.stderr)
        for err in all_errors:
            print(f"  - {err}", file=sys.stderr)
        return 1

    if not characters:
        print("Error: no valid characters to generate", file=sys.stderr)
        return 1

    # Generate character_data.dart
    data_dart = generate_character_data_dart(characters)
    data_path = output_dir / "character_data.dart"
    with open(data_path, "w", encoding="utf-8") as f:
        f.write(data_dart)
    print(f"  Wrote {data_path}")

    # Generate character_stories.dart
    stories_dart = generate_character_stories_dart(characters)
    stories_path = output_dir / "character_stories.dart"
    with open(stories_path, "w", encoding="utf-8") as f:
        f.write(stories_dart)
    print(f"  Wrote {stories_path}")

    # Generate character_milestones.dart
    milestones_dart = generate_character_milestones_dart(characters)
    milestones_path = output_dir / "character_milestones.dart"
    with open(milestones_path, "w", encoding="utf-8") as f:
        f.write(milestones_dart)
    print(f"  Wrote {milestones_path}")

    # Generate character_gallery.dart
    gallery_dart = generate_character_gallery_dart(characters)
    gallery_path = output_dir / "character_gallery.dart"
    with open(gallery_path, "w", encoding="utf-8") as f:
        f.write(gallery_dart)
    print(f"  Wrote {gallery_path}")

    print("Done.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
