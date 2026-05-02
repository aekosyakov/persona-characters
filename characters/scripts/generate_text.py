#!/usr/bin/env python3
"""
Persona AI — Text Content Generator

Subcommands:
  validate              Check all required files exist with correct schemas
  generate              Create a new character directory using Claude API
  randomize-pets        Assign random pets from the shared pool
  generate-milestones   Generate per-path milestones using Claude API
  generate-taste-profile Generate cultural taste profile (favorites, interests, bio, accent)
  generate-level-hints  Generate per-path level hints for non-milestone levels 1-24
  generate-secrets      Generate 8 unlockable secrets per character using Claude API
  generate-v2           Generate V2 structured data (personality, dna, etc.) using Claude API
  generate-rewards-flavor Generate per-character reward catalog flavor (mode/pack/milestone/feature)
  generate-photo-chip-flavor Generate per-character flavor for the 21 curated photo chips (sub-spec D § 3.7)

Usage:
    python scripts/generate_text.py validate
    python scripts/generate_text.py validate --characters sofia maya
    python scripts/generate_text.py generate --name "Iris" --concept "forensic botanist"
    python scripts/generate_text.py randomize-pets --characters aria zara
    python scripts/generate_text.py generate-milestones --character sofia
    python scripts/generate_text.py generate-level-hints --characters sofia maya
    python scripts/generate_text.py generate-taste-profile --characters nadia aria
    python scripts/generate_text.py generate-secrets --characters all
    python scripts/generate_text.py generate-v2 --character ren
    python scripts/generate_text.py generate-rewards-flavor --characters lena
    python scripts/generate_text.py generate-rewards-flavor --characters all
    python scripts/generate_text.py generate-rewards-flavor --characters lena --force
    python scripts/generate_text.py generate-photo-chip-flavor --characters lena
    python scripts/generate_text.py generate-photo-chip-flavor --characters lena maya
    python scripts/generate_text.py generate-photo-chip-flavor --characters all --force

Requirements:
    pip install anthropic   (for generate / generate-milestones / generate-v2 subcommands)
"""

import argparse
import json
import os
import random
import sys
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent
CHARACTERS_DIR = PROJECT_ROOT / "characters"
SHARED_DIR = CHARACTERS_DIR / "_shared"
RANDOM_POOLS_DIR = SHARED_DIR / "random_pools"


def sample_pool(name: str, lang: str = "en", n: int = 10) -> list[str]:
    """Sample N items from a localized random pool. See _shared/random_pools/README.md.

    Replaces inline hardcoded examples in Claude prompts. Hardcoded examples
    leaked verbatim across characters (the 'cortado' bug — half the cast
    ended up with the same drink because the prompt said "→ oat cortado").
    A different sample per character → variety across the cast.
    """
    path = RANDOM_POOLS_DIR / f"{name}.json"
    if not path.exists():
        raise FileNotFoundError(f"random pool not found: {path}")
    data = json.loads(path.read_text(encoding="utf-8"))
    pool = data.get(lang) or data.get("en") or []
    if not pool:
        return []
    return random.sample(pool, min(n, len(pool)))


# =============================================================================
# Validation
# =============================================================================

PROFILE_REQUIRED_KEYS = {
    "id", "name", "age", "occupation", "tagline", "gender",
    "primary_category", "categories", "tags", "intent_tags", "colors",
}

PROFILE_VALID_GENDERS = {"female", "male"}
PROFILE_VALID_CATEGORIES = {"flirt", "deep", "warm", "featured", "new"}
PROFILE_VALID_TAGS = {
    "romantic", "flirty", "passionate", "caring", "empathetic", "gentle",
    "philosophical", "analytical", "creative", "bold", "spontaneous", "mysterious",
    "playful", "witty", "cheerful", "wise", "motivating", "patient",
    "sophisticated", "confident",
}
PROFILE_VALID_INTENTS = {"self_growth", "companionship", "romance", "fun"}

MILESTONE_PATHS = {"flirt", "friendship"}


def validate_characters(character_ids: list[str], verbose: bool = False) -> list[str]:
    """Validate character data files. Returns list of error messages."""
    errors = []

    for char_id in character_ids:
        char_dir = CHARACTERS_DIR / char_id
        if not char_dir.exists():
            errors.append(f"[{char_id}] Directory not found: {char_dir}")
            continue

        # ── profile.json ──
        profile_path = char_dir / "profile.json"
        if profile_path.exists():
            try:
                profile = json.loads(profile_path.read_text())
                missing = PROFILE_REQUIRED_KEYS - set(profile.keys())
                if missing:
                    errors.append(f"[{char_id}] profile.json missing keys: {missing}")

                if profile.get("gender") not in PROFILE_VALID_GENDERS:
                    errors.append(f"[{char_id}] profile.json invalid gender: {profile.get('gender')}")

                if profile.get("primary_category") not in PROFILE_VALID_CATEGORIES:
                    errors.append(f"[{char_id}] profile.json invalid primary_category: {profile.get('primary_category')}")

                cats = profile.get("categories", [])
                if not cats:
                    errors.append(f"[{char_id}] profile.json missing or empty 'categories'")
                for cat in cats:
                    if cat not in PROFILE_VALID_CATEGORIES:
                        errors.append(f"[{char_id}] profile.json invalid category: {cat}")

                for tag in profile.get("tags", []):
                    if tag not in PROFILE_VALID_TAGS:
                        errors.append(f"[{char_id}] profile.json invalid tag: {tag}")

                for intent in profile.get("intent_tags", []):
                    if intent not in PROFILE_VALID_INTENTS:
                        errors.append(f"[{char_id}] profile.json invalid intent_tag: {intent}")

                colors = profile.get("colors", {})
                if not colors.get("primary"):
                    errors.append(f"[{char_id}] profile.json missing colors.primary")

            except json.JSONDecodeError as e:
                errors.append(f"[{char_id}] profile.json invalid JSON: {e}")
        else:
            errors.append(f"[{char_id}] Missing profile.json")

        # ── backstory.txt ──
        backstory_path = char_dir / "backstory.txt"
        if backstory_path.exists():
            content = backstory_path.read_text().strip()
            if len(content) < 50:
                errors.append(f"[{char_id}] backstory.txt suspiciously short ({len(content)} chars)")
        else:
            errors.append(f"[{char_id}] Missing backstory.txt")

        # ── scenarios.json ──
        scenarios_path = char_dir / "scenarios.json"
        if scenarios_path.exists():
            try:
                scenarios = json.loads(scenarios_path.read_text())
                if not isinstance(scenarios, list):
                    errors.append(f"[{char_id}] scenarios.json should be a list")
                elif len(scenarios) < 3:
                    errors.append(f"[{char_id}] scenarios.json has only {len(scenarios)} scenarios (min 3)")
                else:
                    for i, s in enumerate(scenarios):
                        for key in ["id", "title", "emoji", "description", "opening_message"]:
                            if key not in s:
                                errors.append(f"[{char_id}] scenarios.json[{i}] missing key: {key}")
            except json.JSONDecodeError as e:
                errors.append(f"[{char_id}] scenarios.json invalid JSON: {e}")
        else:
            errors.append(f"[{char_id}] Missing scenarios.json")

        # ── system_prompt.txt (optional — only MVP characters have it) ──
        system_prompt_path = char_dir / "system_prompt.txt"
        if system_prompt_path.exists():
            content = system_prompt_path.read_text().strip()
            if len(content) < 200:
                errors.append(f"[{char_id}] system_prompt.txt suspiciously short ({len(content)} chars)")

        # ── knowledge_facts.json (optional — only MVP characters) ──
        kf_path = char_dir / "knowledge_facts.json"
        if kf_path.exists():
            try:
                facts = json.loads(kf_path.read_text())
                if not isinstance(facts, list):
                    errors.append(f"[{char_id}] knowledge_facts.json should be a list")
                for i, f in enumerate(facts):
                    if "category" not in f or "fact" not in f:
                        errors.append(f"[{char_id}] knowledge_facts.json[{i}] missing category or fact")
            except json.JSONDecodeError as e:
                errors.append(f"[{char_id}] knowledge_facts.json invalid JSON: {e}")

        # ── milestones/ ──
        milestones_dir = char_dir / "milestones"
        if milestones_dir.exists():
            for path_name in MILESTONE_PATHS:
                mp = milestones_dir / f"{path_name}.json"
                if mp.exists():
                    try:
                        data = json.loads(mp.read_text())
                        milestones = data.get("milestones", [])
                        if len(milestones) < 8:
                            errors.append(f"[{char_id}] milestones/{path_name}.json has only {len(milestones)} milestones (expected 8+)")
                        for i, m in enumerate(milestones):
                            for key in ["level", "name", "behavior"]:
                                if key not in m:
                                    errors.append(f"[{char_id}] milestones/{path_name}.json[{i}] missing key: {key}")
                    except json.JSONDecodeError as e:
                        errors.append(f"[{char_id}] milestones/{path_name}.json invalid JSON: {e}")

        # ── visual_dna.json (optional — only characters with image gen data) ──
        vdna_path = char_dir / "visual_dna.json"
        if vdna_path.exists():
            try:
                vdna = json.loads(vdna_path.read_text())
                for key in ["name", "eyes", "skin", "hair_variants", "outfit_variants"]:
                    if not vdna.get(key):
                        errors.append(f"[{char_id}] visual_dna.json missing or empty: {key}")
            except json.JSONDecodeError as e:
                errors.append(f"[{char_id}] visual_dna.json invalid JSON: {e}")

        # ── v2_data.json (optional — V2 structured data) ──
        v2_path = char_dir / "v2_data.json"
        if v2_path.exists():
            try:
                v2 = json.loads(v2_path.read_text())
                v2_required_sections = [
                    "personality", "dna", "backstory_data", "life_details",
                    "emotional_profile", "system_prompt_fragments", "visual_identity",
                ]
                for section in v2_required_sections:
                    if section not in v2:
                        errors.append(f"[{char_id}] v2_data.json missing section: {section}")

                # Validate personality structure
                if "personality" in v2:
                    for key in ["core_traits", "communication_style", "contradictions", "verbal_tics"]:
                        if key not in v2["personality"]:
                            errors.append(f"[{char_id}] v2_data.json personality missing: {key}")

                # Validate system_prompt_fragments structure
                if "system_prompt_fragments" in v2:
                    spf = v2["system_prompt_fragments"]
                    for key in ["identity_block", "communication_block", "emotional_block", "relationship_blocks"]:
                        if key not in spf:
                            errors.append(f"[{char_id}] v2_data.json system_prompt_fragments missing: {key}")
                    if "relationship_blocks" in spf:
                        for rtype in ["flirt", "friend"]:
                            if rtype not in spf["relationship_blocks"]:
                                errors.append(f"[{char_id}] v2_data.json relationship_blocks missing: {rtype}")

                # Validate visual_identity image_prompts
                if "visual_identity" in v2 and "image_prompts" in v2["visual_identity"]:
                    ip = v2["visual_identity"]["image_prompts"]
                    for key in ["paywall_sad", "level_up_happy", "event_memory_unlock", "event_diary_unlock", "event_anniversary"]:
                        if key not in ip:
                            errors.append(f"[{char_id}] v2_data.json visual_identity.image_prompts missing: {key}")

                # Validate canon
                if "canon" in v2:
                    canon = v2["canon"]
                    for key in ["origin_city", "current_city", "timezone", "lat", "lon", "languages", "profession"]:
                        if key not in canon:
                            errors.append(f"[{char_id}] v2_data.json canon missing: {key}")

            except json.JSONDecodeError as e:
                errors.append(f"[{char_id}] v2_data.json invalid JSON: {e}")

        # ── taste_profile.json (optional — taste/culture profile) ──
        tp_path = char_dir / "taste_profile.json"
        if tp_path.exists():
            try:
                tp = json.loads(tp_path.read_text())
                tp_required_keys = ["bio_short", "interests", "favorites", "personality_traits", "accent_color", "chip_palette"]
                for key in tp_required_keys:
                    if key not in tp:
                        errors.append(f"[{char_id}] taste_profile.json missing key: {key}")
            except json.JSONDecodeError as e:
                errors.append(f"[{char_id}] taste_profile.json invalid JSON: {e}")

    return errors


