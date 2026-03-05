#!/usr/bin/env python3
"""
Validate character data consistency.

Checks that ALL files for a character are consistent with v2_data.json
(the source of truth for backstory, identity, canon facts).

Usage:
    python characters/scripts/validate_character.py              # validate all
    python characters/scripts/validate_character.py nadia        # validate one
    python characters/scripts/validate_character.py --fix nadia  # show what to update
"""

import json
import sys
import re
import unicodedata
from pathlib import Path

CHAR_DIR = Path(__file__).resolve().parent.parent
ERRORS = []
WARNINGS = []


def strip_accents(s):
    """Normalize accented chars: São → Sao, etc."""
    return "".join(
        c for c in unicodedata.normalize("NFD", s)
        if unicodedata.category(c) != "Mn"
    )


def text_contains(haystack, needle):
    """Check if needle is in haystack, ignoring diacritics."""
    return strip_accents(needle).lower() in strip_accents(haystack).lower()


def error(char_id, file, msg):
    ERRORS.append(f"  ERROR [{char_id}] {file}: {msg}")


def warn(char_id, file, msg):
    WARNINGS.append(f"  WARN  [{char_id}] {file}: {msg}")


def load_json(path):
    if not path.exists():
        return None
    with open(path) as f:
        return json.load(f)


def load_text(path):
    if not path.exists():
        return None
    return path.read_text().strip()


def extract_canon_keywords(v2):
    """Extract key identity terms from v2_data.json for consistency checks."""
    canon = v2.get("canon", {})
    backstory = v2.get("backstory_data", {})
    identity = v2.get("system_prompt_fragments", {}).get("identity_block", "")

    keywords = {
        "current_city": canon.get("current_city", ""),
        "origin_city": canon.get("origin_city", ""),
        "languages": canon.get("languages", []),
        "profession": canon.get("profession", ""),
    }

    # Extract key identity terms from backstory
    origin = backstory.get("origin", "")
    # Look for nationality/heritage references
    identity_terms = []
    for term in ["Russian", "American", "Japanese", "Brazilian", "French",
                  "Korean", "Indian", "British", "Mexican", "Italian",
                  "Lebanese", "Moroccan", "Chinese", "Nigerian", "Dutch",
                  "German", "Spanish", "Portuguese", "Canadian", "Australian"]:
        if term in origin or term in identity:
            identity_terms.append(term)

    keywords["identity_terms"] = identity_terms
    return keywords


def check_old_terms(char_id, filepath, content, canon):
    """Flag terms that contradict current canon."""
    current_city = canon["current_city"]
    origin_city = canon["origin_city"]

    # Known old cities that should NOT appear (unless as a travel destination)
    # This is a heuristic — flag but human reviews
    suspicious_patterns = []

    # Check for cities used as "home" or "base" that aren't the current one
    home_patterns = [
        r"(?:based in|lives? in|her (?:apartment|flat|bedroom|balcony|rooftop|kitchen) in|home in)\s+(\w[\w\s]*?)(?:\.|,|$)",
        r"(?:born in|grew up in|childhood (?:in|from))\s+(\w[\w\s]*?)(?:\.|,|$)",
    ]

    for pattern in home_patterns:
        for match in re.finditer(pattern, content, re.IGNORECASE):
            city = match.group(1).strip()
            if current_city and city.lower() != current_city.lower() and \
               origin_city and city.lower() != origin_city.lower():
                suspicious_patterns.append(f"mentions '{city}' as home/base (canon: {current_city})")

    return suspicious_patterns


