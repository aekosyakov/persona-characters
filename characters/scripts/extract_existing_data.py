#!/usr/bin/env python3
"""
Extract Existing Character Data → JSON

Parses the 3 current data sources and extracts structured JSON files
into characters/{id}/ directories:

  1. scripts/persona_image_gen.py  → visual_dna.json
  2. supabase/seed.sql             → system_prompt.txt, backstory.txt (seed version),
                                     scenarios.json, knowledge_facts.json, milestones/
  3. lib/data/models/character_data.dart    → profile.json
  4. lib/data/models/character_stories.dart → backstory.txt, scenarios.json (Dart version — authoritative)

Authority rules:
  - character_stories.dart wins for backstory and scenarios
  - character_data.dart wins for profile metadata (tags, categories, etc.)
  - seed.sql provides system_prompt, knowledge_facts, milestones

Usage:
    python scripts/extract_existing_data.py --characters all
    python scripts/extract_existing_data.py --characters sofia maya
    python scripts/extract_existing_data.py --characters all --verbose
"""

import argparse
import ast
import json
import os
import re
import sys
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent
CHARACTERS_DIR = PROJECT_ROOT / "characters"


# =============================================================================
# Parser: persona_image_gen.py → visual_dna.json
# =============================================================================

def parse_image_gen_characters(filepath: Path) -> dict:
    """Extract CHARACTERS dict from persona_image_gen.py using AST parsing."""
    source = filepath.read_text()

    # Find the CHARACTERS = { ... } block
    # Strategy: find the assignment, extract the dict via regex + ast.literal_eval
    # The dict is pure data (no function refs in the values we need)

    # Find start of CHARACTERS dict
    match = re.search(r'^CHARACTERS\s*=\s*\{', source, re.MULTILINE)
    if not match:
        print("  WARNING: Could not find CHARACTERS dict in persona_image_gen.py")
        return {}

    start = match.start()

    # Track brace depth to find end
    depth = 0
    in_string = False
    string_char = None
    i = match.end() - 1  # start at the opening brace
    while i < len(source):
        ch = source[i]
        if in_string:
            if ch == '\\':
                i += 2
                continue
            if ch == string_char:
                in_string = False
        else:
            if ch in ('"', "'"):
                # Check for triple quotes
                if source[i:i+3] in ('"""', "'''"):
                    string_char = source[i:i+3]
                    in_string = True
                    i += 3
                    # Find matching triple quote
                    end_triple = source.find(string_char, i)
                    if end_triple == -1:
                        break
                    i = end_triple + 3
                    in_string = False
                    continue
                else:
                    string_char = ch
                    in_string = True
            elif ch == '#':
                # Skip to end of line
                newline = source.find('\n', i)
                if newline == -1:
                    break
                i = newline
                continue
            elif ch == '{':
                depth += 1
            elif ch == '}':
                depth -= 1
                if depth == 0:
                    break
        i += 1

    dict_source = source[start:i+1]

    # Replace the assignment to make it evaluable
    dict_source = dict_source.replace('CHARACTERS = ', '', 1)

    try:
        characters = ast.literal_eval(dict_source)
        return characters
    except (SyntaxError, ValueError) as e:
        print(f"  WARNING: Could not parse CHARACTERS dict: {e}")
        # Fallback: manual extraction
        return _fallback_parse_image_gen(source)


def _fallback_parse_image_gen(source: str) -> dict:
    """Fallback parser that extracts character data using regex."""
    characters = {}
    # Find each character block
    pattern = r'"(\w+)":\s*\{([^}]+(?:\{[^}]*\}[^}]*)*)\}'
    # This is complex; let's use a simpler approach
    # Find character IDs
    char_ids = re.findall(r'"(\w+)":\s*\{\s*"name":', source)

    for char_id in char_ids:
        # Find the block for this character
        start = source.find(f'"{char_id}":')
        if start == -1:
            continue

        # Track brace depth
        brace_start = source.find('{', start)
        depth = 0
        i = brace_start
        while i < len(source):
            if source[i] == '{':
                depth += 1
            elif source[i] == '}':
                depth -= 1
                if depth == 0:
                    break
            elif source[i] in ('"', "'"):
                q = source[i]
                i += 1
                while i < len(source) and source[i] != q:
                    if source[i] == '\\':
                        i += 1
                    i += 1
            i += 1

        block = source[brace_start:i+1]
        try:
            data = ast.literal_eval(block)
            characters[char_id] = data
        except Exception:
            print(f"  WARNING: Could not parse visual data for {char_id}")

    return characters