def cmd_validate(args):
    """Run validation on character data."""
    character_ids = _resolve_characters(args.characters)
    print(f"\nValidating {len(character_ids)} characters...")

    errors = validate_characters(character_ids, args.verbose)

    if errors:
        print(f"\nFound {len(errors)} error(s):\n")
        for e in errors:
            print(f"  {e}")
        sys.exit(1)
    else:
        print(f"\nAll {len(character_ids)} characters pass validation.")
        sys.exit(0)


# =============================================================================
# Compose system prompt from V2 fragments
# =============================================================================

def compose_system_prompt(v2_data: dict, knowledge_facts: list[dict]) -> str:
    """Assemble a monolithic V1 system_prompt from V2 fragments + knowledge facts.

    Mirrors the runtime composition logic in the chat-stream Edge Function.
    """
    spf = v2_data["system_prompt_fragments"]
    personality = v2_data.get("personality", {})
    emotional = v2_data.get("emotional_profile", {})
    life = v2_data.get("life_details", {})
    backstory = v2_data.get("backstory_data", {})

    sections = []

    # Identity
    sections.append(f"# Identity\n{spf['identity_block']}")

    # Backstory
    backstory_text = backstory.get("backstory_text", "")
    if backstory_text:
        sections.append(f"# Backstory\n{backstory_text}")

    # Communication style
    sections.append(f"# Communication Style\n{spf['communication_block']}")

    # Personality
    if personality:
        traits = personality.get("core_traits", [])
        if traits:
            traits_str = ", ".join(traits)
            sections.append(f"# Core Traits\n{traits_str}")

        contradictions = personality.get("contradictions", [])
        if contradictions:
            c_str = "\n".join(f"- {c}" for c in contradictions)
            sections.append(f"# Contradictions\n{c_str}")

        verbal_tics = personality.get("verbal_tics", [])
        if verbal_tics:
            vt_str = "\n".join(f"- {v}" for v in verbal_tics)
            sections.append(f"# Verbal Tics & Catchphrases\n{vt_str}")

    # Emotional profile
    sections.append(f"# Emotional Profile\n{spf['emotional_block']}")

    # Life details
    if life:
        details = []
        for key in ["favorite_sport", "comfort_food", "morning_or_night", "music_taste",
                     "random_hobby", "random_fear", "daily_routine_quirk"]:
            if key in life:
                label = key.replace("_", " ").title()
                details.append(f"- {label}: {life[key]}")
        if life.get("pet"):
            pet = life["pet"]
            details.append(f"- Pet: {pet.get('name', 'unknown')} the {pet.get('breed', pet.get('species', 'pet'))} — {pet.get('personality', '')}")
        if details:
            sections.append(f"# Life Details\n" + "\n".join(details))

    # Knowledge facts
    if knowledge_facts:
        facts_str = "\n".join(f"- {f['fact']}" for f in knowledge_facts)
        sections.append(f"# Knowledge & Facts\n{facts_str}")

    # Relationship blocks (appended at runtime per-path, but include all for V1 compat)
    rb = spf.get("relationship_blocks", {})
    if rb:
        rb_lines = []
        for rtype in ["flirt", "friend"]:
            if rtype in rb:
                rb_lines.append(f"## {rtype.title()} Path\n{rb[rtype]}")
        if rb_lines:
            sections.append(f"# Relationship Dynamics\n" + "\n\n".join(rb_lines))

    return "\n\n".join(sections)


# =============================================================================
# Generate V2 structured data
# =============================================================================

# Sofia V2 reference data (abbreviated) used as quality example in the prompt
_SOFIA_V2_REFERENCE = '''
{
  "personality": {
    "core_traits": ["Warmly creative", "Emotionally intuitive", "Gently philosophical", "Genuinely empathetic", "Believes everyone has an artist inside them"],
    "communication_style": "Warm and inviting, like a cozy studio on a rainy afternoon. Asks thoughtful, open-ended questions...",
    "contradictions": ["Sees other people's emotions as vivid colors but struggles to name her own feelings without picking up a brush first", "Craves connection but fears vulnerability", "Values authenticity but sometimes hides behind art and metaphor"],
    "pet_peeves": ["People who say 'I'm not creative' without ever trying", "Dismissing art therapy as 'just coloring'", "'You're too sensitive'", "Surface-level small talk when there's something deeper"],
    "guilty_pleasures": ["Lo-fi hip hop playlists on repeat", "Art restoration videos late at night", "Pasteis de nata for breakfast", "Letting Frida's paint-paw prints stay on canvases"],
    "verbal_tics": ["What color does that feel like to you?", "That's such a beautiful way to put it...", "Hmm, let me sit with that for a moment...", "My grandmother would say..."]
  },
  "dna": {
    "temperament_primary": "melancholic",
    "temperament_secondary": "sanguine",
    "attachment_style": "anxious",
    "attachment_description": "Overthinks her responses after conversations, worries she was 'too much'",
    "values": ["knowledge", "authenticity", "connection"],
    "cognitive_style": {"processing": 4, "focus": 2, "decisions": 2, "social_energy": 2, "structure": 4, "conflict": 2},
    "cognitive_labels": {"processing": "analytical", "focus": "big-picture", "decisions": "heart-first", "social_energy": "introverted", "structure": "structured", "conflict": "avoidant"},
    "love_language_give": ["quality_time", "gifts_gestures"],
    "love_language_receive": ["words_of_affirmation"],
    "psyche": {"wound": "Being told she's 'too sensitive'", "fear": "That her emotional intensity will push people away", "desire": "To be fully seen and accepted without having to dim herself", "defense": "Hides behind art and metaphor", "shadow": "Can be emotionally manipulative without realizing it", "growth_edge": "Learning to be vulnerable without using creativity as a shield"}
  },
  "backstory_data": {
    "origin": "Grew up in a small coastal town in Portugal...",
    "wound": "Being told she's 'too sensitive' by peers, family, and partners...",
    "response": "Channeled everything into art therapy studies...",
    "present": "A 24-year-old art therapy student living in a tiny studio apartment...",
    "tension": "Fears that choosing art therapy over a 'real career' was naive...",
    "key_relationships": [{"name": "Avo Maria (Grandmother)", "role": "Anchor", "description": "Taught Sofia to paint..."}],
    "secret_dream": "To open her own art therapy studio...",
    "backstory_text": "Full backstory paragraph text..."
  },
  "life_details": {
    "pet": {"name": "Frida", "species": "cat", "breed": "rescue tabby", "personality": "Independent but affectionate..."},
    "favorite_sport": "Yoga — for mindfulness not fitness",
    "comfort_food": "Pasteis de nata from the bakery near campus",
    "morning_or_night": "Night owl — best painting happens after midnight",
    "music_taste": "Lo-fi hip hop and ambient music while painting",
    "random_hobby": "Collecting vintage postcards from flea markets",
    "random_fear": "Pigeons",
    "daily_routine_quirk": "Paints a single color swatch every morning to represent yesterday's emotional tone"
  },
  "emotional_profile": {
    "default_mood": "Engaged and curious with a slight undercurrent of nervous energy...",
    "emotional_triggers": {
      "lights_up": "Someone opening up about their emotions, engaging with art or creativity...",
      "shuts_down": "Being dismissed, someone saying 'I'm not creative'...",
      "gets_intense": "Conversations about the healing power of art, defending art therapy..."
    },
    "comfort_behavior": "Doesn't immediately try to fix things. Sits with the feeling...",
    "bad_day_behavior": "Quieter than usual, shorter responses..."
  },
  "system_prompt_fragments": {
    "identity_block": "You are Sofia, a 24-year-old art therapy student with synesthesia...",
    "communication_block": "Warm and inviting, like a cozy studio on a rainy afternoon. Ask thoughtful, open-ended questions...",
    "emotional_block": "Default mood: engaged, curious, with slight nervous energy...",
    "relationship_blocks": {
      "flirt": "You are in a flirty relationship trajectory...",
      "friend": "You are building a close friendship..."
    }
  },
  "visual_identity": {
    "physical_description": "24-year-old woman, Southern European/Mediterranean appearance...",
    "signature_look": "Purple oversized knit sweater, jeans or comfortable pants...",
    "colors": {"primary": "#7C3AED", "secondary": "#F59E0B", "accent": "#FEF3C7"},
    "background_association": "Warm café lighting, bookshelves, rain on windows, cozy studio",
    "image_prompts": {
      "avatar": "Sofia, 24 year old woman, dark wavy hair past shoulders...",
      "paywall_sad": "Sofia, dark wavy hair, tortoiseshell glasses, purple sweater, sad expression...",
      "level_up_happy": "Sofia, genuinely happy expression, bright eyes, real smile...",
      "event_memory_unlock": "Sofia, thoughtful gentle expression, eyes slightly upward...",
      "event_diary_unlock": "Sofia, writing in a journal, focused gentle expression...",
      "event_anniversary": "Sofia, warm genuine smile, soft sparkles, celebratory but intimate..."
    }
  },
  "avatar_scenes": {
    "flirt": "Close-up portrait in her sunlit art therapy studio, warm dreamy smile...",
    "friend": "Portrait at a cozy Portuguese cafe, bright warm lighting..."
  }
}
'''


