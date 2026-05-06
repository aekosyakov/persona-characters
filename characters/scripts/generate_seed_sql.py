#!/usr/bin/env python3
"""Generate supabase/seed.sql from character JSON/text files.

Reads character data from characters/{id}/ directories and produces
an idempotent SQL seed file for the Supabase characters table.
Uses ON CONFLICT (id) DO UPDATE SET to upsert characters.

Input files per character:
  profile.json         - Character metadata (required)
  system_prompt.txt    - Full LLM system prompt (or auto-composed from v2_data.json)
  v2_data.json         - V2 structured data (personality, dna, system_prompt_fragments, etc.)
  backstory.txt        - Character backstory (plain text)
  scenarios.json       - Array of scenario objects
  knowledge_facts.json - Array of {category, fact} objects
  milestones/*.json    - Per-path milestone files

Characters need profile.json + (system_prompt.txt OR v2_data.json) to be included.

Usage:
  python scripts/generate_seed_sql.py [--output PATH] [--characters CHAR...]
"""

import argparse
import json
import os
import sys
from pathlib import Path

# Project root (parent of scripts/)
PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent
CHARACTERS_DIR = PROJECT_ROOT / "characters"

# Load .env for SUPABASE_URL
try:
    from dotenv import load_dotenv
    for _d in [PROJECT_ROOT, Path.cwd()]:
        _env = _d / ".env"
        if _env.exists():
            load_dotenv(_env)
except ImportError:
    pass

SUPABASE_URL = os.environ.get("SUPABASE_URL", "")
DEFAULT_OUTPUT = PROJECT_ROOT / "supabase" / "seed.sql"

# ---------------------------------------------------------------------------
# Name remapping: local file/JSON names → DB column values
#
# Local files use "flirt" and "friendship", but the DB/Flutter app expects
# different names depending on context:
#
#   Context                          Local name    DB value
#   ───────────────────────────────  ──────────    ────────
#   milestone keys                   flirt         romantic
#   milestone keys                   friendship    friend
#   relationship_blocks (SPF)        flirt         romantic
#
# Gallery manifest is stored as-is in unified format ({"gallery": {...}}).
# available_relationship_types is now ARRAY['friend'] only.
#
# All remapping logic references this dict so there is one source of truth.
# ---------------------------------------------------------------------------
NAME_REMAP = {
    # milestone file name → DB milestone key
    # TODO: clean up when edge functions switch to reading by mode name
    "milestone_file_to_db": {"flirt": "romantic", "friendship": "friend"},
    # relationship_blocks key in system_prompt_fragments → DB key
    # TODO: clean up when edge functions switch to reading by mode name
    "relationship_block_to_db": {"flirt": "romantic"},
}


# Occupation labels for header comments
OCCUPATION_MAP = {
    "sofia": "Art Therapy Student",
    "maya": "Marine Biologist",
    "lena": "Indie Game Developer",
    "nadia": "Travel Journalist",
    "marcus": "Jazz Musician & Music Teacher",
    "kai": "Sustainable Architecture Student",
}


def sql_escape(s: str) -> str:
    """Escape a string for use inside SQL single quotes.

    Doubles single quotes. Does NOT add surrounding quotes.
    """
    return s.replace("'", "''")


def needs_e_prefix(s: str) -> bool:
    """Check if a string needs E'...' syntax (contains backslash escapes like \\n)."""
    return "\n" in s or "\\" in s


def sql_string(s: str) -> str:
    """Wrap a string as a SQL literal, using E'...' if it contains newlines/backslashes."""
    escaped = sql_escape(s)
    if needs_e_prefix(s):
        # Convert literal newlines to \n for E'' strings
        escaped = escaped.replace("\n", "\\n")
        return f"E'{escaped}'"
    return f"'{escaped}'"


def sql_array(items: list[str]) -> str:
    """Format a list of strings as a SQL ARRAY['a', 'b'] literal."""
    inner = ", ".join(f"'{sql_escape(item)}'" for item in items)
    return f"ARRAY[{inner}]"


def format_json_for_sql(obj) -> str:
    """Format a JSON object as a pretty-printed SQL string with ::jsonb cast.

    Uses regular '...'::jsonb quoting with doubled single quotes inside.
    Matches the existing seed.sql indentation style: 4 spaces for array items,
    6 for object fields (original was hand-formatted with this pattern).
    """
    json_str = json.dumps(obj, indent=2, ensure_ascii=False)
    # Reindent to match original seed.sql: add 2 extra spaces to all lines
    # except the first (the opening bracket). This gives:
    #   [ (0 indent)
    #       { (4 indent = 2 base + 2 JSON)
    #         "key" (6 indent = 2 base + 4 JSON)
    result_lines = []
    for i, line in enumerate(json_str.split("\n")):
        if i == 0:
            result_lines.append(line)
        else:
            result_lines.append("  " + line)
    json_str = "\n".join(result_lines)
    escaped = sql_escape(json_str)
    return f"'{escaped}'::jsonb"