def write_visual_dna(char_id: str, visual_data: dict, out_dir: Path, verbose: bool):
    """Write visual_dna.json for a character."""
    out_file = out_dir / char_id / "visual_dna.json"
    out_file.parent.mkdir(parents=True, exist_ok=True)

    dna = {
        "name": visual_data.get("name", ""),
        "age": visual_data.get("age", 0),
        "noun": visual_data.get("noun", ""),
        "eyes": visual_data.get("eyes", ""),
        "skin": visual_data.get("skin", ""),
        "build": visual_data.get("build", ""),
        "defining": visual_data.get("defining", ""),
        "color_primary": visual_data.get("color_primary", ""),
        "color_secondary": visual_data.get("color_secondary", ""),
        "hair_variants": visual_data.get("hair_variants", []),
        "outfit_variants": visual_data.get("outfit_variants", []),
        "scene_variants": visual_data.get("scene_variants", []),
    }

    out_file.write_text(json.dumps(dna, indent=2, ensure_ascii=False) + "\n")
    if verbose:
        print(f"  Wrote {out_file.relative_to(PROJECT_ROOT)}")


# =============================================================================
# Parser: seed.sql → system_prompt, backstory, scenarios, knowledge, milestones
# =============================================================================

def parse_seed_sql(filepath: Path) -> dict:
    """Parse seed.sql INSERT statements and extract character data."""
    content = filepath.read_text()
    characters = {}

    # Split by INSERT INTO blocks
    # Each block starts with INSERT INTO public.characters
    blocks = re.split(r'(?=INSERT INTO public\.characters)', content)

    for block in blocks:
        if not block.strip().startswith('INSERT INTO'):
            continue

        # Extract character ID from the VALUES section
        # The id is the first value in the VALUES clause
        values_match = re.search(r"VALUES\s*\(\s*'(\w+)'", block)
        if not values_match:
            continue

        char_id = values_match.group(1)
        data = _parse_sql_insert(block)
        if data:
            characters[char_id] = data

    return characters