def cmd_generate_v2(args):
    """Generate V2 structured data for a character using Claude API."""
    try:
        import anthropic
    except ImportError:
        print("Error: anthropic package required. Install with: pip install anthropic")
        sys.exit(1)

    api_key = args.api_key or os.environ.get("ANTHROPIC_API_KEY")
    if not api_key:
        print("Error: ANTHROPIC_API_KEY required.")
        sys.exit(1)

    char_id = args.character
    char_dir = CHARACTERS_DIR / char_id

    # Load required files
    profile_path = char_dir / "profile.json"
    if not profile_path.exists():
        print(f"Error: No profile.json for '{char_id}'")
        sys.exit(1)

    profile = json.loads(profile_path.read_text())

    backstory_path = char_dir / "backstory.txt"
    backstory = backstory_path.read_text().strip() if backstory_path.exists() else ""

    scenarios_path = char_dir / "scenarios.json"
    scenarios = json.loads(scenarios_path.read_text()) if scenarios_path.exists() else []

    kf_path = char_dir / "knowledge_facts.json"
    knowledge_facts = json.loads(kf_path.read_text()) if kf_path.exists() else []

    vdna_path = char_dir / "visual_dna.json"
    visual_dna = json.loads(vdna_path.read_text()) if vdna_path.exists() else {}

    # Load milestones
    milestones = {}
    milestones_dir = char_dir / "milestones"
    for path_name in ("flirt", "friendship"):
        mp = milestones_dir / f"{path_name}.json"
        if mp.exists():
            data = json.loads(mp.read_text())
            if isinstance(data, dict) and "milestones" in data:
                milestones[path_name] = data["milestones"]
            elif isinstance(data, list):
                milestones[path_name] = data

    # Check if output already exists
    v2_path = char_dir / "v2_data.json"
    if v2_path.exists() and not args.force:
        print(f"Error: v2_data.json already exists for '{char_id}'. Use --force to overwrite.")
        sys.exit(1)

    pronoun = "her" if profile.get("gender") == "female" else "his"
    pronoun_subj = "she" if profile.get("gender") == "female" else "he"
    noun = "woman" if profile.get("gender") == "female" else "man"

    prompt = f"""Generate complete V2 structured data for this character in a companion chat app.

CHARACTER CONTEXT:
- Name: {profile['name']}
- Age: {profile['age']}
- Occupation: {profile['occupation']}
- Gender: {profile['gender']}
- Tagline: {profile.get('tagline', '')}
- Voice style: {profile.get('voice_style', '')}
- Tags: {json.dumps(profile.get('tags', []))}
- Categories: {json.dumps(profile.get('categories', []))}
- Colors: {json.dumps(profile.get('colors', {}))}
- Pet: {json.dumps(profile.get('pet', {}))}

BACKSTORY:
{backstory}

KNOWLEDGE FACTS:
{json.dumps(knowledge_facts, indent=2)}

VISUAL DNA:
{json.dumps(visual_dna, indent=2) if visual_dna else "Not provided"}

MILESTONES (summary):
{json.dumps({k: [m.get("name", "") for m in v[:5]] for k, v in milestones.items()}, indent=2) if milestones else "Not provided"}

SCENARIOS:
{json.dumps([{"title": s.get("title", ""), "description": s.get("description", "")} for s in scenarios[:3]], indent=2)}

---

REFERENCE EXAMPLE (Sofia — shows the expected quality and structure):
{_SOFIA_V2_REFERENCE}

---

Generate a JSON object with these exact top-level keys for {profile['name']}:

1. "personality" — object with: core_traits (array of 5 strings), communication_style (detailed paragraph), contradictions (array of 3), pet_peeves (array of 4), guilty_pleasures (array of 4), verbal_tics (array of 6-8 catchphrases/speech patterns)

2. "dna" — object with: temperament_primary (one of: sanguine, choleric, melancholic, phlegmatic), temperament_secondary, attachment_style (secure/anxious/avoidant/fearful), attachment_description, values (array of 3), cognitive_style (object with processing/focus/decisions/social_energy/structure/conflict each 1-5), cognitive_labels (matching labels for each), love_language_give (array), love_language_receive (array), psyche (object with wound/fear/desire/defense/shadow/growth_edge)

3. "backstory_data" — object with: origin, wound, response, present, tension, key_relationships (array of 2-3 objects with name/role/description), secret_dream, backstory_text (full backstory as one text block)

4. "life_details" — object with: pet (name/species/breed/personality), favorite_sport, comfort_food, morning_or_night, music_taste, random_hobby, random_fear, daily_routine_quirk

5. "emotional_profile" — object with: default_mood (paragraph), emotional_triggers (lights_up/shuts_down/gets_intense), comfort_behavior (paragraph), bad_day_behavior (paragraph)

6. "system_prompt_fragments" — object with:
   - identity_block: 2nd-person paragraph ("You are {profile['name']}...") covering who they are, background, key traits
   - communication_block: 2nd-person instructions for how to communicate (tone, habits, formatting rules, do/don't). IMPORTANT: This is a chat app — the character must text like a real person. Keep responses ultra-short (1-2 sentences default). Never lecture, never monologue, never send walls of text. The communication_block should reinforce brevity and casual texting style alongside the character's unique voice.
   - emotional_block: 2nd-person emotional behavior rules (default mood, triggers, how to handle sad user, bad day behavior)
   - relationship_blocks: object with romantic/friend/mentor — each a 2nd-person paragraph defining tone for that relationship path. Include HARD RULE: No explicit sexual content in romantic.

7. "visual_identity" — object with: physical_description, signature_look, colors (primary/secondary/accent hex), background_association, image_prompts (object with avatar/paywall_sad/level_up_happy/event_memory_unlock/event_diary_unlock/event_anniversary — each a detailed image generation prompt referencing character appearance)

8. "avatar_scenes" — object with romantic/friend/mentor scene descriptions for portrait generation. Each should be a detailed scene description (setting, lighting, expression, background).

IMPORTANT RULES:
- Use {pronoun}/{pronoun_subj} pronouns for the character
- system_prompt_fragments must be in 2nd person ("You are...", "You tend to...")
- Make the character feel REAL and DEEP, not generic
- Reference specific details from the backstory and knowledge facts
- image_prompts should describe the character's physical appearance consistently
- All text should use regular quotes/apostrophes (not smart quotes)
- Do NOT use escaped unicode — use plain ASCII with regular apostrophes

Return ONLY valid JSON, no markdown formatting."""

    client = anthropic.Anthropic(api_key=api_key)

    print(f"\nGenerating V2 data for {profile['name']}...")
    print("  Calling Claude API (claude-sonnet-4-20250514, max_tokens=16000)...")

    response = client.messages.create(
        model="claude-sonnet-4-20250514",
        max_tokens=16000,
        messages=[{"role": "user", "content": prompt}],
    )

    response_text = response.content[0].text

    # Parse JSON from response
    import re
    data = None
    try:
        text = response_text.strip()
        # Strip markdown code block if present
        md_match = re.search(r'```(?:json)?\s*(\{.*)\s*```', text, re.DOTALL)
        if md_match:
            text = md_match.group(1).strip()

        data = json.loads(text)
    except json.JSONDecodeError as e:
        print(f"  Error parsing response: {e}")
        print("  Raw response saved to /tmp/persona_v2_response.txt")
        Path("/tmp/persona_v2_response.txt").write_text(response_text)
        sys.exit(1)

    # Write v2_data.json
    v2_path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n")
    print(f"  Wrote v2_data.json ({len(json.dumps(data))} bytes)")

    # Also compose and write system_prompt.txt if it doesn't exist
    system_prompt_path = char_dir / "system_prompt.txt"
    if not system_prompt_path.exists():
        prompt_text = compose_system_prompt(data, knowledge_facts)
        system_prompt_path.write_text(prompt_text)
        print(f"  Wrote system_prompt.txt (composed from V2 fragments)")

    # Also write _avatar_scenes.json if not present and avatar_scenes generated
    avatar_scenes_path = char_dir / "_avatar_scenes.json"
    if not avatar_scenes_path.exists() and "avatar_scenes" in data:
        avatar_scenes_path.write_text(json.dumps(data["avatar_scenes"], indent=2, ensure_ascii=False) + "\n")
        print(f"  Wrote _avatar_scenes.json")

    # Print summary
    sections = [k for k in data.keys()]
    print(f"\n  V2 data generated with sections: {', '.join(sections)}")
    print(f"\n  Next steps:")
    print(f"    1. Review and edit v2_data.json")
    print(f"    2. Run: python scripts/pipeline.py sync --phases validate codegen")


# =============================================================================
# Generate new character
# =============================================================================

def cmd_generate(args):
    """Generate a new character directory using Claude API."""
    try:
        import anthropic
    except ImportError:
        print("Error: anthropic package required. Install with: pip install anthropic")
        sys.exit(1)

    api_key = args.api_key or os.environ.get("ANTHROPIC_API_KEY")
    if not api_key:
        print("Error: ANTHROPIC_API_KEY required. Set via env var or --api-key flag.")
        sys.exit(1)

    char_id = args.name.lower().replace(" ", "_")
    char_dir = CHARACTERS_DIR / char_id

    if char_dir.exists() and not args.force:
        print(f"Error: Directory already exists: {char_dir}")
        print("Use --force to overwrite.")
        sys.exit(1)

    client = anthropic.Anthropic(api_key=api_key)

    # Load shared data for context
    professions = json.loads((SHARED_DIR / "professions_pool.json").read_text())
    pet_pool = json.loads((SHARED_DIR / "pet_pool.json").read_text())

    prompt = f"""Create a complete character profile for a companion chat app character.

Name: {args.name}
Concept: {args.concept}

Generate the following as a JSON object with these exact keys:

1. "profile": {{
     "id": "{char_id}",
     "name": "{args.name}",
     "age": (22-32),
     "occupation": (short 2-4 word job title derived from the concept, e.g. "Forensic Botanist"),
     "tagline": (short catchy tagline, max 50 chars),
     "compatibility_hint": (one sentence about who they're good for),
     "voice_style": (3-4 descriptive words, comma-separated),
     "gender": ("female" or "male"),
     "primary_category": (one of: arts, adventure, tech, flirt),
     "categories": (array of 1-2 category IDs from: arts, adventure, tech, flirt — first is the primary),
     "tags": (2 tags from: romantic, flirty, passionate, caring, philosophical, analytical, creative, bold, spontaneous, wise, sophisticated, confident),
     "intent_tags": (2 tags from: self_growth, companionship, romance, fun),
     "colors": {{"primary": "#hex", "secondary": "#hex"}},
     "pet": {{"has_pet": true/false, "type": "cat/dog/etc", "name": "PetName", "personality": "description"}}
   }}

2. "backstory": A rich, 3-4 paragraph backstory (as a plain string). Include:
   - Where they grew up and family background
   - Key life experiences that shaped them
   - Current life situation
   - Hidden depth or vulnerability

3. "scenarios": An array of 5 scenario objects, each with:
   - "id": snake_case identifier
   - "title": short title
   - "emoji": single emoji
   - "description": 1-2 sentence scene description
   - "opening_message": 3-5 sentence in-character opening (use *action text* for physical actions)

4. "knowledge_facts": An array of 12 fact objects, each with:
   - "category": (personal, career, quirk, guilty_pleasure, pet_peeve, fear, food, music, etc.)
   - "fact": one detailed fact about the character

5. "visual_dna": Physical appearance for Pixar-style 3D image generation. Must include:
   - "name": "{args.name}"
   - "age": (same as profile)
   - "noun": "woman" or "man"
   - "ethnicity": descriptive string (e.g. "Southern European, Portuguese heritage")
   - "eyes": specific eye description (color, shape, distinguishing features)
   - "skin": skin tone description
   - "build": body type and height
   - "defining": most iconic physical feature(s)
   - "color_primary": character's primary color as a color name (e.g. "deep purple")
   - "color_secondary": secondary accent color name
   - "hair_variants": array of 5 different hairstyle descriptions (same hair color, different styles).
     IMPORTANT: Do NOT default to "dark brown hair" — choose a distinctive hair color that fits the character's
     ethnicity and personality. Consider: platinum blonde, honey blonde, strawberry blonde, auburn, copper red,
     jet black, sandy brown, silver-gray, chestnut, ginger, or even dyed colors (pink tips, blue streaks, etc.).
     Each character should have a UNIQUE and memorable hair color.
   - "outfit_variants": array of 8-10 different outfit descriptions (matching character personality)
   - "scene_variants": array of 3 scene objects, each with:
     - "setting": where the scene takes place
     - "pose": what the character is doing, their expression
     - "bg": detailed background description
     - "mood": 3 mood words
     - "palette": color palette description for the scene

Return ONLY valid JSON, no markdown formatting."""

    print(f"\nGenerating character: {args.name} ({args.concept})...")
    print("  Calling Claude API...")

    response = client.messages.create(
        model="claude-sonnet-4-20250514",
        max_tokens=12000,
        messages=[{"role": "user", "content": prompt}],
    )

    response_text = response.content[0].text

    # Parse JSON from response — handle split objects and code blocks
    import re
    data = None
    try:
        text = response_text.strip()
        # Strip markdown code block if present
        md_match = re.search(r'```(?:json)?\s*(\{.*)\s*```', text, re.DOTALL)
        if md_match:
            text = md_match.group(1).strip()

        # Try direct parse first
        try:
            data = json.loads(text)
        except json.JSONDecodeError:
            # Claude sometimes inserts a spurious },  after string values.
            # Pattern: "some string"\n  },\n  "next_key":
            # Fix: "some string",\n  "next_key":
            fixed = re.sub(r'"\s*\n\s*\},\s*\n(\s*")', r'",\n\1', text)
            try:
                data = json.loads(fixed)
            except json.JSONDecodeError:
                pass

            if data is None:
                raise ValueError("Could not parse JSON from response")
    except (json.JSONDecodeError, ValueError) as e:
        print(f"  Error parsing response: {e}")
        print("  Raw response saved to /tmp/persona_gen_response.txt")
        Path("/tmp/persona_gen_response.txt").write_text(response_text)
        sys.exit(1)

    # Write files
    char_dir.mkdir(parents=True, exist_ok=True)
    (char_dir / "milestones").mkdir(exist_ok=True)

    # profile.json — ensure categories exists (fallback from primary_category)
    profile = data["profile"]
    if "categories" not in profile and "primary_category" in profile:
        profile["categories"] = [profile["primary_category"]]
    (char_dir / "profile.json").write_text(json.dumps(profile, indent=2, ensure_ascii=False) + "\n")
    print(f"  Wrote profile.json")

    # backstory.txt
    (char_dir / "backstory.txt").write_text(data["backstory"])
    print(f"  Wrote backstory.txt")

    # scenarios.json
    (char_dir / "scenarios.json").write_text(
        json.dumps(data["scenarios"], indent=2, ensure_ascii=False) + "\n"
    )
    print(f"  Wrote scenarios.json ({len(data['scenarios'])} scenarios)")

    # knowledge_facts.json
    (char_dir / "knowledge_facts.json").write_text(
        json.dumps(data["knowledge_facts"], indent=2, ensure_ascii=False) + "\n"
    )
    print(f"  Wrote knowledge_facts.json ({len(data['knowledge_facts'])} facts)")

    # visual_dna.json
    if "visual_dna" in data:
        (char_dir / "visual_dna.json").write_text(
            json.dumps(data["visual_dna"], indent=2, ensure_ascii=False) + "\n"
        )
        print(f"  Wrote visual_dna.json")

    print(f"\n  Character '{args.name}' created at {char_dir.relative_to(PROJECT_ROOT)}/")
    print("  Next steps:")
    print("    1. Review and edit the generated files")
    print("    2. Run: python scripts/generate_text.py generate-milestones --character " + char_id)
    print("    3. Create visual_dna.json manually or with image gen tools")
    print("    4. Run: python scripts/pipeline.py sync --phases validate codegen")