def read_text_file(path: Path) -> str:
    """Read a text file, stripping trailing whitespace."""
    return path.read_text(encoding="utf-8").rstrip()


def read_json_file(path: Path):
    """Read and parse a JSON file."""
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def _compose_system_prompt_from_v2(v2_data: dict, knowledge_facts: list[dict]) -> str:
    """Assemble a monolithic system_prompt from V2 fragments + knowledge facts."""
    spf = v2_data["system_prompt_fragments"]
    personality = v2_data.get("personality", {})
    life = v2_data.get("life_details", {})
    backstory = v2_data.get("backstory_data", {})

    sections = []
    sections.append(f"# Identity\n{spf['identity_block']}")

    backstory_text = backstory.get("backstory_text", "")
    if backstory_text:
        sections.append(f"# Backstory\n{backstory_text}")

    sections.append(f"# Communication Style\n{spf['communication_block']}")

    if personality:
        traits = personality.get("core_traits", [])
        if traits:
            sections.append(f"# Core Traits\n{', '.join(traits)}")
        contradictions = personality.get("contradictions", [])
        if contradictions:
            sections.append(f"# Contradictions\n" + "\n".join(f"- {c}" for c in contradictions))
        verbal_tics = personality.get("verbal_tics", [])
        if verbal_tics:
            sections.append(f"# Verbal Tics & Catchphrases\n" + "\n".join(f"- {v}" for v in verbal_tics))

    sections.append(f"# Emotional Profile\n{spf['emotional_block']}")

    if life:
        details = []
        for key in ["favorite_sport", "comfort_food", "morning_or_night", "music_taste",
                     "random_hobby", "random_fear", "daily_routine_quirk"]:
            if key in life:
                details.append(f"- {key.replace('_', ' ').title()}: {life[key]}")
        if life.get("pet"):
            pet = life["pet"]
            details.append(f"- Pet: {pet.get('name', 'unknown')} the {pet.get('breed', pet.get('species', 'pet'))} — {pet.get('personality', '')}")
        if details:
            sections.append(f"# Life Details\n" + "\n".join(details))

    if knowledge_facts:
        sections.append(f"# Knowledge & Facts\n" + "\n".join(f"- {f['fact']}" for f in knowledge_facts))

    rb = spf.get("relationship_blocks", {})
    if rb:
        rb_lines = []
        for rtype in ["flirt", "friend"]:
            if rtype in rb:
                rb_lines.append(f"## {rtype.title()} Path\n{rb[rtype]}")
        if rb_lines:
            sections.append(f"# Relationship Dynamics\n" + "\n\n".join(rb_lines))

    return "\n\n".join(sections)