def validate_character(char_id):
    char_path = CHAR_DIR / char_id
    if not char_path.is_dir():
        error(char_id, "", f"Directory not found: {char_path}")
        return

    # Source of truth
    v2 = load_json(char_path / "v2_data.json")
    if not v2:
        error(char_id, "v2_data.json", "Missing v2_data.json — source of truth")
        return

    profile = load_json(char_path / "profile.json")
    canon = extract_canon_keywords(v2)
    backstory_data = v2.get("backstory_data", {})
    v2_backstory_text = backstory_data.get("backstory_text", "")

    # --- 1. Check backstory_seed.txt ---
    backstory_seed = load_text(char_path / "backstory_seed.txt")
    if backstory_seed:
        if canon["origin_city"] and not text_contains(backstory_seed, canon["origin_city"]):
            error(char_id, "backstory_seed.txt",
                  f"Missing origin_city '{canon['origin_city']}' — may have old backstory")
        if canon["current_city"] and not text_contains(backstory_seed, canon["current_city"]):
            warn(char_id, "backstory_seed.txt",
                 f"Missing current_city '{canon['current_city']}'")
        flags = check_old_terms(char_id, "backstory_seed.txt", backstory_seed, canon)
        for f in flags:
            warn(char_id, "backstory_seed.txt", f)

    # --- 2. Check backstory.txt ---
    backstory_txt = load_text(char_path / "backstory.txt")
    if backstory_txt:
        if canon["origin_city"] and not text_contains(backstory_txt, canon["origin_city"]):
            error(char_id, "backstory.txt",
                  f"Missing origin_city '{canon['origin_city']}' — may have old backstory")
        if canon["current_city"] and not text_contains(backstory_txt, canon["current_city"]):
            warn(char_id, "backstory.txt",
                 f"Missing current_city '{canon['current_city']}'")

    # --- 3. Check scenarios_seed.json ---
    scenarios = load_json(char_path / "scenarios_seed.json")
    if scenarios:
        for s in scenarios:
            msg = s.get("opening_message", "")
            for term in canon.get("identity_terms", []):
                # Only flag if contradicting — e.g. old nationality reference
                pass
            flags = check_old_terms(char_id, "scenarios_seed.json", msg, canon)
            for f in flags:
                warn(char_id, f"scenarios_seed.json ({s.get('id', '?')})", f)

    # --- 4. Check milestones ---
    milestones_dir = char_path / "milestones"
    if milestones_dir.is_dir():
        for ms_file in milestones_dir.glob("*.json"):
            ms_data = load_json(ms_file)
            if not ms_data:
                continue
            ms_text = json.dumps(ms_data)

            # Check for contradicting identity terms
            v2_identity = canon.get("identity_terms", [])
            # Known wrong terms — anything NOT in v2 identity
            all_nationalities = ["Lebanese", "Moroccan", "French-Canadian",
                                 "Taiwanese", "Filipino"]
            for nat in all_nationalities:
                if nat in ms_text and nat not in v2_identity:
                    error(char_id, ms_file.name,
                          f"Contains '{nat}' but v2_data identity terms are {v2_identity}")

    # --- 5. Check gallery_manifest.json ---
    gallery = load_json(char_path / "gallery_manifest.json")
    if gallery:
        gallery_text = json.dumps(gallery)
        flags = check_old_terms(char_id, "gallery_manifest.json", gallery_text, canon)
        for f in flags:
            warn(char_id, "gallery_manifest.json", f)

    # --- 6. Check visual_dna.json ---
    visual = load_json(char_path / "visual_dna.json")
    if visual:
        # Check age matches
        v2_age = profile.get("age") if profile else None
        visual_age = visual.get("age")
        if v2_age and visual_age and v2_age != visual_age:
            error(char_id, "visual_dna.json",
                  f"age={visual_age} but profile.json has age={v2_age}")

        # Check ethnicity/heritage
        ethnicity = visual.get("ethnicity", "")
        for term in canon.get("identity_terms", []):
            if term.lower() not in ethnicity.lower():
                warn(char_id, "visual_dna.json",
                     f"ethnicity '{ethnicity}' may not match identity terms {canon['identity_terms']}")
                break

    # --- 7. Check text/level_hints.json ---
    hints = load_json(char_path / "text" / "level_hints.json")
    if hints:
        hints_text = json.dumps(hints)
        flags = check_old_terms(char_id, "text/level_hints.json", hints_text, canon)
        for f in flags:
            warn(char_id, "text/level_hints.json", f)

    # --- 8. Cross-check profile.json vs v2_data.json ---
    if profile:
        v2_canon = v2.get("canon", {})
        if profile.get("occupation") and v2_canon.get("profession"):
            # Just check they're not wildly different
            pass

        # Check pet consistency
        v2_pet = v2.get("life_details", {}).get("pet")
        profile_pet = profile.get("pet", {})
        if profile_pet and profile_pet.get("has_pet"):
            pet_name = profile_pet.get("name", "")
            if v2_pet is None:
                warn(char_id, "profile.json vs v2_data.json",
                     f"profile.json has pet '{pet_name}' but v2_data.json pet is null")

    print(f"  [{char_id}] checked")


def list_all_files(char_id):
    """List all files that need updating when changing a character's backstory."""
    char_path = CHAR_DIR / char_id
    files = []
    expected = [
        "v2_data.json",
        "profile.json",
        "backstory.txt",
        "backstory_seed.txt",
        "scenarios_seed.json",
        "visual_dna.json",
        "gallery_manifest.json",
        "text/level_hints.json",
        "milestones/friendship.json",
        "milestones/flirt.json",
        "milestones/legacy_flat.json",
    ]
    print(f"\n  Files to update when changing {char_id}'s backstory:\n")
    for f in expected:
        path = char_path / f
        status = "EXISTS" if path.exists() else "MISSING"
        print(f"    {'[x]' if path.exists() else '[ ]'} {f}")
    print()


def main():
    args = sys.argv[1:]
    fix_mode = "--fix" in args
    args = [a for a in args if a != "--fix"]

    # Get character list
    if args:
        char_ids = args
    else:
        char_ids = sorted([
            d.name for d in CHAR_DIR.iterdir()
            if d.is_dir() and not d.name.startswith("_")
            and d.name not in ("scripts", "output")
            and (d / "v2_data.json").exists()
        ])

    print(f"\nValidating {len(char_ids)} character(s)...\n")

    if fix_mode and len(char_ids) == 1:
        list_all_files(char_ids[0])

    for cid in char_ids:
        validate_character(cid)

    print()
    if ERRORS:
        print(f"ERRORS ({len(ERRORS)}):")
        for e in ERRORS:
            print(e)
    if WARNINGS:
        print(f"\nWARNINGS ({len(WARNINGS)}):")
        for w in WARNINGS:
            print(w)
    if not ERRORS and not WARNINGS:
        print("All checks passed!")

    print()
    return 1 if ERRORS else 0


if __name__ == "__main__":
    sys.exit(main())