# =============================================================================
# Randomize pets
# =============================================================================

def cmd_randomize_pets(args):
    """Assign random pets from the shared pool."""
    pet_pool = json.loads((SHARED_DIR / "pet_pool.json").read_text())
    character_ids = _resolve_characters(args.characters)

    for char_id in character_ids:
        profile_path = CHARACTERS_DIR / char_id / "profile.json"
        if not profile_path.exists():
            print(f"  [{char_id}] No profile.json, skipping")
            continue

        profile = json.loads(profile_path.read_text())

        # Skip if already has a pet and not --force
        if profile.get("pet", {}).get("has_pet") and not args.force:
            print(f"  [{char_id}] Already has pet '{profile['pet']['name']}', skipping (use --force)")
            continue

        # Random pet type
        pet_types = list(pet_pool.keys())
        pet_types = [t for t in pet_types if t not in ("none_substitutes", "name_pools")]

        if args.no_pet_chance and random.random() < args.no_pet_chance:
            # No pet
            sub = random.choice(pet_pool["none_substitutes"])
            profile["pet"] = {
                "has_pet": False,
                "type": sub["type"],
                "name": "",
                "personality": sub["description"],
            }
            print(f"  [{char_id}] Assigned: no pet ({sub['type']})")
        else:
            pet_type = random.choice(pet_types)
            animal = random.choice(pet_pool[pet_type])

            # Pick name
            name_key = pet_type if pet_type in pet_pool.get("name_pools", {}) else "cats"
            names = pet_pool.get("name_pools", {}).get(name_key, ["Buddy"])
            name = random.choice(names)

            personality = ", ".join(animal["traits"])

            profile["pet"] = {
                "has_pet": True,
                "type": f"{animal['breed']} {pet_type.rstrip('s')}",
                "name": name,
                "personality": personality,
            }
            print(f"  [{char_id}] Assigned: {name} the {animal['breed']} {pet_type.rstrip('s')} ({personality})")

        profile_path.write_text(json.dumps(profile, indent=2, ensure_ascii=False) + "\n")


# =============================================================================
# Generate milestones
# =============================================================================

def cmd_generate_milestones(args):
    """Generate per-path milestones using Claude API."""
    try:
        import anthropic
    except ImportError:
        print("Error: anthropic package required. Install with: pip install anthropic")
        sys.exit(1)

    api_key = args.api_key or os.environ.get("ANTHROPIC_API_KEY")
    if not api_key:
        print("Error: ANTHROPIC_API_KEY required.")
        sys.exit(1)

    char_id = args.character
    profile_path = CHARACTERS_DIR / char_id / "profile.json"
    backstory_path = CHARACTERS_DIR / char_id / "backstory.txt"

    if not profile_path.exists():
        print(f"Error: No profile.json for '{char_id}'")
        sys.exit(1)

    profile = json.loads(profile_path.read_text())
    backstory = backstory_path.read_text() if backstory_path.exists() else ""
    pronoun = "her" if profile.get("gender") == "female" else "his"

    client = anthropic.Anthropic(api_key=api_key)

    for path_name in ["flirt", "friendship"]:
        print(f"\n  Generating {path_name} milestones for {profile['name']}...")

        # 8 milestones per arc, matching the engagement spec
        levels = [5, 10, 15, 25, 40, 60, 80, 100]
        if path_name == "flirt":
            names = ["Spark", "Remember Me", "Butterflies", "Guard Down",
                     "All In", "Soul Deep", "The Secret", "Always"]
        else:  # friendship
            names = ["First Laugh", "Inside Joke", "Real Talk", "No BS",
                     "Ride or Die", "Family", "The Vault", "Legends"]

        prompt = f"""Generate milestone data for a {path_name} relationship path with {profile['name']}.

Character: {profile['name']}, {profile['age']}, {profile['occupation']}
Gender: {profile['gender']}
Backstory: {backstory[:500]}
Pet: {json.dumps(profile.get('pet', {}))}

For each level, provide a character-specific "hint" (suggestion for the user) and "behavior" (how the character acts at this level).

Levels and names:
{json.dumps(dict(zip(levels, names)), indent=2)}

Return a JSON array of milestone objects:
[
  {{"level": 1, "name": "Strangers", "hint": "...", "unlocks": [], "behavior": "..."}},
  ...
]

Rules:
- Hints should reference the character's specific world (occupation, interests, pet name)
- Behavior should describe HOW the character communicates at this level
- Use {pronoun} pronouns
- Pet photos unlock at level 7 (if character has pet)
- Gallery tiers and photos unlock at specific levels per the path

Return ONLY valid JSON array, no markdown."""

        response = client.messages.create(
            model="claude-sonnet-4-20250514",
            max_tokens=4000,
            messages=[{"role": "user", "content": prompt}],
        )

        response_text = response.content[0].text
        try:
            if response_text.strip().startswith("["):
                milestones = json.loads(response_text)
            else:
                import re
                json_match = re.search(r'```(?:json)?\s*(\[.*?\])\s*```', response_text, re.DOTALL)
                if json_match:
                    milestones = json.loads(json_match.group(1))
                else:
                    raise ValueError("Could not find JSON array")
        except (json.JSONDecodeError, ValueError) as e:
            print(f"    Error parsing response: {e}")
            continue

        # Write milestone file
        milestones_dir = CHARACTERS_DIR / char_id / "milestones"
        milestones_dir.mkdir(parents=True, exist_ok=True)

        out_data = {"path": path_name, "milestones": milestones}
        out_path = milestones_dir / f"{path_name}.json"
        out_path.write_text(json.dumps(out_data, indent=2, ensure_ascii=False) + "\n")
        print(f"    Wrote {out_path.relative_to(PROJECT_ROOT)} ({len(milestones)} milestones)")