def load_character(char_id: str) -> dict | None:
    """Load all data for a single character.

    Returns None if the character doesn't have profile.json,
    or lacks both system_prompt.txt and v2_data.json.
    """
    char_dir = CHARACTERS_DIR / char_id

    profile_path = char_dir / "profile.json"
    if not profile_path.exists():
        return None

    system_prompt_path = char_dir / "system_prompt.txt"
    v2_data_path = char_dir / "v2_data.json"

    # Need at least one of system_prompt.txt or v2_data.json
    if not system_prompt_path.exists() and not v2_data_path.exists():
        return None

    profile = read_json_file(profile_path)

    # Load V2 data (optional)
    v2_data = read_json_file(v2_data_path) if v2_data_path.exists() else None

    # Load knowledge facts
    knowledge_path = char_dir / "knowledge_facts.json"
    knowledge_facts = read_json_file(knowledge_path) if knowledge_path.exists() else []

    # System prompt: prefer file, then compose from V2 fragments
    if system_prompt_path.exists():
        system_prompt = read_text_file(system_prompt_path)
    elif v2_data:
        system_prompt = _compose_system_prompt_from_v2(v2_data, knowledge_facts)
    else:
        system_prompt = ""

    # Backstory: prefer backstory_seed.txt > backstory.txt > v2_data backstory_text
    backstory_path = char_dir / "backstory.txt"
    backstory_seed_path = char_dir / "backstory_seed.txt"
    if backstory_seed_path.exists():
        backstory = read_text_file(backstory_seed_path)
    elif backstory_path.exists():
        backstory = read_text_file(backstory_path)
    elif v2_data and "backstory_data" in v2_data:
        backstory = v2_data["backstory_data"].get("backstory_text", "")
    else:
        backstory = ""

    # Scenarios: prefer scenarios_seed.json > scenarios.json
    scenarios_path = char_dir / "scenarios.json"
    scenarios_seed_path = char_dir / "scenarios_seed.json"
    if scenarios_seed_path.exists():
        scenarios_raw = read_json_file(scenarios_seed_path)
    elif scenarios_path.exists():
        scenarios_raw = read_json_file(scenarios_path)
    else:
        scenarios_raw = []
    # Strip emoji field from scenarios (not used in seed.sql)
    scenarios = []
    for s in scenarios_raw:
        scenarios.append({k: v for k, v in s.items() if k != "emoji"})

    # Load milestones from per-path files
    milestones = {}
    milestones_dir = char_dir / "milestones"
    for path_name in ("flirt", "friendship"):
        milestone_file = milestones_dir / f"{path_name}.json"
        if milestone_file.exists():
            data = read_json_file(milestone_file)
            db_key = NAME_REMAP["milestone_file_to_db"][path_name]
            if isinstance(data, dict) and "milestones" in data:
                milestones[db_key] = data["milestones"]
            elif isinstance(data, list):
                milestones[db_key] = data
            else:
                print(f"Warning: unexpected milestones format in {milestone_file}", file=sys.stderr)

    # Load gallery manifest (optional)
    gallery_path = char_dir / "gallery_manifest.json"
    gallery_manifest = read_json_file(gallery_path) if gallery_path.exists() else None

    # Load level hints (optional)
    level_hints_path = char_dir / "text" / "level_hints.json"
    level_hints = read_json_file(level_hints_path) if level_hints_path.exists() else None

    # Load secrets (optional)
    secrets_path = char_dir / "text" / "secrets.json"
    secrets = read_json_file(secrets_path) if secrets_path.exists() else None

    # Load taste profile (optional)
    taste_path = char_dir / "taste_profile.json"
    taste_profile = read_json_file(taste_path) if taste_path.exists() else None

    # Load translations (optional) — e.g. translations/ru.json
    translations_dir = char_dir / "translations"
    translations = {}
    if translations_dir.is_dir():
        for tf in sorted(translations_dir.iterdir()):
            if tf.suffix == ".json" and not tf.stem.endswith("_source"):
                lang = tf.stem  # e.g. "ru"
                translations[lang] = read_json_file(tf)

    return {
        "id": char_id,
        "profile": profile,
        "system_prompt": system_prompt,
        "backstory": backstory,
        "scenarios": scenarios,
        "knowledge_facts": knowledge_facts,
        "milestones": milestones,
        "gallery_manifest": gallery_manifest,
        "level_hints": level_hints,
        "secrets": secrets,
        "v2_data": v2_data,
        "taste_profile": taste_profile,
        "translations": translations,
    }


def _load_character_order():
    """Load character_order.json to get sort_order for each character."""
    order_file = CHARACTERS_DIR / "_shared" / "character_order.json"
    if order_file.is_file():
        return read_json_file(order_file)
    return []


# V1 columns (always present)
_V1_COLUMNS = [
    "id", "name", "age", "occupation", "tagline", "compatibility_hint", "voice_style",
    "backstory", "system_prompt", "tags", "content_rating", "gender", "color_primary",
    "scenarios", "milestones", "knowledge_facts", "gallery_manifest",
]

# V2 columns (NULL for characters without v2_data.json)
_V2_COLUMNS = [
    "character_type", "sort_order", "available_relationship_types",
    "personality", "dna", "backstory_data", "life_details",
    "emotional_profile", "knowledge", "system_prompt_fragments", "visual_identity",
    "canon", "domains_of_comfort",
]

# V3 columns (from profile.json)
_V3_COLUMNS = [
    "is_featured", "is_character_of_week", "quote", "category", "scene", "display_order", "intent_tags",
    "level_hints", "visible", "img_landscape", "translations",
]

# V4 columns (from taste_profile.json — profile card redesign)
_V4_COLUMNS = [
    "bio_short", "interests", "favorites", "personality_traits", "accent_color", "chip_palette",
]

# V5 columns (from profile.json — home redesign)
_V5_COLUMNS = [
    "cta_text", "mood_categories",
]

# V6 columns
_V6_COLUMNS = [
    "personality_type",
]

_ALL_COLUMNS = _V1_COLUMNS + _V2_COLUMNS + _V3_COLUMNS + _V4_COLUMNS + _V5_COLUMNS + _V6_COLUMNS