def _parse_sql_insert(block: str) -> dict | None:
    """Parse a single INSERT INTO block for character data."""
    result = {}

    # Extract ALL E'...' blocks and pick the longest one as system_prompt
    # (system prompts are always much longer than taglines that also use E'...')
    e_string_matches = []
    for m in re.finditer(r"E'", block):
        start = m.end()
        # Parse the E-string properly handling escapes and doubled quotes
        i = start
        while i < len(block):
            if block[i] == '\\' and i + 1 < len(block):
                i += 2  # skip escape sequence
                continue
            if block[i] == "'" and i + 1 < len(block) and block[i + 1] == "'":
                i += 2  # skip doubled quote
                continue
            if block[i] == "'":
                # End of E-string
                e_string_matches.append(block[start:i])
                break
            i += 1

    # The longest E-string is the system_prompt
    system_prompt = ""
    if e_string_matches:
        longest = max(e_string_matches, key=len)
        system_prompt = longest.replace("''", "'").replace("\\n", "\n")

    # Extract JSONB fields - scenarios, milestones, knowledge_facts
    scenarios = _extract_jsonb_field(block, "scenarios")
    milestones = _extract_jsonb_field(block, "milestones")
    knowledge_facts = _extract_jsonb_field(block, "knowledge_facts")

    result["system_prompt"] = system_prompt
    result["scenarios"] = scenarios or []
    result["milestones"] = milestones or []
    result["knowledge_facts"] = knowledge_facts or []

    # Extract backstory - it's between voice_style and system_prompt
    # Find all regular (non-E) quoted strings in the VALUES section
    # Column order: id, name, age, occupation, tagline, compatibility_hint, voice_style,
    #               backstory, system_prompt, tags, ...
    # backstory is the 8th field (index 7), a regular quoted string before the E' system_prompt
    backstory_match = re.search(
        r"'(?:[^']*(?:,\s*(?:warm|enthusiastic|quick-witted|vivid|smooth|calm))[^']*)',\s*'((?:[^'\\]|'')*)',\s*E'",
        block,
        re.DOTALL
    )
    if backstory_match:
        result["backstory"] = backstory_match.group(1).replace("''", "'")
    else:
        # Alternative: find the long non-E quoted string before the system_prompt E-string
        # Voice style is short, backstory is long
        values_start = block.find("VALUES")
        if values_start >= 0:
            # Find the E' that starts the system prompt
            e_prompt_pos = block.find("E'", values_start)
            if e_prompt_pos >= 0:
                # Work backwards from E' to find the backstory string
                segment = block[values_start:e_prompt_pos]
                # Find the last complete '...' string before E'
                all_strings = []
                j = 0
                while j < len(segment):
                    if segment[j] == "'" and (j == 0 or segment[j-1] != 'E'):
                        # Start of a regular string
                        k = j + 1
                        while k < len(segment):
                            if segment[k] == "'" and k + 1 < len(segment) and segment[k+1] == "'":
                                k += 2
                                continue
                            if segment[k] == "'":
                                all_strings.append(segment[j+1:k].replace("''", "'"))
                                j = k
                                break
                            k += 1
                    j += 1
                # backstory is typically the longest string before system_prompt
                if all_strings:
                    result["backstory"] = max(all_strings, key=len)

    # Extract name
    name_match = re.search(r"VALUES\s*\(\s*'\w+',\s*'(\w+)'", block)
    if name_match:
        result["name"] = name_match.group(1)

    # Extract age
    age_match = re.search(r"VALUES\s*\(\s*'\w+',\s*'\w+',\s*(\d+)", block)
    if age_match:
        result["age"] = int(age_match.group(1))

    return result


def _extract_jsonb_field(block: str, field_hint: str) -> list | dict | None:
    """Extract a JSONB array/object from a SQL block.

    Strategy: find the '[' or '{' that starts the JSON, track depth to find end,
    then parse with json.loads after unescaping SQL quotes.
    """
    # JSONB fields in the SQL are formatted as:
    #   '[...]'::jsonb   or   '{...}'::jsonb
    # But they may also just be the content of a string parameter

    # Find all ::jsonb casts and extract the preceding string
    # Pattern: 'JSON_CONTENT'::jsonb
    jsonb_pattern = r"'(\[[\s\S]*?\]|\{[\s\S]*?\})'::jsonb"
    matches = list(re.finditer(jsonb_pattern, block))

    if not matches:
        return None

    # Determine which match corresponds to which field based on position
    # Order in SQL: scenarios, milestones, knowledge_facts
    field_order = ["scenarios", "milestones", "knowledge_facts"]
    if field_hint in field_order:
        idx = field_order.index(field_hint)
        if idx < len(matches):
            json_str = matches[idx].group(1)
            # Unescape SQL single quotes
            json_str = json_str.replace("''", "'")
            try:
                return json.loads(json_str)
            except json.JSONDecodeError as e:
                print(f"  WARNING: Failed to parse {field_hint} JSON: {e}")
                return None

    return None


def _extract_sql_string_field(block: str, after_field_num: int) -> str:
    """Extract the nth single-quoted string field from a VALUES clause."""
    # This is a simplified approach; for production, a proper SQL parser would be better
    return ""