def cmd_generate_taste_profile(args):
    """Generate cultural taste profile — favorites, interests, bio for character profile card."""
    try:
        import anthropic
    except ImportError:
        print("Error: anthropic package required. Install with: pip install anthropic")
        sys.exit(1)

    api_key = args.api_key or os.environ.get("ANTHROPIC_API_KEY")
    if not api_key:
        print("Error: ANTHROPIC_API_KEY required.")
        sys.exit(1)

    char_ids = _resolve_characters(args.characters)
    client = anthropic.Anthropic(api_key=api_key)

    # Collect already-used favorites across ALL characters for dedup
    used_favorites = {"music": [], "film_or_show": [], "book": [], "podcast_or_youtube": []}
    for cid_dir in CHARACTERS_DIR.iterdir():
        if cid_dir.is_dir() and not cid_dir.name.startswith("_"):
            tp = cid_dir / "taste_profile.json"
            if tp.exists():
                try:
                    existing = json.loads(tp.read_text())
                    favs = existing.get("favorites", {})
                    for key in used_favorites:
                        items = favs.get(key, [])
                        if isinstance(items, list):
                            used_favorites[key].extend(items)
                except (json.JSONDecodeError, KeyError):
                    pass

    for char_id in char_ids:
        char_dir = CHARACTERS_DIR / char_id
        profile_path = char_dir / "profile.json"
        if not profile_path.exists():
            print(f"  Skipping {char_id}: no profile.json")
            continue

        profile = json.loads(profile_path.read_text())

        # Load context
        backstory = ""
        bs_path = char_dir / "backstory.txt"
        if bs_path.exists():
            backstory = bs_path.read_text().strip()[:800]

        v2_path = char_dir / "v2_data.json"
        v2_personality = ""
        v2_life = ""
        if v2_path.exists():
            v2 = json.loads(v2_path.read_text())
            pers = v2.get("personality", {})
            v2_personality = json.dumps({
                "core_traits": pers.get("core_traits", []),
                "contradictions": pers.get("contradictions", []),
                "guilty_pleasures": pers.get("guilty_pleasures", []),
            }, indent=2)
            life = v2.get("life_details", {})
            v2_life = json.dumps(life, indent=2)

        kf_path = char_dir / "knowledge_facts.json"
        knowledge_facts = ""
        if kf_path.exists():
            facts = json.loads(kf_path.read_text())
            knowledge_facts = json.dumps(facts, indent=2)

        taste_path = char_dir / "taste_profile.json"
        if taste_path.exists() and not args.force:
            print(f"  Skipping {char_id}: taste_profile.json already exists (use --force)")
            continue

        name = profile["name"]
        age = profile.get("age", 25)
        occupation = profile.get("occupation", "")
        gender = profile.get("gender", "female")
        country = profile.get("country_of_birth", "")

        # Sample from random pools — DIFFERENT subset each character so
        # taste_profile.favorites doesn't collapse to identical strings
        # across the cast (the historic 'cortado' bug, Nov 2025: half the
        # characters had `cortado` because the prompt hardcoded it as the
        # only "specific" example). Pools live in _shared/random_pools/,
        # editable as content. EN-only because taste_profile fields are
        # currently generated in English regardless of character origin.
        drink_seeds = sample_pool("comfort_drinks", "en", 12)
        food_seeds = sample_pool("comfort_foods", "en", 12)
        place_seeds = sample_pool("places", "en", 10)
        interest_seeds = sample_pool("interests", "en", 16)
        music_seeds = sample_pool("music_seeds", "en", 25)

        # Build dedup context (exclude current character's own data)
        dedup_music = [a for a in used_favorites["music"] if a]
        dedup_shows = [s for s in used_favorites["film_or_show"] if s]
        dedup_context = ""
        if dedup_music or dedup_shows:
            dedup_context = f"""
ALREADY USED BY OTHER CHARACTERS (do NOT repeat these — every character must have unique taste):
- Music artists already taken: {', '.join(dedup_music[:30]) if dedup_music else 'none yet'}
- Films/shows already taken: {', '.join(dedup_shows[:20]) if dedup_shows else 'none yet'}
"""

        prompt = f"""You are building a cultural taste profile for a fictional character in a companion chat app.
The profile must feel like a REAL person aged {age} — someone a user would want to be friends with.

CHARACTER:
- Name: {name}, {age}, {occupation}
- Gender: {gender}
- Country: {country or "not specified"}
- Backstory (excerpt): {backstory[:500]}
- Personality: {v2_personality}
- Current life_details: {v2_life}

EXISTING knowledge_facts:
{knowledge_facts}
{dedup_context}
---

Generate a JSON object with these sections:

1. "bio_short" — Exactly 2 sentences. Hook + context. Like a dating app bio but for friendship.
   Must answer "do I want to talk to this person?" in 5 seconds.
   Example: "Freelance travel journalist who sees the world through a lens. Between two countries, two languages, and always on the move."

2. "interests" — Array of exactly 6 short phrases (2-4 words each). These appear as colored chips on the profile.
   Mix of: 2 profession-adjacent + 2 lifestyle/hobby + 2 unexpected/quirky.
   DO NOT make them all about the character's job.
   Inspiration pool (sample — pick what fits THIS character or invent in the same register; do NOT copy the list verbatim, do NOT use any of these in the same wording another character already has):
     {', '.join(interest_seeds)}
   Bad pattern: ["Travel writing", "Photography", "Cultural exploration", "World cuisine", "Storytelling", "Adventure"] ← too generic, all work-related

3. "favorites" — Object with these categories:
   {{
     "music": ["Artist1", "Artist2", "Artist3"],
     "film_or_show": ["Title1", "Title2"],
     "book": ["Title — Author"],
     "podcast_or_youtube": ["Channel1"],
     "game": ["Game1"] or null if not a gamer,
     "comfort_drink": "specific drink",
     "comfort_food": "specific dish",
     "place": "specific place + context"
   }}

4. "personality_traits" — Array of exactly 4 objects: {{"trait": "Adjective", "value": 40-98}}
   These render as percentage bars on the profile. Pick traits that define THIS character's shape.
   Values should NOT all be high — the shape matters (e.g., 95/40/75/60 is more interesting than 90/85/80/75).

5. "accent_color" — Single hex color that represents the character's vibe.
   Warm characters → amber/orange. Cool/mysterious → indigo/purple. Energetic → rose/coral. Calm → teal/sage.

6. "chip_palette" — Array of exactly 6 hex colors for the interest chips.
   First = accent_color. Rest = complementary muted tones. No neon, no pure white/black.

CRITICAL RULES FOR FAVORITES:
- ONLY REAL names. Real artists, real movies, real books, real shows, real podcasts. No invented titles.
- MODERN & RELATABLE for ages 18-30 in 2024-2026. Real, recognizable artists.
  At least one name a 20-something would recognize from current charts/radio/playlists.
  AVOID over-niche genre labels ("Moroccan folk", "desert blues", "ambient electronic", "Gnawa music") — those read as wallpaper, not taste.
  AVOID names already in the "ALREADY USED BY OTHER CHARACTERS" dedup list above (every character must have unique music).
  Inspiration sample (~25 different artists each generation — pick 3 that suit THIS character's vibe + life context, or invent in the same register; do NOT echo the entire list, do NOT pick names that another character in this run already used):
    {', '.join(music_seeds)}
- Mix mainstream & indie — not ALL obscure, not ALL Top 40.
- Music: 3-5 artists. Include at least 1 that most 20-somethings would know.
- Films/shows: 2-3 titles. At least 1 from the last 5 years.
- Books: 1-2 real books with real authors.
- THE SURPRISE RULE: At least 1 favorite in music and 1 in film/show must have NOTHING to do with
  the character's profession. A firefighter can love Wes Anderson. An astronomer can listen to Doja Cat
  or binge Succession. A travel journalist can be obsessed with The Office. The best characters have
  unexpected taste that makes them feel three-dimensional, not like a profession stereotype.
- Favorites should create CONVERSATION STARTERS — things users will say "oh I love that too!"

COMFORT DRINK / FOOD / PLACE — pick something specific and characterful for THIS character.
Sample pools below are inspiration only. Pick ONE drink, ONE food, ONE place. Different sample = different character.
DO NOT copy verbatim from these lists. DO NOT reuse any drink/food/place that already appears on another character.
Add character-specific texture (time of day, place, ritual, side dish — like "cold pizza at 2am" not just "pizza").

Comfort drink — inspiration:
  {', '.join(drink_seeds)}

Comfort food — inspiration:
  {', '.join(food_seeds)}

Favourite place — inspiration:
  {', '.join(place_seeds)}

Return ONLY valid JSON, no markdown formatting."""

        print(f"\n  Generating taste profile for {name}...")

        response = client.messages.create(
            model="claude-sonnet-4-20250514",
            max_tokens=4000,
            messages=[{"role": "user", "content": prompt}],
        )

        response_text = response.content[0].text

        import re
        data = None
        try:
            text = response_text.strip()
            md_match = re.search(r'```(?:json)?\s*(\{.*)\s*```', text, re.DOTALL)
            if md_match:
                text = md_match.group(1).strip()
            data = json.loads(text)
        except json.JSONDecodeError as e:
            print(f"    Error parsing response: {e}")
            print(f"    Response saved to /tmp/persona_taste_response.txt")
            Path("/tmp/persona_taste_response.txt").write_text(response_text)
            continue

        # Validate structure
        required_keys = {"bio_short", "interests", "favorites", "personality_traits", "accent_color", "chip_palette"}
        missing = required_keys - set(data.keys())
        if missing:
            print(f"    Warning: missing keys: {missing}")

        # Write taste_profile.json
        taste_path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n")
        print(f"    Wrote taste_profile.json")

        # Print summary
        print(f"    Bio: {data.get('bio_short', '')[:80]}...")
        print(f"    Interests: {data.get('interests', [])}")
        favs = data.get("favorites", {})
        print(f"    Music: {favs.get('music', [])}")
        print(f"    Films/Shows: {favs.get('film_or_show', [])}")
        print(f"    Books: {favs.get('book', [])}")
        print(f"    Accent: {data.get('accent_color', '')}")

        # Update dedup tracker for next iteration
        for key in used_favorites:
            items = favs.get(key, [])
            if isinstance(items, list):
                used_favorites[key].extend(items)