def generate_character_sql(char_data: dict, char_order: list[str]) -> str:
    """Generate the INSERT ... ON CONFLICT DO UPDATE statement for a single character."""
    profile = char_data["profile"]
    char_id = char_data["id"]
    v2 = char_data.get("v2_data")

    # Get occupation for header comment (from profile or fallback map)
    occupation = profile.get("occupation", OCCUPATION_MAP.get(char_id, "Unknown"))

    lines = []

    # Header comment
    lines.append("-- =============================================================================")
    lines.append(f"-- {char_id.upper()} -- {occupation}")
    lines.append("-- =============================================================================")

    # INSERT INTO — all columns
    col_str = ",\n  ".join(_ALL_COLUMNS)
    lines.append(f"INSERT INTO public.characters (\n  {col_str}\n) VALUES (")

    # ── V1 values ──
    values = []
    values.append(f"  '{sql_escape(char_id)}'")
    values.append(f"  '{sql_escape(profile['name'])}'")
    values.append(f"  {profile['age']}")
    values.append(f"  '{sql_escape(occupation)}'")
    values.append(f"  {sql_string(profile['tagline'])}")
    values.append(f"  '{sql_escape(profile.get('compatibility_hint', ''))}'")
    values.append(f"  '{sql_escape(profile.get('voice_style', ''))}'")

    # Backstory
    values.append(f"  '{sql_escape(char_data['backstory'])}'")

    # System prompt - E'' string (may contain \n)
    values.append(f"  {sql_string(char_data['system_prompt'])}")

    # Tags
    tags = profile.get("tags", [])
    values.append(f"  {sql_array(tags)}")

    # Content rating
    values.append("  'sfw'")

    # Gender
    values.append(f"  '{sql_escape(profile['gender'])}'")

    # Color primary
    color_primary = profile.get("colors", {}).get("primary", "#7C3AED")
    values.append(f"  '{sql_escape(color_primary)}'")

    # Scenarios (jsonb)
    values.append(f"  {format_json_for_sql(char_data['scenarios'])}")

    # Milestones (jsonb)
    milestones = char_data["milestones"]
    if milestones:
        values.append(f"  {format_json_for_sql(milestones)}")
    else:
        values.append("  '[]'::jsonb")

    # Knowledge facts (jsonb)
    values.append(f"  {format_json_for_sql(char_data['knowledge_facts'])}")

    # Gallery manifest (jsonb) — convert flat format to tiered for client compatibility
    gallery_manifest = char_data.get("gallery_manifest")
    if gallery_manifest:
        # If flat format {"images": [...]}, convert to {"gallery": {"tier1": {"images": [...]}}}
        if "images" in gallery_manifest and "gallery" not in gallery_manifest:
            db_manifest = {"gallery": {"tier1": {"unlock_level": 1, "images": gallery_manifest["images"]}}}
        else:
            db_manifest = gallery_manifest
        values.append(f"  {format_json_for_sql(db_manifest)}")
    else:
        values.append("  NULL")

    # ── V2 values ──
    if v2:
        values.append(f"  '{sql_escape(v2.get('character_type', 'modern_realistic'))}'")  # character_type
        sort_idx = char_order.index(char_id) + 1 if char_id in char_order else 0
        values.append(f"  {sort_idx}")  # sort_order
        values.append("  ARRAY['friend']")  # available_relationship_types

        for col in ["personality", "dna", "backstory_data", "life_details",
                     "emotional_profile"]:
            if col in v2:
                values.append(f"  {format_json_for_sql(v2[col])}")
            else:
                values.append("  NULL")

        # knowledge — from v2_data or knowledge_facts
        if "knowledge" in v2:
            values.append(f"  {format_json_for_sql(v2['knowledge'])}")
        elif char_data["knowledge_facts"]:
            values.append(f"  {format_json_for_sql(char_data['knowledge_facts'])}")
        else:
            values.append("  '[]'::jsonb")

        # system_prompt_fragments — remap relationship_blocks keys for app
        if "system_prompt_fragments" in v2:
            spf = json.loads(json.dumps(v2["system_prompt_fragments"]))  # deep copy
            rb = spf.get("relationship_blocks", {})
            for local_key, db_key in NAME_REMAP["relationship_block_to_db"].items():
                if local_key in rb:
                    rb[db_key] = rb.pop(local_key)
            values.append(f"  {format_json_for_sql(spf)}")
        else:
            values.append("  NULL")

        if "visual_identity" in v2:
            values.append(f"  {format_json_for_sql(v2['visual_identity'])}")
        else:
            values.append("  NULL")

        # canon (jsonb)
        if "canon" in v2:
            values.append(f"  {format_json_for_sql(v2['canon'])}")
        else:
            values.append("  NULL")

        # domains_of_comfort (jsonb)
        if "domains_of_comfort" in v2:
            values.append(f"  {format_json_for_sql(v2['domains_of_comfort'])}")
        else:
            values.append("  '[]'::jsonb")
    else:
        # V2 columns all NULL for characters without v2_data.json
        values.append("  'modern_realistic'")  # character_type
        sort_idx = char_order.index(char_id) + 1 if char_id in char_order else 0
        values.append(f"  {sort_idx}")  # sort_order
        values.append("  ARRAY['friend']")  # available_relationship_types
        for _ in range(8):  # personality through visual_identity
            values.append("  NULL")
        values.append("  NULL")  # canon
        values.append("  '[]'::jsonb")  # domains_of_comfort

    # ── V3 values ──
    is_featured = profile.get("is_featured", False)
    values.append(f"  {'true' if is_featured else 'false'}")  # is_featured
    is_cotw = profile.get("is_character_of_week", False)
    values.append(f"  {'true' if is_cotw else 'false'}")  # is_character_of_week
    quote = profile.get("quote", profile.get("tagline", ""))
    values.append(f"  {sql_string(quote)}")  # quote

    # category — TEXT[] from profile.categories
    categories = profile.get("categories", [])
    if categories:
        cat_inner = ", ".join(f"'{sql_escape(c)}'" for c in categories)
        values.append(f"  ARRAY[{cat_inner}]")
    else:
        values.append("  '{}'")

    values.append(f"  {sql_string(profile.get('scene', ''))}")  # scene
    sort_idx = char_order.index(char_id) + 1 if char_id in char_order else 0
    values.append(f"  {sort_idx}")  # display_order

    # intent_tags — TEXT[] from profile.intent_tags
    intent_tags = profile.get("intent_tags", [])
    if intent_tags:
        values.append(f"  {sql_array(intent_tags)}")
    else:
        values.append("  '{}'")  # empty array

    # level_hints (jsonb)
    level_hints = char_data.get("level_hints")
    if level_hints:
        values.append(f"  {format_json_for_sql(level_hints)}")
    else:
        values.append("  '{}'::jsonb")

    # visible (boolean) — hidden characters excluded from client feed
    visible = profile.get("visible", True)
    values.append(f"  {'true' if visible else 'false'}")

    # img_landscape — CDN URL for featured card image (only if featured.jpg exists)
    featured_img = CHARACTERS_DIR / char_id / "images" / "special" / "featured.jpg"
    if featured_img.exists() and SUPABASE_URL:
        url = f"{SUPABASE_URL}/storage/v1/object/public/character-images/{char_id}/featured.jpg"
        values.append(f"  {sql_string(url)}")
    else:
        values.append("  NULL")

    # translations (jsonb) — per-language translations of user-facing content
    translations = char_data.get("translations", {})
    if translations:
        values.append(f"  {format_json_for_sql(translations)}")
    else:
        values.append("  '{}'::jsonb")

    # ── V4 values (taste profile) ──
    taste = char_data.get("taste_profile")
    if taste:
        values.append(f"  {sql_string(taste.get('bio_short', ''))}")  # bio_short
        values.append(f"  {format_json_for_sql(taste.get('interests', []))}")  # interests
        values.append(f"  {format_json_for_sql(taste.get('favorites', {}))}")  # favorites
        values.append(f"  {format_json_for_sql(taste.get('personality_traits', []))}")  # personality_traits
        accent = taste.get("accent_color", "")
        values.append(f"  {sql_string(accent) if accent else 'NULL'}")  # accent_color
        values.append(f"  {format_json_for_sql(taste.get('chip_palette', []))}")  # chip_palette
    else:
        values.append("  NULL")  # bio_short
        values.append("  '[]'::jsonb")  # interests
        values.append("  '{}'::jsonb")  # favorites
        values.append("  '[]'::jsonb")  # personality_traits
        values.append("  NULL")  # accent_color
        values.append("  '[]'::jsonb")  # chip_palette

    # ── V5 values (home redesign — from profile.json) ──
    cta_text = profile.get("cta_text", "")
    values.append(f"  {sql_string(cta_text) if cta_text else 'NULL'}")  # cta_text

    mood_categories = profile.get("mood_categories", [])
    if mood_categories:
        values.append(f"  {sql_array(mood_categories)}")  # mood_categories
    else:
        values.append("  '{}'")  # mood_categories

    # --- V6: personality_type (derived from communication_block) ---
    personality_type = profile.get("personality_type", "")
    if not personality_type and v2:
        # Extract from communication_block "Personality type: X —"
        comm = (v2.get("system_prompt_fragments") or {}).get("communication_block", "")
        import re
        m = re.search(r'Personality type:\s*(\w+)', comm)
        if m:
            personality_type = m.group(1).lower()
    values.append(f"  {sql_string(personality_type) if personality_type else 'NULL'}")  # personality_type

    lines.append(",\n".join(values))

    # ON CONFLICT — update all columns except id
    update_cols = [c for c in _ALL_COLUMNS if c != "id"]
    update_set = ",\n  ".join(f"{c} = EXCLUDED.{c}" for c in update_cols)
    lines.append(f") ON CONFLICT (id) DO UPDATE SET\n  {update_set};")

    return "\n".join(lines)