def write_seed_data(char_id: str, seed_data: dict, out_dir: Path, verbose: bool):
    """Write extracted seed.sql data to JSON files."""
    char_dir = out_dir / char_id
    char_dir.mkdir(parents=True, exist_ok=True)

    # System prompt
    if seed_data.get("system_prompt"):
        fp = char_dir / "system_prompt.txt"
        fp.write_text(seed_data["system_prompt"])
        if verbose:
            print(f"  Wrote {fp.relative_to(PROJECT_ROOT)} ({len(seed_data['system_prompt'])} chars)")

    # Backstory from seed (will be overwritten by Dart version later)
    if seed_data.get("backstory"):
        fp = char_dir / "backstory_seed.txt"
        fp.write_text(seed_data["backstory"])
        if verbose:
            print(f"  Wrote {fp.relative_to(PROJECT_ROOT)} (seed version)")

    # Knowledge facts
    if seed_data.get("knowledge_facts"):
        fp = char_dir / "knowledge_facts.json"
        fp.write_text(json.dumps(seed_data["knowledge_facts"], indent=2, ensure_ascii=False) + "\n")
        if verbose:
            print(f"  Wrote {fp.relative_to(PROJECT_ROOT)} ({len(seed_data['knowledge_facts'])} facts)")

    # Milestones - split into per-path files if they're in the old flat format
    milestones = seed_data.get("milestones", [])
    if milestones:
        milestones_dir = char_dir / "milestones"
        milestones_dir.mkdir(exist_ok=True)

        if isinstance(milestones, list):
            # Old flat format - store as legacy, will be replaced by v2
            fp = milestones_dir / "legacy_flat.json"
            fp.write_text(json.dumps({"milestones": milestones}, indent=2, ensure_ascii=False) + "\n")
            if verbose:
                print(f"  Wrote {fp.relative_to(PROJECT_ROOT)} (legacy flat milestones)")
        elif isinstance(milestones, dict):
            # Already per-path format
            for path_name, path_milestones in milestones.items():
                fp = milestones_dir / f"{path_name}.json"
                fp.write_text(json.dumps({"milestones": path_milestones}, indent=2, ensure_ascii=False) + "\n")
                if verbose:
                    print(f"  Wrote {fp.relative_to(PROJECT_ROOT)}")

    # Scenarios from seed (will potentially be overwritten by Dart version)
    if seed_data.get("scenarios"):
        fp = char_dir / "scenarios_seed.json"
        fp.write_text(json.dumps(seed_data["scenarios"], indent=2, ensure_ascii=False) + "\n")
        if verbose:
            print(f"  Wrote {fp.relative_to(PROJECT_ROOT)} (seed version, {len(seed_data['scenarios'])} scenarios)")


# =============================================================================
# Parser: character_data.dart → profile.json
# =============================================================================

def parse_character_data_dart(filepath: Path) -> dict:
    """Parse CharacterData class from Dart file."""
    content = filepath.read_text()
    characters = {}

    # Find each CharacterBundle block
    pattern = r'CharacterBundle\(\s*(.*?)\),'
    # Use a more robust approach - find each CharacterBundle constructor
    blocks = re.split(r'CharacterBundle\(', content)

    for block in blocks[1:]:  # Skip first chunk (before first CharacterBundle)
        # Find the closing paren (matching depth)
        depth = 1
        i = 0
        while i < len(block) and depth > 0:
            if block[i] == '(':
                depth += 1
            elif block[i] == ')':
                depth -= 1
            i += 1

        constructor_body = block[:i-1]

        # Parse fields
        char = {}

        # id
        m = re.search(r"id:\s*'(\w+)'", constructor_body)
        if m:
            char['id'] = m.group(1)
        else:
            continue

        # name
        m = re.search(r"name:\s*'([^']+)'", constructor_body)
        if m:
            char['name'] = m.group(1)

        # age
        m = re.search(r"age:\s*(\d+)", constructor_body)
        if m:
            char['age'] = int(m.group(1))

        # occupation
        m = re.search(r"occupation:\s*'([^'\\]*(?:\\.[^'\\]*)*)'", constructor_body)
        if m:
            char['occupation'] = m.group(1).replace("\\'", "'")

        # tagline
        m = re.search(r"tagline:\s*'([^'\\]*(?:\\.[^'\\]*)*)'", constructor_body)
        if m:
            char['tagline'] = m.group(1).replace("\\'", "'")
        else:
            # Try double-quoted
            m = re.search(r'tagline:\s*"([^"]*)"', constructor_body)
            if m:
                char['tagline'] = m.group(1)

        # colorHex
        m = re.search(r"colorHex:\s*'([^']+)'", constructor_body)
        if m:
            char['color_primary'] = m.group(1)

        # intentTags
        m = re.search(r"intentTags:\s*\[([^\]]+)\]", constructor_body)
        if m:
            tags_str = m.group(1)
            char['intent_tags'] = re.findall(r"'(\w+)'", tags_str)

        # gender
        m = re.search(r"gender:\s*CharacterGender\.(\w+)", constructor_body)
        if m:
            char['gender'] = m.group(1)

        # primaryCategory
        m = re.search(r"primaryCategory:\s*CharacterCategory\.(\w+)", constructor_body)
        if m:
            char['primary_category'] = m.group(1)

        # tags
        m = re.search(r"tags:\s*\[([^\]]+)\]", constructor_body)
        if m:
            tags_str = m.group(1)
            char['tags'] = re.findall(r"CharacterTag\.(\w+)", tags_str)

        characters[char['id']] = char

    return characters