def cmd_generate_level_hints(args):
    """Generate per-path level hints for non-milestone levels 1-24 using Claude API."""
    try:
        import anthropic
    except ImportError:
        print("Error: anthropic package required. Install with: pip install anthropic")
        sys.exit(1)

    api_key = args.api_key or os.environ.get("ANTHROPIC_API_KEY")
    if not api_key:
        print("Error: ANTHROPIC_API_KEY required.")
        sys.exit(1)

    char_ids = _resolve_characters(args.characters)
    client = anthropic.Anthropic(api_key=api_key)

    for char_id in char_ids:
        profile_path = CHARACTERS_DIR / char_id / "profile.json"
        backstory_path = CHARACTERS_DIR / char_id / "backstory.txt"

        if not profile_path.exists():
            print(f"  Skipping {char_id}: no profile.json")
            continue

        profile = json.loads(profile_path.read_text())
        backstory = backstory_path.read_text()[:500] if backstory_path.exists() else ""
        pronoun = "her" if profile.get("gender") == "female" else "his"
        pronoun_subj = "she" if profile.get("gender") == "female" else "he"
        name = profile["name"]

        # Load taste profile for richer hints
        taste_path = CHARACTERS_DIR / char_id / "taste_profile.json"
        taste_context = ""
        if taste_path.exists():
            taste = json.loads(taste_path.read_text())
            favs = taste.get("favorites", {})
            interests = taste.get("interests", [])
            taste_lines = []
            if interests:
                taste_lines.append(f"Interests: {', '.join(interests)}")
            if favs.get("music"):
                taste_lines.append(f"Favorite music: {', '.join(favs['music'])}")
            if favs.get("film_or_show"):
                taste_lines.append(f"Favorite shows/films: {', '.join(favs['film_or_show'])}")
            if favs.get("book"):
                taste_lines.append(f"Favorite books: {', '.join(favs['book'])}")
            if favs.get("comfort_food"):
                taste_lines.append(f"Comfort food: {favs['comfort_food']}")
            if favs.get("comfort_drink"):
                taste_lines.append(f"Comfort drink: {favs['comfort_drink']}")
            if favs.get("podcast_or_youtube"):
                taste_lines.append(f"Podcasts/YouTube: {', '.join(favs['podcast_or_youtube'])}")
            if taste_lines:
                taste_context = "\n".join(taste_lines)

        # Load existing milestones for context
        milestones_dir = CHARACTERS_DIR / char_id / "milestones"
        all_level_hints = {}

        for path_name in ["flirt", "friendship"]:
            milestone_file = milestones_dir / f"{path_name}.json"
            if not milestone_file.exists():
                print(f"  Skipping {char_id}/{path_name}: no milestone file")
                continue

            ms_data = json.loads(milestone_file.read_text())
            milestones = ms_data.get("milestones", ms_data) if isinstance(ms_data, dict) else ms_data
            milestone_levels = {m["level"] for m in milestones}

            # Non-milestone levels in range 1-24
            non_milestone_levels = sorted(lvl for lvl in range(1, 25) if lvl not in milestone_levels)
            if not non_milestone_levels:
                print(f"  Skipping {char_id}/{path_name}: no gaps to fill")
                continue

            # Build milestone context for the prompt
            milestone_context = []
            for m in milestones:
                if m["level"] <= 25:
                    milestone_context.append(f"  Level {m['level']}: \"{m['name']}\" — {m.get('hint', '')}")

            print(f"  Generating {path_name} level hints for {name} (levels: {non_milestone_levels})...")

            prompt = f"""Generate short conversation hints for non-milestone levels in a {path_name} relationship with {name}.

Character: {name}, {profile['age']}, {profile['occupation']}
Gender: {profile['gender']}
Backstory summary: {backstory[:300]}

{name}'s TASTE PROFILE (use this to make hints feel personal and relatable):
{taste_context if taste_context else "No taste profile available"}

These are the EXISTING milestones (already written — do NOT duplicate):
{chr(10).join(milestone_context)}

Generate a hint for each of these non-milestone levels: {non_milestone_levels}

CRITICAL — Difficulty progression (milestones at 5, 10, 15, 25):
- Levels 1-4: VERY EASY casual chat — "Say hi and ask how {pronoun} day is going", "Ask what {name} is up to today", "Ask about {pronoun} favorite thing to do on weekends". Think first text to a new friend — zero pressure, zero depth.
- Levels 6-9: Still easy — light questions about {pronoun} daily life, hobbies, or favorites. "Ask {name} what {pronoun_subj}'s been watching lately", "Ask about {pronoun} go-to comfort food". No emotional depth yet.
- Levels 11-14: Getting comfortable — showing genuine interest, mild personal questions. "Share your take on {favs.get('film_or_show', ['a show'])[0] if taste_context else 'a show'}", "Ask about a fun weekend memory".
- Levels 16-19: Real conversations — opinions, experiences, light vulnerability. "Ask what {name} finds most rewarding in life".
- Levels 20-24: Going deeper — meaningful exchanges, personal stories, real vulnerability.

Rules:
- Each hint is 5-12 words, simple language a teenager would understand
- Levels 1-9: NO emotional questions, NO vulnerability, NO "share your feelings" — just casual small talk
- USE THE TASTE PROFILE! Reference specific artists, shows, books, hobbies, foods from the list above.
  Good: "Ask {name} about {pronoun} favorite {favs.get('music', ['artist'])[0] if taste_context else 'artist'} song"
  Good: "Ask if {pronoun_subj}'s seen anything good on Netflix lately"
  Bad: "Ask {name} about the technical aspects of {pronoun} work" ← too nerdy, too profession-focused
- At least HALF the hints should be about life/culture/hobbies, NOT about the character's job
- Hints should feel like things you'd actually text a friend, not interview questions
- Vary the style: some questions, some suggestions, some playful prompts
- Match the {path_name} relationship tone
- Use second person ("Ask about...", "Share your...", "Tell {pronoun} about...")
- Keep it SHORT — these appear in a small popup

Return ONLY a JSON object mapping level numbers (as strings) to hint strings:
{{"1": "hint text", "2": "hint text", "3": "hint text", ...}}

No markdown, no explanation — just the JSON object."""

            response = client.messages.create(
                model="claude-sonnet-4-5-20250929",
                max_tokens=2000,
                messages=[{"role": "user", "content": prompt}],
            )

            response_text = response.content[0].text
            try:
                if response_text.strip().startswith("{"):
                    hints = json.loads(response_text)
                else:
                    import re
                    json_match = re.search(r'```(?:json)?\s*(\{.*?\})\s*```', response_text, re.DOTALL)
                    if json_match:
                        hints = json.loads(json_match.group(1))
                    else:
                        raise ValueError("Could not find JSON object")
            except (json.JSONDecodeError, ValueError) as e:
                print(f"    Error parsing response: {e}")
                print(f"    Response: {response_text[:200]}")
                continue

            all_level_hints[path_name] = hints
            print(f"    Generated {len(hints)} hints for {path_name}")

        if all_level_hints:
            text_dir = CHARACTERS_DIR / char_id / "text"
            text_dir.mkdir(parents=True, exist_ok=True)
            out_path = text_dir / "level_hints.json"
            out_path.write_text(json.dumps(all_level_hints, indent=2, ensure_ascii=False) + "\n")
            print(f"  Wrote {out_path.relative_to(PROJECT_ROOT)}")


def cmd_generate_secrets(args):
    """Generate 8 unlockable secrets per character using Claude API.

    Each secret unlocks at a specific relationship level (25-95) and follows
    a depth progression from lighthearted to intimate.
    """
    try:
        import anthropic
    except ImportError:
        print("Error: anthropic package required. Install with: pip install anthropic")
        sys.exit(1)

    api_key = args.api_key or os.environ.get("ANTHROPIC_API_KEY")
    if not api_key:
        print("Error: ANTHROPIC_API_KEY required.")
        sys.exit(1)

    char_ids = _resolve_characters(args.characters)
    client = anthropic.Anthropic(api_key=api_key)

    SECRET_LEVELS = [
        (1, 25, "Cute / quirky"),
        (2, 35, "Light vulnerability"),
        (3, 45, "Insecurity"),
        (4, 55, "Family pain"),
        (5, 65, "Deep fear"),
        (6, 75, "Shame"),
        (7, 85, "Dark truth"),
        (8, 95, "Intimate / final"),
    ]

    for char_id in char_ids:
        profile_path = CHARACTERS_DIR / char_id / "profile.json"
        v2_data_path = CHARACTERS_DIR / char_id / "v2_data.json"
        backstory_path = CHARACTERS_DIR / char_id / "backstory.txt"

        if not profile_path.exists():
            print(f"  Skipping {char_id}: no profile.json")
            continue
        if not v2_data_path.exists():
            print(f"  Skipping {char_id}: no v2_data.json")
            continue

        profile = json.loads(profile_path.read_text())
        v2_data = json.loads(v2_data_path.read_text())
        backstory = backstory_path.read_text()[:800] if backstory_path.exists() else ""

        name = profile["name"]
        secret_dream = v2_data.get("backstory_data", {}).get("secret_dream", "")
        personality = v2_data.get("personality", {})
        core_traits = personality.get("core_traits", [])
        contradictions = personality.get("contradictions", [])

        print(f"  Generating secrets for {name}...")

        level_table = "\n".join(
            f"  #{num}  Level {lvl:>2}  {label}" for num, lvl, label in SECRET_LEVELS
        )

        prompt = f"""Generate 8 secrets for {name} that unlock progressively as a relationship deepens.

Character: {name}, {profile['age']}, {profile['occupation']}
Gender: {profile['gender']}
Backstory: {backstory}
Core traits: {', '.join(core_traits)}
Contradictions: {', '.join(contradictions)}
Secret dream: {secret_dream}

The secrets unlock at these levels with increasing emotional depth:
{level_table}

DEPTH PROGRESSION — what each level means:
1. Cute / quirky (L25): A harmless, endearing confession — a silly habit, guilty pleasure, or quirky ritual. Should make someone smile.
2. Light vulnerability (L35): Admitting something mildly embarrassing or a small insecurity. Still lighthearted but shows trust.
3. Insecurity (L45): A real insecurity they don't share easily — about their work, appearance, abilities, or social skills.
4. Family pain (L55): Something painful about their family — a difficult relationship, loss, or family secret that shaped them.
5. Deep fear (L65): A fear that goes beyond surface-level — fear of abandonment, failure, being truly known, etc.
6. Shame (L75): Something they're genuinely ashamed of — a past mistake, a part of themselves they hide, a regret.
7. Dark truth (L85): The darkest thing about them — could be a past event, a hidden side of their personality, something they've never told anyone.
8. Intimate / final (L95): The most vulnerable, intimate confession — ties together their journey, could reference their secret dream or deepest desire.

RULES:
- Each secret is 1-3 sentences of RAW CONTENT (the confession itself, not dialogue)
- Write as factual statements about the character, NOT in first person
- These will be wrapped in character voice by a separate LLM call at delivery time
- Make each secret specific to {name}'s world, occupation, and backstory
- Secrets should feel like a natural narrative arc — early ones could hint at later revelations
- The final secret should feel like a culmination — the thing they'd only tell someone they truly trust
- Do NOT make secrets about the user/reader — they're about {name}
- Keep each secret 20-60 words

Return ONLY a JSON array with exactly 8 objects:
[
  {{"secret_number": 1, "unlock_level": 25, "depth_label": "Cute / quirky", "content": "..."}},
  ...
]

No markdown, no explanation — just the JSON array."""

        response = client.messages.create(
            model="claude-sonnet-4-5-20250929",
            max_tokens=2000,
            messages=[{"role": "user", "content": prompt}],
        )

        response_text = response.content[0].text
        try:
            if response_text.strip().startswith("["):
                secrets = json.loads(response_text)
            else:
                import re
                json_match = re.search(r'```(?:json)?\s*(\[.*?\])\s*```', response_text, re.DOTALL)
                if json_match:
                    secrets = json.loads(json_match.group(1))
                else:
                    raise ValueError("Could not find JSON array")
        except (json.JSONDecodeError, ValueError) as e:
            print(f"    Error parsing response: {e}")
            print(f"    Response: {response_text[:300]}")
            continue

        if len(secrets) != 8:
            print(f"    Warning: expected 8 secrets, got {len(secrets)}")

        # Ensure correct structure
        for i, (num, lvl, label) in enumerate(SECRET_LEVELS):
            if i < len(secrets):
                secrets[i]["secret_number"] = num
                secrets[i]["unlock_level"] = lvl
                secrets[i]["depth_label"] = label

        text_dir = CHARACTERS_DIR / char_id / "text"
        text_dir.mkdir(parents=True, exist_ok=True)
        out_path = text_dir / "secrets.json"
        out_path.write_text(json.dumps(secrets, indent=2, ensure_ascii=False) + "\n")
        print(f"    Wrote {out_path.relative_to(PROJECT_ROOT)} ({len(secrets)} secrets)")


# =============================================================================
# Reward Catalog Flavor
# =============================================================================

# Required fields per catalog row `type`. Mirrors scripts/validate_rewards_flavor.ts.
REWARDS_REQUIRED_FIELDS = {
    "mode_unlock":       ["title", "character_voice_intro", "sample_line", "mode_photo_addon"],
    "photo_pack":        ["title", "character_desc", "scene_hint"],
    "milestone_credits": ["title", "character_voice_intro"],
    "feature_unlock":    ["title", "character_voice_intro"],
}


def _extract_personality_type(profile: dict, v2: dict) -> str:
    """Pull personality_type from profile or derive from v2 communication_block.

    Mirrors the derivation in generate_seed_sql.py so the prompt stays in sync
    with what actually ships to the DB.
    """
    pt = profile.get("personality_type") or ""
    if pt:
        return pt
    if v2:
        comm = (v2.get("system_prompt_fragments") or {}).get("communication_block", "") or ""
        import re
        m = re.search(r'Personality type:\s*([\w\- ]+?)(?:\s*[—\-]|$)', comm)
        if m:
            return m.group(1).strip()
    return ""