def generate_secrets_sql(char_data: dict) -> str:
    """Generate INSERT ... ON CONFLICT statements for character_secrets."""
    secrets = char_data.get("secrets")
    if not secrets:
        return ""

    char_id = char_data["id"]
    translations = char_data.get("translations", {})

    # Build per-secret translations: { "ru": { "depth_label": "...", "content": "..." } }
    secret_translations = {}
    for lang, t_data in translations.items():
        t_secrets = t_data.get("secrets", [])
        for ts in t_secrets:
            sn = ts.get("secret_number")
            if sn is not None:
                if sn not in secret_translations:
                    secret_translations[sn] = {}
                secret_translations[sn][lang] = {
                    k: v for k, v in ts.items() if k in ("depth_label", "content")
                }

    lines = []
    lines.append(f"\n-- Secrets for {char_id}")

    for s in secrets:
        content = sql_escape(s["content"])
        depth_label = sql_escape(s["depth_label"])
        sn = s["secret_number"]
        st = secret_translations.get(sn, {})
        translations_sql = format_json_for_sql(st) if st else "'{}'::jsonb"
        lines.append(
            f"INSERT INTO public.character_secrets "
            f"(character_id, secret_number, unlock_level, depth_label, content, translations)\n"
            f"VALUES ('{char_id}', {sn}, {s['unlock_level']}, "
            f"'{depth_label}', '{content}', {translations_sql})\n"
            f"ON CONFLICT (character_id, secret_number) DO UPDATE SET\n"
            f"  unlock_level = EXCLUDED.unlock_level,\n"
            f"  depth_label = EXCLUDED.depth_label,\n"
            f"  content = EXCLUDED.content,\n"
            f"  translations = EXCLUDED.translations;"
        )

    return "\n".join(lines)