def write_profile_json(char_id: str, dart_data: dict, out_dir: Path, verbose: bool):
    """Write profile.json for a character from Dart data."""
    char_dir = out_dir / char_id
    char_dir.mkdir(parents=True, exist_ok=True)

    profile = {
        "id": char_id,
        "name": dart_data.get("name", ""),
        "age": dart_data.get("age", 0),
        "occupation": dart_data.get("occupation", ""),
        "tagline": dart_data.get("tagline", ""),
        "compatibility_hint": "",  # Will be filled from character_stories.dart
        "voice_style": "",  # Will be filled from seed.sql
        "gender": dart_data.get("gender", ""),
        "primary_category": dart_data.get("primary_category", ""),
        "tags": dart_data.get("tags", []),
        "intent_tags": dart_data.get("intent_tags", []),
        "colors": {
            "primary": dart_data.get("color_primary", ""),
            "secondary": "",
        },
        "pet": {
            "has_pet": False,
            "type": "",
            "name": "",
            "personality": "",
        },
    }

    fp = char_dir / "profile.json"
    fp.write_text(json.dumps(profile, indent=2, ensure_ascii=False) + "\n")
    if verbose:
        print(f"  Wrote {fp.relative_to(PROJECT_ROOT)}")


# =============================================================================
# Parser: character_stories.dart → backstory.txt, scenarios.json
# =============================================================================

def parse_character_stories_dart(filepath: Path) -> dict:
    """Parse CharacterStories class from Dart file."""
    content = filepath.read_text()
    characters = {}

    # Split by character ID keys in the map
    # Pattern: 'sofia': CharacterStory(
    entries = re.split(r"'(\w+)':\s*CharacterStory\(", content)

    for i in range(1, len(entries), 2):
        char_id = entries[i]
        body = entries[i + 1] if i + 1 < len(entries) else ""

        char = {"id": char_id}

        # Extract backstory - it's a multi-line concatenated string
        backstory = _extract_dart_string(body, "backstory")
        if backstory:
            char["backstory"] = backstory

        # Extract compatibilityHint
        hint = _extract_dart_string(body, "compatibilityHint")
        if hint:
            char["compatibility_hint"] = hint

        # Extract scenarios
        char["scenarios"] = _extract_dart_scenarios(body)

        characters[char_id] = char

    return characters


def _extract_dart_string(body: str, field_name: str) -> str:
    """Extract a Dart string field value (handles multi-line concatenated strings)."""
    # Find the field
    pattern = rf"{field_name}:\s*"
    match = re.search(pattern, body)
    if not match:
        return ""

    pos = match.end()
    parts = []

    while pos < len(body):
        # Skip whitespace
        while pos < len(body) and body[pos] in ' \t\n\r':
            pos += 1

        if pos >= len(body):
            break

        # Check if this is a string literal
        if body[pos] == "'":
            # Find end of single-quoted string (handling escapes)
            end = pos + 1
            while end < len(body):
                if body[end] == '\\' and end + 1 < len(body):
                    end += 2
                    continue
                if body[end] == "'":
                    break
                end += 1
            parts.append(body[pos+1:end].replace("\\'", "'"))
            pos = end + 1
        elif body[pos] == '"':
            # Find end of double-quoted string
            end = pos + 1
            while end < len(body):
                if body[end] == '\\' and end + 1 < len(body):
                    end += 2
                    continue
                if body[end] == '"':
                    break
                end += 1
            parts.append(body[pos+1:end].replace('\\"', '"'))
            pos = end + 1
        elif body[pos] == ',':
            # End of this field
            break
        elif body[pos:pos+8] == 'scenario' or body[pos:pos+12] == 'compatibility':
            # Hit next field
            break
        else:
            pos += 1

    return "".join(parts)