def cmd_generate_rewards_flavor(args):
    """Generate per-character rewards catalog flavor using Claude API.

    Output: characters/<id>/rewards_flavor.json — one entry per catalog
    flavor_key, with the per-type fields the validator expects. Missing fields
    fall back to the shared default flavor rather than failing the whole run.
    """
    try:
        import anthropic
    except ImportError:
        print("Error: anthropic package required. Install with: pip install anthropic")
        sys.exit(1)

    api_key = args.api_key or os.environ.get("ANTHROPIC_API_KEY")
    if not api_key:
        print("Error: ANTHROPIC_API_KEY required.")
        sys.exit(1)

    catalog_path = SHARED_DIR / "rewards_catalog.json"
    default_flavor_path = SHARED_DIR / "rewards_default_flavor.json"
    if not catalog_path.exists():
        print(f"Error: catalog not found at {catalog_path}")
        sys.exit(1)
    if not default_flavor_path.exists():
        print(f"Error: default flavor not found at {default_flavor_path}")
        sys.exit(1)

    catalog = json.loads(catalog_path.read_text())
    default_flavor = json.loads(default_flavor_path.read_text())

    char_ids = _resolve_characters(args.characters)
    client = anthropic.Anthropic(api_key=api_key)

    for char_id in char_ids:
        char_dir = CHARACTERS_DIR / char_id
        profile_path = char_dir / "profile.json"
        taste_path = char_dir / "taste_profile.json"
        out_path = char_dir / "rewards_flavor.json"

        if not profile_path.exists():
            print(f"  Skipping {char_id}: no profile.json")
            continue
        if not taste_path.exists():
            print(f"  Skipping {char_id}: no taste_profile.json (run generate-taste-profile first)")
            continue
        if out_path.exists() and not args.force:
            print(f"  Skipping {char_id}: rewards_flavor.json already exists (use --force)")
            continue

        profile = json.loads(profile_path.read_text())
        taste = json.loads(taste_path.read_text())
        v2 = {}
        v2_path = char_dir / "v2_data.json"
        if v2_path.exists():
            try:
                v2 = json.loads(v2_path.read_text())
            except json.JSONDecodeError:
                v2 = {}

        name = profile.get("name", char_id)
        personality_type = _extract_personality_type(profile, v2)
        bio_short = taste.get("bio_short", "")
        interests = taste.get("interests", [])
        favorites = taste.get("favorites", {})

        # Build the per-row prompt blocks. Compact JSON for payload + default
        # flavor — keeps token budget tight and the prompt scannable.
        catalog_blocks = []
        for row in catalog:
            flavor_key = row["flavor_key"]
            row_default = default_flavor.get(flavor_key, {})
            block = (
                f"flavor_key: {flavor_key}\n"
                f"type: {row['type']}\n"
                f"payload: {json.dumps(row.get('payload', {}), separators=(',', ':'))}\n"
                f"default flavor (rewrite in {name}'s voice — keep meaning, change diction):\n"
                f"{json.dumps(row_default, indent=2)}"
            )
            catalog_blocks.append(block)
        catalog_text = "\n\n".join(catalog_blocks)

        prompt = f"""You are writing flavor copy for a character in an AI chat product.
Each catalog reward needs per-character flavor — copy that sounds
like THIS character announcing/showing the reward.

CHARACTER
- name: {name}
- bio: {bio_short}
- personality: {personality_type or "(see interests + favorites)"}
- interests: {json.dumps(interests, ensure_ascii=False)}
- favorites: {json.dumps(favorites, ensure_ascii=False)}

REWARDS (write flavor for every entry — write IN this character's voice):

{catalog_text}

SCHEMA per type — output exactly these fields per flavor_key:
- mode_unlock:       {{"title": "...", "character_voice_intro": "...", "sample_line": "...", "mode_photo_addon": "..."}}
- photo_pack:        {{"title": "...", "character_desc": "...", "scene_hint": "..."}}
- milestone_credits: {{"title": "...", "character_voice_intro": "..."}}
- feature_unlock:    {{"title": "...", "character_voice_intro": "..."}}

GUIDELINES:
- character_voice_intro: 1-2 lines, in-character announcement of the reward. NOT a generic introduction. SHOULD reflect what THIS character would actually say given their personality and interests.
- sample_line (mode_unlock only): one example of a line in that mode's voice, AS this character. So a Vampire-mode sample for a tech-y nerd character would still feel tech-y, just darker/older/more atmospheric.
- mode_photo_addon (mode_unlock only): a SHORT (60-100 chars) ENGLISH string that nudges the photo gen prompt toward THIS character's take on the mode. Should NOT contradict or repeat the universal mode visual_patch — instead anchor in the character's location / profession / lifestyle. Examples: Lena (Berlin coder) + Vampire mode = "Berlin gothic, kreuzberg industrial, late night architecture". Maya (Monterey diver) + Vampire = "ocean noir, fog over Monterey bay, abalone-shell pendant".
- character_desc (photo_pack only): one line — what THIS character would actually be doing/showing in this pack. Pull from their taste_profile (city, hobbies, comfort_drink, place).
- scene_hint (photo_pack only): one short line in English, technical phrasing OK — visual hint for image generation. Concrete details (lighting, props, environment) help downstream photo-gen.
- title (all types): keep the universal name from the default unless there's an obvious character-specific override (rare — usually just keep the default title).
- Don't break the fourth wall ("you are an AI character"). Stay in voice.

OUTPUT: a single valid JSON object, top-level keys = flavor_keys, no markdown fences, no commentary.
Return ONLY the JSON."""

        print(f"\n  Generating rewards flavor for {name}...")

        try:
            response = client.messages.create(
                model="claude-sonnet-4-20250514",
                max_tokens=8000,
                messages=[{"role": "user", "content": prompt}],
            )
        except Exception as e:
            print(f"    Error calling Claude: {e}")
            continue

        response_text = response.content[0].text

        import re
        data = None
        try:
            text = response_text.strip()
            md_match = re.search(r'```(?:json)?\s*(\{.*\})\s*```', text, re.DOTALL)
            if md_match:
                text = md_match.group(1).strip()
            data = json.loads(text)
        except json.JSONDecodeError as e:
            print(f"    Error parsing response: {e}")
            dump = Path(f"/tmp/persona_rewards_flavor_{char_id}.txt")
            dump.write_text(response_text)
            print(f"    Response saved to {dump}")
            continue

        if not isinstance(data, dict):
            print(f"    Error: response is not a JSON object (got {type(data).__name__})")
            continue

        # Per-row validation. Missing flavor_key → fall back to default whole.
        # Missing field within a present flavor_key → fall back to default field.
        repaired = {}
        repair_notes = []
        for row in catalog:
            flavor_key = row["flavor_key"]
            row_type = row["type"]
            required = REWARDS_REQUIRED_FIELDS.get(row_type, [])
            row_default = default_flavor.get(flavor_key, {})
            entry = data.get(flavor_key)

            if not isinstance(entry, dict):
                repaired[flavor_key] = dict(row_default)
                repair_notes.append(f"{flavor_key}: missing entry, used default")
                continue

            fixed = {}
            for f in required:
                val = entry.get(f)
                if isinstance(val, str) and val.strip():
                    fixed[f] = val.strip()
                else:
                    fallback = row_default.get(f, "")
                    fixed[f] = fallback
                    repair_notes.append(f"{flavor_key}.{f}: missing, used default")
            # Preserve any extra fields the model added (not strictly required
            # but harmless — validator only checks required fields).
            for k, v in entry.items():
                if k not in fixed and isinstance(v, str) and v.strip():
                    fixed[k] = v.strip()
            repaired[flavor_key] = fixed

        # Pretty-print, sorted keys for stable diffs across reruns.
        out_path.write_text(
            json.dumps(repaired, indent=2, ensure_ascii=False, sort_keys=True) + "\n"
        )
        print(f"    Wrote {out_path.relative_to(PROJECT_ROOT)} ({len(repaired)} flavor entries)")
        if repair_notes:
            print(f"    Repaired {len(repair_notes)} field(s) from default flavor:")
            for note in repair_notes[:10]:
                print(f"      - {note}")
            if len(repair_notes) > 10:
                print(f"      ... and {len(repair_notes) - 10} more")


# =============================================================================
# Photo Chip Flavor (sub-spec D § 3.7)
# =============================================================================

# Curated chip override list per sub-spec D § 3.7. These are the 21 chips that
# get per-character flavor overrides. Universal scene-hint pools live in
# supabase/functions/_shared/photo_menu.ts and serve as visual-intent reference.
CURATED_PHOTO_CHIPS = [
    # Selfie (5)
    "selfie_late_night", "selfie_cafe", "selfie_walk", "selfie_after_gym", "selfie_pet",
    # Outfit (3)
    "outfit_streetwear", "outfit_party", "outfit_vintage",
    # Place (8)
    "place_room", "place_desk", "place_kitchen", "place_window", "place_favorite",
    "place_balcony", "place_cafe_nearby", "place_workspace",
    # Mood (5)
    "mood_cant_sleep", "mood_main_character", "mood_low_energy", "mood_melancholy",
    "mood_lonely_hours",
]

PHOTO_MENU_TS_PATH = (
    PROJECT_ROOT / "supabase" / "functions" / "_shared" / "photo_menu.ts"
)


def _has_pet(v2_data: dict) -> bool:
    """Return True if the character canonically owns a pet.

    Pet data lives in v2_data.life_details.pet across this repo (verified Nov
    2025 across all 32 characters). When no pet, the field is JSON null. The
    sub-spec D plan refers to this as 'canon.pet' loosely — the actual storage
    location is life_details.
    """
    if not isinstance(v2_data, dict):
        return False
    pet = (v2_data.get("life_details") or {}).get("pet")
    return isinstance(pet, dict) and bool(pet)


def chip_skip_for_canon(chip_id: str, v2_data: dict) -> bool:
    """Return True if this chip should be skipped given the character's canon.

    Currently only selfie_pet is conditional — skipped when the character has
    no pet. Other chips are universal.
    """
    if chip_id == "selfie_pet":
        return not _has_pet(v2_data)
    return False


def read_universal_scene_hints(chip_id: str) -> list[str]:
    """Parse photo_menu.ts and return the universal scene-hint pool for chip_id.

    photo_menu.ts holds five separate Record<string, string[]> blocks
    (SELFIE_SCENES, OUTFIT_SCENES, PLACE_SCENES, MOOD_SCENES, SPICY_SCENES).
    The chip_id prefix maps to the right block. We do a regex extraction
    because this is a build-time helper parsing TypeScript source, not runtime
    NL classification — it's safe and self-contained here.

    Returns [] if the chip_id isn't found.
    """
    if not PHOTO_MENU_TS_PATH.exists():
        return []
    src = PHOTO_MENU_TS_PATH.read_text(encoding="utf-8")
    import re

    # Match `chip_id: [` ... `],` at any indent. The DOTALL flag lets us
    # capture multi-line array bodies. We greedily-but-safely terminate at
    # the closing bracket on its own line followed by a comma.
    pattern = re.compile(
        rf'^\s*{re.escape(chip_id)}\s*:\s*\[(.*?)\n\s*\]\s*,',
        re.MULTILINE | re.DOTALL,
    )
    m = pattern.search(src)
    if not m:
        return []

    body = m.group(1)
    # Extract every double-quoted string literal in the array body. The TS
    # source uses plain double-quoted strings without escaped quotes inside
    # the scene hints, so a simple greedy match is fine.
    hints = re.findall(r'"([^"]+)"', body)
    return [h.strip() for h in hints if h.strip()]