def emit_rewards_catalog(out) -> None:
    """Emit INSERTs for the universal rewards_catalog table.

    Source: characters/_shared/rewards_catalog.json
    DB table: public.rewards_catalog
    Idempotent via ON CONFLICT (id) DO UPDATE.
    Trailing DELETE removes catalog rows no longer in the JSON.
    """
    catalog_path = CHARACTERS_DIR / "_shared" / "rewards_catalog.json"
    rows = read_json_file(catalog_path)

    out.append("\n-- =============================================================================")
    out.append("-- REWARDS CATALOG (universal source of truth)")
    out.append("-- =============================================================================")
    out.append(
        "INSERT INTO public.rewards_catalog "
        "(id, level, tier_required, category, type, payload, flavor_key, display_order, personality_tags, accent_color)\nVALUES"
    )

    value_clauses = []
    for r in rows:
        payload_json = json.dumps(r["payload"], ensure_ascii=False)
        tags = r.get("personality_tags")
        if tags:
            tags_literal = (
                "ARRAY["
                + ", ".join(sql_string(t) for t in tags)
                + "]::text[]"
            )
        else:
            tags_literal = "NULL"
        accent = r.get("accent_color")
        accent_literal = sql_string(accent) if accent else "NULL"
        clause = (
            f"  ({sql_string(r['id'])}, {r['level']}, {sql_string(r['tier_required'])}, "
            f"{sql_string(r['category'])}, {sql_string(r['type'])}, "
            f"{sql_string(payload_json)}::jsonb, {sql_string(r['flavor_key'])}, "
            f"{r['display_order']}, {tags_literal}, {accent_literal})"
        )
        value_clauses.append(clause)

    out.append(",\n".join(value_clauses))
    out.append("ON CONFLICT (id) DO UPDATE SET")
    out.append("  level = EXCLUDED.level,")
    out.append("  tier_required = EXCLUDED.tier_required,")
    out.append("  category = EXCLUDED.category,")
    out.append("  type = EXCLUDED.type,")
    out.append("  payload = EXCLUDED.payload,")
    out.append("  flavor_key = EXCLUDED.flavor_key,")
    out.append("  display_order = EXCLUDED.display_order,")
    out.append("  personality_tags = EXCLUDED.personality_tags,")
    out.append("  accent_color = COALESCE(EXCLUDED.accent_color, public.rewards_catalog.accent_color);")

    # Trailing DELETE: remove rows no longer in the JSON.
    valid_ids = ", ".join(sql_string(r["id"]) for r in rows)
    out.append(f"\nDELETE FROM public.rewards_catalog WHERE id NOT IN ({valid_ids});")


