#!/usr/bin/env python3
"""Generate SQL UPDATE statements to populate communication_styles.examples from JSON files."""

import json
import os

STYLES_DIR = os.path.dirname(os.path.abspath(__file__))

# Map JSON filename → DB slug
SLUG_MAP = {
    "flirty": "flirty",
    "sarcastic": "sarcastic",
    "supportive": "supportive",
    "intimate": "intimate",
    "intellectual": "intellectual",
    "mysterious": "mysterious",
    "chaotic": "chaotic",
    "provocative": "provocative",
    "chill": "chill",
    "anime": "anime",
    "gen_z": "gen_z",
    "astrology": "astrology",
    "bollywood": "bollywood",
    "yoda": "yoda",
    "shakespeare": "shakespeare",
    "noir": "noir",
    "pirate": "pirate",
    "vampire": "vampire",
    "poet": "poet",
    "boss": "boss",
    "cowboy": "cowboy",
    "detective": "detective",
    "mafia": "mafia",
    "mentor": "mentor",
    "nerd": "nerd",
    "rockstar": "rockstar",
    "royalty": "royalty",
    "samurai": "samurai",
}

def generate_sql():
    statements = []
    for filename, slug in SLUG_MAP.items():
        filepath = os.path.join(STYLES_DIR, f"{filename}.json")
        if not os.path.exists(filepath):
            print(f"WARNING: {filepath} not found, skipping")
            continue

        with open(filepath) as f:
            data = json.load(f)

        examples = {}
        for key in data:
            if key in ("style", "description"):
                continue
            examples[key] = data[key]

        examples_json = json.dumps(examples, ensure_ascii=False)
        # Escape single quotes for SQL
        examples_sql = examples_json.replace("'", "''")

        statements.append(
            f"UPDATE communication_styles SET examples = '{examples_sql}'::jsonb WHERE slug = '{slug}';"
        )

    return "\n".join(statements)

if __name__ == "__main__":
    sql = generate_sql()
    print(sql)

    # Also write to file
    output_path = os.path.join(STYLES_DIR, "seed_examples.sql")
    with open(output_path, "w") as f:
        f.write("-- Auto-generated from conversation_styles/*.json\n")
        f.write("-- Run: psql $DATABASE_URL < conversation_styles/seed_examples.sql\n\n")
        f.write(sql)
        f.write("\n")
    print(f"\nWritten to {output_path}")