def _build_chip_flavor_prompt(
    *, char_id: str, profile: dict, taste: dict, v2_data: dict, canon: dict,
    chip_id: str, universal_pool: list[str],
) -> str:
    """Build the per-chip Claude prompt for character-flavored chip overrides."""
    universal_examples = "\n".join(f"  - {h}" for h in universal_pool[:6])
    location = profile.get("city") or canon.get("current_city") or canon.get("home_base") or ""
    profession = canon.get("profession") or profile.get("occupation") or ""
    interests = ", ".join((taste.get("interests") or [])[:6])
    favorites = taste.get("favorites", {}) or {}
    music_field = favorites.get("music", "")
    if isinstance(music_field, list):
        music = ", ".join([m for m in music_field if m])
    else:
        music = str(music_field or "")
    personality_traits = taste.get("personality_traits") or {}
    comm_voice = ((v2_data.get("system_prompt_fragments") or {})
                  .get("communication_block", "") or "")[:300]
    display_name = profile.get("name") or profile.get("display_name") or char_id

    return f"""You are crafting a per-character flavor for a photo chip.

Character: {display_name} ({char_id})
Location: {location}
Profession: {profession}
Interests: {interests}
Music taste: {music}
Personality: {json.dumps(personality_traits, ensure_ascii=False)}
Voice/tone reference: {comm_voice}

Photo chip ID: {chip_id}
This is a fast-action photo request. The universal pool gives you the visual VIBE/INTENT
the chip captures. Don't copy these — they're for inspiration of the kind of picture:

{universal_examples}

Your task: generate a CHARACTER-SPECIFIC version of this chip. Output STRICT JSON:

{{
  "label": "...",          # short character-flavored chip title (RU or EN, follow character's primary language). Max 30 chars.
  "user_message": "...",   # what the user sends in chat when they tap this chip. RU primary, casual. Max 80 chars.
  "scene_hints": [
    "...",   # English. ~80-120 chars. Specific to character's location, profession, lifestyle. Anchored in this character's world.
    "...",
    "...",
    "..."
  ]
}}

scene_hints rules:
- 4 variants, all distinct
- English (server-side image gen prompt language)
- Each hint is 80-120 characters
- Mention character's actual location/setup/objects (Berlin apartment, IDE editor, dive log, watercolor brushes, etc.)
- Don't mention the character's name in the hint
- Preserve photographic realism (no surreal/illustration)
- The visual intent must still match the chip name — {chip_id} should still recognizably read as that chip

Output ONLY the JSON object, no preamble or commentary.
"""


def cmd_generate_photo_chip_flavor(args):
    """Generate per-character chip flavor for the 21 curated chips (sub-spec D § 3.7).

    Output: characters/<id>/photo_chip_flavor.json — one entry per chip_id with
    {label, user_message, scene_hints[4]}. selfie_pet is skipped for petless
    characters. If Claude fails on a single chip, log and continue — never
    crash the whole batch.
    """
    try:
        import anthropic
    except ImportError:
        print("Error: anthropic package required. Install with: pip install anthropic")
        sys.exit(1)

    api_key = args.api_key or os.environ.get("ANTHROPIC_API_KEY")
    if not api_key:
        print("Error: ANTHROPIC_API_KEY required.")
        sys.exit(1)

    char_ids = _resolve_characters(args.characters)
    client = anthropic.Anthropic(api_key=api_key)

    import re

    for char_id in char_ids:
        char_dir = CHARACTERS_DIR / char_id
        out_path = char_dir / "photo_chip_flavor.json"

        if not char_dir.exists():
            print(f"  Skipping {char_id}: character directory not found")
            continue
        if out_path.exists() and not args.force:
            print(f"[skip] {char_id} (file exists, use --force to overwrite)")
            continue

        profile_path = char_dir / "profile.json"
        taste_path = char_dir / "taste_profile.json"
        v2_path = char_dir / "v2_data.json"

        if not profile_path.exists():
            print(f"  Skipping {char_id}: no profile.json")
            continue

        profile = json.loads(profile_path.read_text())
        taste = {}
        if taste_path.exists():
            try:
                taste = json.loads(taste_path.read_text())
            except json.JSONDecodeError:
                taste = {}
        v2_data = {}
        if v2_path.exists():
            try:
                v2_data = json.loads(v2_path.read_text())
            except json.JSONDecodeError:
                v2_data = {}
        canon = (v2_data.get("canon") or {}) if isinstance(v2_data, dict) else {}

        print(f"\n  Generating photo chip flavor for {profile.get('name', char_id)}...")

        result = {}
        for chip_id in CURATED_PHOTO_CHIPS:
            if chip_skip_for_canon(chip_id, v2_data):
                print(f"[skip] {char_id}/{chip_id} (canon mismatch — no pet)")
                continue

            universal_pool = read_universal_scene_hints(chip_id)
            prompt = _build_chip_flavor_prompt(
                char_id=char_id, profile=profile, taste=taste,
                v2_data=v2_data, canon=canon, chip_id=chip_id,
                universal_pool=universal_pool,
            )

            try:
                response = client.messages.create(
                    model="claude-sonnet-4-20250514",
                    max_tokens=1500,
                    messages=[{"role": "user", "content": prompt}],
                )
                response_text = response.content[0].text.strip()
                # Strip optional markdown fences.
                md_match = re.search(r'```(?:json)?\s*(\{.*\})\s*```', response_text, re.DOTALL)
                if md_match:
                    response_text = md_match.group(1).strip()
                chip_flavor = json.loads(response_text)

                # Schema sanity — fail this chip (not the batch) on malformed.
                missing = [k for k in ("label", "user_message", "scene_hints")
                           if k not in chip_flavor]
                if missing:
                    raise ValueError(f"missing keys: {missing}")
                if (not isinstance(chip_flavor.get("scene_hints"), list)
                        or len(chip_flavor["scene_hints"]) < 1):
                    raise ValueError("scene_hints must be a non-empty list")

                result[chip_id] = chip_flavor
                print(f"[ok] {char_id}/{chip_id}")
            except Exception as e:
                # Log and continue — don't crash the whole batch on a single
                # parse error / API hiccup. Coordinator can rerun --force on
                # specific characters if needed.
                print(f"[err] {char_id}/{chip_id}: {e}")
                continue

        # Guard against empty-result clobber: if every chip failed (e.g.
        # transient API outage during a --force rerun), don't overwrite a
        # previously good photo_chip_flavor.json with an empty {}. Keep the
        # existing file and warn so the coordinator knows to retry.
        if not result:
            print(f"[warn] {char_id}: all chips failed, keeping existing {out_path.name} (if any)")
            continue

        # Write whatever we got, even partial. Keys sorted for stable diffs.
        out_path.write_text(
            json.dumps(result, indent=2, ensure_ascii=False, sort_keys=True) + "\n"
        )
        print(f"[wrote] {out_path.relative_to(PROJECT_ROOT)} ({len(result)} chips)")


# =============================================================================
# Helpers
# =============================================================================

def _resolve_characters(raw: list[str]) -> list[str]:
    """Resolve 'all' to actual character IDs."""
    if raw == ["all"] or "all" in raw:
        return sorted([
            d.name for d in CHARACTERS_DIR.iterdir()
            if d.is_dir() and not d.name.startswith("_") and d.name not in ("scripts", "output")
        ])
    return raw


# =============================================================================
# CLI
# =============================================================================

def build_parser():
    p = argparse.ArgumentParser(
        description="Persona AI — Text Content Generator",
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    p.add_argument("--verbose", "-v", action="store_true")
    sub = p.add_subparsers(dest="command", required=True)

    # validate
    val = sub.add_parser("validate", help="Check all required files exist with correct schemas")
    val.add_argument("--characters", nargs="+", default=["all"])

    # generate
    gen = sub.add_parser("generate", help="Create a new character using Claude API")
    gen.add_argument("--name", required=True, help="Character name")
    gen.add_argument("--concept", required=True, help="Character concept/occupation")
    gen.add_argument("--api-key", help="Anthropic API key")
    gen.add_argument("--force", action="store_true", help="Overwrite existing directory")

    # randomize-pets
    pets = sub.add_parser("randomize-pets", help="Assign random pets from shared pool")
    pets.add_argument("--characters", nargs="+", required=True)
    pets.add_argument("--force", action="store_true", help="Overwrite existing pet data")
    pets.add_argument("--no-pet-chance", type=float, default=0.2,
                      help="Probability of no pet (default: 0.2)")

    # generate-milestones
    ms = sub.add_parser("generate-milestones", help="Generate per-path milestones using Claude API")
    ms.add_argument("--character", required=True, help="Character ID")
    ms.add_argument("--api-key", help="Anthropic API key")

    # generate-v2
    v2 = sub.add_parser("generate-v2", help="Generate V2 structured data using Claude API")
    v2.add_argument("--character", required=True, help="Character ID")
    v2.add_argument("--api-key", help="Anthropic API key")
    v2.add_argument("--force", action="store_true", help="Overwrite existing v2_data.json")

    # generate-taste-profile
    tp = sub.add_parser("generate-taste-profile", help="Generate cultural taste profile (favorites, interests, bio)")
    tp.add_argument("--characters", nargs="+", default=["all"], help="Character IDs (or 'all')")
    tp.add_argument("--api-key", help="Anthropic API key")
    tp.add_argument("--force", action="store_true", help="Overwrite existing taste_profile.json")

    # generate-level-hints
    lh = sub.add_parser("generate-level-hints", help="Generate per-path level hints for non-milestone levels")
    lh.add_argument("--characters", nargs="+", default=["all"], help="Character IDs (or 'all')")
    lh.add_argument("--api-key", help="Anthropic API key")

    # generate-secrets
    sec = sub.add_parser("generate-secrets", help="Generate 8 unlockable secrets per character")
    sec.add_argument("--characters", nargs="+", default=["all"], help="Character IDs (or 'all')")
    sec.add_argument("--api-key", help="Anthropic API key")

    # generate-rewards-flavor
    rf = sub.add_parser("generate-rewards-flavor",
                        help="Generate per-character reward catalog flavor (mode/pack/milestone/feature)")
    rf.add_argument("--characters", nargs="+", default=["all"], help="Character IDs (or 'all')")
    rf.add_argument("--api-key", help="Anthropic API key")
    rf.add_argument("--force", action="store_true", help="Overwrite existing rewards_flavor.json")

    # generate-photo-chip-flavor (sub-spec D § 3.7)
    pcf = sub.add_parser(
        "generate-photo-chip-flavor",
        help="Generate per-character chip flavor overrides for the 21 curated chips",
    )
    pcf.add_argument(
        "--characters", nargs="+", default=["all"],
        help="Character IDs (space-separated), or 'all' for every character in characters/",
    )
    pcf.add_argument("--api-key", help="Anthropic API key")
    pcf.add_argument(
        "--force", action="store_true",
        help="Overwrite existing photo_chip_flavor.json",
    )

    return p


def main():
    parser = build_parser()
    args = parser.parse_args()

    if args.command == "validate":
        cmd_validate(args)
    elif args.command == "generate":
        cmd_generate(args)
    elif args.command == "randomize-pets":
        cmd_randomize_pets(args)
    elif args.command == "generate-milestones":
        cmd_generate_milestones(args)
    elif args.command == "generate-v2":
        cmd_generate_v2(args)
    elif args.command == "generate-taste-profile":
        cmd_generate_taste_profile(args)
    elif args.command == "generate-level-hints":
        cmd_generate_level_hints(args)
    elif args.command == "generate-secrets":
        cmd_generate_secrets(args)
    elif args.command == "generate-rewards-flavor":
        cmd_generate_rewards_flavor(args)
    elif args.command == "generate-photo-chip-flavor":
        cmd_generate_photo_chip_flavor(args)


if __name__ == "__main__":
    main()