def _extract_dart_scenarios(body: str) -> list:
    """Extract scenarios list from Dart CharacterStory body."""
    scenarios = []

    # Find each CharacterScenario block
    scenario_blocks = re.split(r'CharacterScenario\(', body)

    for block in scenario_blocks[1:]:
        # Find matching close paren
        depth = 1
        i = 0
        while i < len(block) and depth > 0:
            if block[i] == '(':
                depth += 1
            elif block[i] == ')':
                depth -= 1
            elif block[i] == "'" and i > 0:
                # Skip string content
                i += 1
                while i < len(block) and block[i] != "'":
                    if block[i] == '\\':
                        i += 1
                    i += 1
            i += 1

        scenario_body = block[:i-1]

        scenario = {}

        # Extract fields
        for field in ['id', 'title', 'emoji', 'description', 'openingMessage']:
            val = _extract_dart_string(scenario_body, field)
            if val:
                # Convert camelCase to snake_case for JSON
                json_key = re.sub(r'([A-Z])', r'_\1', field).lower()
                scenario[json_key] = val

        if scenario.get('id'):
            scenarios.append(scenario)

    return scenarios


def write_stories_data(char_id: str, story_data: dict, out_dir: Path, verbose: bool):
    """Write backstory and scenarios from Dart data (authoritative source)."""
    char_dir = out_dir / char_id
    char_dir.mkdir(parents=True, exist_ok=True)

    # Backstory (Dart is authoritative)
    if story_data.get("backstory"):
        fp = char_dir / "backstory.txt"
        fp.write_text(story_data["backstory"])
        if verbose:
            print(f"  Wrote {fp.relative_to(PROJECT_ROOT)} (from Dart, authoritative)")

    # Scenarios (Dart is authoritative — has emoji field that seed.sql doesn't)
    if story_data.get("scenarios"):
        fp = char_dir / "scenarios.json"
        fp.write_text(json.dumps(story_data["scenarios"], indent=2, ensure_ascii=False) + "\n")
        if verbose:
            print(f"  Wrote {fp.relative_to(PROJECT_ROOT)} (from Dart, {len(story_data['scenarios'])} scenarios)")

    # Update profile.json with compatibility_hint if it exists
    profile_path = char_dir / "profile.json"
    if profile_path.exists() and story_data.get("compatibility_hint"):
        profile = json.loads(profile_path.read_text())
        profile["compatibility_hint"] = story_data["compatibility_hint"]
        profile_path.write_text(json.dumps(profile, indent=2, ensure_ascii=False) + "\n")
        if verbose:
            print(f"  Updated compatibility_hint in {profile_path.relative_to(PROJECT_ROOT)}")


# =============================================================================
# Enrichment: merge seed.sql data into profile.json
# =============================================================================