def emit_character_rewards_flavor(out) -> None:
    """Emit INSERTs for per-character flavor.

    Sources:
      - characters/_shared/rewards_default_flavor.json (fallback)
      - characters/<id>/rewards_flavor.json (per-character overrides)
    DB table: public.character_rewards_flavor
    Each (character_id, flavor_key) row is the merged result —
    per-character overrides default key-by-key.
    """
    default_path = CHARACTERS_DIR / "_shared" / "rewards_default_flavor.json"
    catalog_path = CHARACTERS_DIR / "_shared" / "rewards_catalog.json"

    default = read_json_file(default_path)
    catalog = read_json_file(catalog_path)

    flavor_keys = [r["flavor_key"] for r in catalog]

    # Discover characters with profile.json (skip _shared, scripts, output, etc.)
    character_ids = []
    for entry in sorted(CHARACTERS_DIR.iterdir()):
        if entry.name.startswith("_") or entry.name in ("scripts", "output"):
            continue
        if not entry.is_dir():
            continue
        if not (entry / "profile.json").exists():
            continue
        character_ids.append(entry.name)

    out.append("\n-- =============================================================================")
    out.append("-- CHARACTER REWARDS FLAVOR (per-character × flavor_key matrix)")
    out.append("-- =============================================================================")
    out.append(
        "INSERT INTO public.character_rewards_flavor (character_id, flavor_key, flavor)\nVALUES"
    )

    value_clauses = []
    for char_id in character_ids:
        char_flavor_path = CHARACTERS_DIR / char_id / "rewards_flavor.json"
        per_char = read_json_file(char_flavor_path) if char_flavor_path.exists() else {}

        for flavor_key in flavor_keys:
            # Merge per-character over default for this flavor_key.
            merged = dict(default.get(flavor_key, {}))
            merged.update(per_char.get(flavor_key, {}))
            if not merged:
                # Default should always cover every flavor_key (Task 5 validator).
                continue
            flavor_json = json.dumps(merged, ensure_ascii=False)
            clause = (
                f"  ({sql_string(char_id)}, {sql_string(flavor_key)}, "
                f"{sql_string(flavor_json)}::jsonb)"
            )
            value_clauses.append(clause)

    out.append(",\n".join(value_clauses))
    out.append("ON CONFLICT (character_id, flavor_key) DO UPDATE SET")
    out.append("  flavor = EXCLUDED.flavor;")


def emit_character_photo_chip_flavor(out) -> None:
    """Emit INSERTs for per-character photo chip flavor.

    Source: characters/<id>/photo_chip_flavor.json
    DB table: public.character_photo_chip_flavor (migration 00150).
    UGC characters typically lack the file — skipped silently.
    Idempotent via ON CONFLICT (character_id, chip_id) DO UPDATE.
    """
    # Discover characters with profile.json (same filter as emit_character_rewards_flavor).
    character_ids = []
    for entry in sorted(CHARACTERS_DIR.iterdir()):
        if entry.name.startswith("_") or entry.name in ("scripts", "output"):
            continue
        if not entry.is_dir():
            continue
        if not (entry / "profile.json").exists():
            continue
        character_ids.append(entry.name)

    value_clauses = []
    for char_id in character_ids:
        flavor_path = CHARACTERS_DIR / char_id / "photo_chip_flavor.json"
        if not flavor_path.exists():
            continue  # UGC chars and chars not yet generated
        flavor = read_json_file(flavor_path)
        for chip_id, chip_data in flavor.items():
            label = chip_data.get("label", "")
            user_message = chip_data.get("user_message")
            scene_hints = chip_data.get("scene_hints") or []

            # scene_hints is a Postgres text[] — build an array literal.
            hints_sql = "ARRAY[" + ", ".join(sql_string(h) for h in scene_hints) + "]::text[]"
            user_message_sql = sql_string(user_message) if user_message else "NULL"

            clause = (
                f"  ({sql_string(char_id)}, {sql_string(chip_id)}, "
                f"{sql_string(label)}, {user_message_sql}, {hints_sql})"
            )
            value_clauses.append(clause)

    if not value_clauses:
        out.append("\n-- (no character_photo_chip_flavor rows; skipping seed)")
        return

    out.append("\n-- =============================================================================")
    out.append("-- CHARACTER PHOTO CHIP FLAVOR (per-character × chip_id matrix, sub-spec D)")
    out.append("-- =============================================================================")
    out.append(
        "INSERT INTO public.character_photo_chip_flavor "
        "(character_id, chip_id, label, user_message, scene_hints)\nVALUES"
    )
    out.append(",\n".join(value_clauses))
    out.append("ON CONFLICT (character_id, chip_id) DO UPDATE SET")
    out.append("  label = EXCLUDED.label,")
    out.append("  user_message = EXCLUDED.user_message,")
    out.append("  scene_hints = EXCLUDED.scene_hints;")


def discover_characters(requested: list[str] | None = None) -> list[str]:
    """Discover character IDs that have profile.json + (system_prompt.txt or v2_data.json).

    If requested is provided, only include those characters.
    Uses character_order.json for ordering if available.
    """
    available = set()
    for entry in CHARACTERS_DIR.iterdir():
        if entry.is_dir() and not entry.name.startswith("_") and entry.name not in ("scripts", "output"):
            has_profile = (entry / "profile.json").exists()
            has_prompt = (entry / "system_prompt.txt").exists() or (entry / "v2_data.json").exists()
            if has_profile and has_prompt:
                available.add(entry.name)

    if requested:
        for char_id in requested:
            if char_id not in available:
                avail_str = ", ".join(sorted(available)) if available else "(none)"
                print(f"Warning: character '{char_id}' not found or missing required files. "
                      f"Available: {avail_str}", file=sys.stderr)
        return [c for c in requested if c in available]

    # Use character_order.json for ordering
    order_file = CHARACTERS_DIR / "_shared" / "character_order.json"
    if order_file.is_file():
        with open(order_file, "r", encoding="utf-8") as f:
            order = json.load(f)
        result = [c for c in order if c in available]
        remaining = sorted(available - set(result))
        return result + remaining

    return sorted(available)


def generate_seed_sql(characters: list[str]) -> str:
    """Generate the complete seed.sql content."""
    header = (
        "-- seed.sql\n"
        "-- Persona AI character seed data\n"
        "-- Idempotent: uses ON CONFLICT (id) DO UPDATE SET\n"
    )

    char_order = _load_character_order()

    blocks = []
    for char_id in characters:
        char_data = load_character(char_id)
        if char_data is None:
            continue
        blocks.append(generate_character_sql(char_data, char_order))

    if not blocks:
        print("Warning: no characters generated", file=sys.stderr)
        return header

    result = header + "\n" + "\n\n\n".join(blocks) + "\n"

    # Append character_secrets upserts
    secrets_blocks = []
    for char_id in characters:
        char_data = load_character(char_id)
        if char_data is None:
            continue
        secrets_sql = generate_secrets_sql(char_data)
        if secrets_sql:
            secrets_blocks.append(secrets_sql)

    if secrets_blocks:
        result += "\n\n-- =============================================================================\n"
        result += "-- CHARACTER SECRETS\n"
        result += "-- =============================================================================\n"
        result += "\n".join(secrets_blocks) + "\n"

    # Reward catalog + per-character flavor (Task 8 of Reward Catalog plan).
    # Emit AFTER characters so the flavor's character_id FK resolves.
    rewards_lines: list[str] = []
    emit_rewards_catalog(rewards_lines)
    emit_character_rewards_flavor(rewards_lines)
    emit_character_photo_chip_flavor(rewards_lines)
    if rewards_lines:
        result += "\n" + "\n".join(rewards_lines) + "\n"

    return result


def main():
    parser = argparse.ArgumentParser(
        description="Generate supabase/seed.sql from character JSON files"
    )
    parser.add_argument(
        "--output", "-o",
        type=Path,
        default=DEFAULT_OUTPUT,
        help=f"Output path (default: {DEFAULT_OUTPUT.relative_to(PROJECT_ROOT)})",
    )
    parser.add_argument(
        "--characters", "-c",
        nargs="+",
        metavar="CHAR",
        help="Character IDs to include (default: all with profile.json + prompt data)",
    )
    args = parser.parse_args()

    characters = discover_characters(args.characters)
    if not characters:
        print("Error: no characters found with required files", file=sys.stderr)
        sys.exit(1)

    print(f"Generating seed.sql for: {', '.join(characters)}")
    sql = generate_seed_sql(characters)

    # Ensure output directory exists
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(sql, encoding="utf-8")
    print(f"Written to {args.output}")


if __name__ == "__main__":
    main()