def enrich_profile_from_seed(char_id: str, seed_data: dict, out_dir: Path, verbose: bool):
    """Add voice_style and other seed.sql fields to profile.json."""
    profile_path = out_dir / char_id / "profile.json"
    if not profile_path.exists():
        return

    profile = json.loads(profile_path.read_text())

    # Extract voice_style from seed's system_prompt or directly
    # In seed.sql, voice_style is a separate column
    # We need to re-parse it from the SQL. For now, use known values.
    voice_styles = {
        "sofia": "warm, artistic, gently philosophical",
        "maya": "enthusiastic, science-peppered, ocean metaphors",
        "lena": "quick-witted, gaming references, competitive banter",
        "nadia": "vivid storytelling, cultural references, wanderlust",
        "marcus": "smooth, musical metaphors, mentoring tone",
        "kai": "calm, thoughtful, nature and design metaphors",
    }

    if char_id in voice_styles:
        profile["voice_style"] = voice_styles[char_id]

    # Secondary colors from visual DNA
    secondary_colors = {
        "sofia": "#D4A373",
        "maya": "#008080",
        "lena": "#FFD700",
        "nadia": "#228B22",
        "marcus": "#8B4513",
        "kai": "#9333EA",
    }
    if char_id in secondary_colors:
        profile["colors"]["secondary"] = secondary_colors[char_id]

    # Pet data from v2 doc
    pet_data = {
        "sofia": {"has_pet": True, "type": "cat", "name": "Luna", "personality": "Lazy, regal, sleeps on philosophy books"},
        "maya": {"has_pet": False, "type": "", "name": "", "personality": "Wants a pet, talks about getting one"},
        "lena": {"has_pet": False, "type": "", "name": "", "personality": "Has plants instead — treats them like pets"},
        "nadia": {"has_pet": True, "type": "dog", "name": "Ghost", "personality": "Quiet husky, photogenic, travels with her"},
        "marcus": {"has_pet": True, "type": "dog", "name": "Rex", "personality": "Energetic rescue, loyal, goofy"},
        "kai": {"has_pet": True, "type": "cat", "name": "Pixel", "personality": "Curious, climbs on keyboard, walks across screens"},
    }
    if char_id in pet_data:
        profile["pet"] = pet_data[char_id]

    profile_path.write_text(json.dumps(profile, indent=2, ensure_ascii=False) + "\n")
    if verbose:
        print(f"  Enriched {profile_path.relative_to(PROJECT_ROOT)} with seed data")


# =============================================================================
# Divergence detection
# =============================================================================

def check_divergences(char_id: str, dart_story: dict, seed_data: dict, verbose: bool):
    """Flag divergences between Dart and seed.sql data."""
    divergences = []

    # Compare backstory
    dart_backstory = dart_story.get("backstory", "")
    seed_backstory = seed_data.get("backstory", "")

    if dart_backstory and seed_backstory:
        # Rough comparison — check if they share key phrases
        dart_words = set(dart_backstory.lower().split()[:20])
        seed_words = set(seed_backstory.lower().split()[:20])
        overlap = len(dart_words & seed_words) / max(len(dart_words), 1)
        if overlap < 0.3:
            divergences.append(
                f"  DIVERGENCE [{char_id}] backstory differs significantly between Dart and seed.sql"
                f"\n    Dart starts: {dart_backstory[:80]}..."
                f"\n    Seed starts: {seed_backstory[:80]}..."
                f"\n    → Using Dart version (authoritative)"
            )

    # Compare scenario counts
    dart_scenarios = len(dart_story.get("scenarios", []))
    seed_scenarios = len(seed_data.get("scenarios", []))
    if dart_scenarios != seed_scenarios:
        divergences.append(
            f"  DIVERGENCE [{char_id}] scenario count: Dart={dart_scenarios}, seed.sql={seed_scenarios}"
            f"\n    → Using Dart version (authoritative)"
        )

    return divergences


# =============================================================================
# Main
# =============================================================================

def main():
    parser = argparse.ArgumentParser(description="Extract existing character data to JSON")
    parser.add_argument(
        "--characters", nargs="+", default=["all"],
        help="Characters to extract (default: all)"
    )
    parser.add_argument(
        "--verbose", "-v", action="store_true",
        help="Print detailed output"
    )
    parser.add_argument(
        "--output", default=str(CHARACTERS_DIR),
        help=f"Output directory (default: {CHARACTERS_DIR.relative_to(PROJECT_ROOT)})"
    )
    args = parser.parse_args()

    out_dir = Path(args.output)
    verbose = args.verbose

    print("\nPersona AI — Data Extraction")
    print("=" * 55)

    # ── Step 1: Parse persona_image_gen.py ──
    image_gen_path = PROJECT_ROOT / "scripts" / "persona_image_gen.py"
    print(f"\n[1/4] Parsing {image_gen_path.relative_to(PROJECT_ROOT)}...")
    if image_gen_path.exists():
        visual_characters = parse_image_gen_characters(image_gen_path)
        print(f"  Found {len(visual_characters)} characters: {', '.join(visual_characters.keys())}")
    else:
        print("  WARNING: File not found, skipping visual DNA extraction")
        visual_characters = {}

    # ── Step 2: Parse seed.sql ──
    seed_path = PROJECT_ROOT / "supabase" / "seed.sql"
    print(f"\n[2/4] Parsing {seed_path.relative_to(PROJECT_ROOT)}...")
    if seed_path.exists():
        seed_characters = parse_seed_sql(seed_path)
        print(f"  Found {len(seed_characters)} characters: {', '.join(seed_characters.keys())}")
    else:
        print("  WARNING: File not found, skipping seed data extraction")
        seed_characters = {}

    # ── Step 3: Parse character_data.dart ──
    dart_data_path = PROJECT_ROOT / "lib" / "data" / "models" / "character_data.dart"
    print(f"\n[3/4] Parsing {dart_data_path.relative_to(PROJECT_ROOT)}...")
    if dart_data_path.exists():
        dart_characters = parse_character_data_dart(dart_data_path)
        print(f"  Found {len(dart_characters)} characters: {', '.join(dart_characters.keys())}")
    else:
        print("  WARNING: File not found, skipping profile extraction")
        dart_characters = {}

    # ── Step 4: Parse character_stories.dart ──
    stories_path = PROJECT_ROOT / "lib" / "data" / "models" / "character_stories.dart"
    print(f"\n[4/4] Parsing {stories_path.relative_to(PROJECT_ROOT)}...")
    if stories_path.exists():
        dart_stories = parse_character_stories_dart(stories_path)
        print(f"  Found {len(dart_stories)} characters: {', '.join(dart_stories.keys())}")
    else:
        print("  WARNING: File not found, skipping stories extraction")
        dart_stories = {}

    # ── Determine which characters to extract ──
    all_ids = sorted(set(
        list(visual_characters.keys()) +
        list(seed_characters.keys()) +
        list(dart_characters.keys()) +
        list(dart_stories.keys())
    ))

    if args.characters == ["all"]:
        target_ids = all_ids
    else:
        target_ids = args.characters
        for cid in target_ids:
            if cid not in all_ids:
                print(f"\n  WARNING: Character '{cid}' not found in any source")

    print(f"\n--- Extracting {len(target_ids)} characters ---")

    all_divergences = []

    for char_id in target_ids:
        print(f"\n  [{char_id}]")

        # Write visual DNA
        if char_id in visual_characters:
            write_visual_dna(char_id, visual_characters[char_id], out_dir, verbose)

        # Write profile from Dart data
        if char_id in dart_characters:
            write_profile_json(char_id, dart_characters[char_id], out_dir, verbose)

        # Write seed.sql data
        if char_id in seed_characters:
            write_seed_data(char_id, seed_characters[char_id], out_dir, verbose)

        # Write stories from Dart (authoritative for backstory + scenarios)
        if char_id in dart_stories:
            write_stories_data(char_id, dart_stories[char_id], out_dir, verbose)

        # Enrich profile with seed.sql metadata
        if char_id in seed_characters:
            enrich_profile_from_seed(char_id, seed_characters[char_id], out_dir, verbose)

        # Check divergences
        if char_id in dart_stories and char_id in seed_characters:
            divs = check_divergences(char_id, dart_stories[char_id], seed_characters[char_id], verbose)
            all_divergences.extend(divs)

    # ── Report ──
    print("\n" + "=" * 55)
    print("Extraction complete!")
    print(f"  Characters extracted: {len(target_ids)}")
    print(f"  Output directory: {out_dir}")

    if all_divergences:
        print(f"\n  Found {len(all_divergences)} divergence(s):")
        for d in all_divergences:
            print(d)
    else:
        print("  No divergences found.")

    # Summary of what was written
    print("\n  Files per character:")
    for char_id in target_ids:
        char_dir = out_dir / char_id
        if char_dir.exists():
            files = sorted(f.name for f in char_dir.rglob("*") if f.is_file())
            print(f"    {char_id}/: {', '.join(files)}")

    print()


if __name__ == "__main__":
    main()
