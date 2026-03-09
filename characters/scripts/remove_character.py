#!/usr/bin/env python3
"""
Remove a character completely from all sources.

Usage:
    python characters/scripts/remove_character.py <character_id>
    python characters/scripts/remove_character.py <character_id> --yes  # skip confirmation

Steps performed:
    1. Delete all dependent data from remote Supabase DB
    2. Remove character directory from persona-characters
    3. Remove from character_order.json
    4. Remove Flutter asset directory from persona_ai
    5. Remove from pubspec.yaml
    6. Regenerate seed.sql
    7. Deploy seed to remote
"""

import json
import os
import re
import shutil
import subprocess
import sys
import urllib.parse
from pathlib import Path

CHARACTERS_DIR = Path(__file__).resolve().parent.parent
PROJECT_ROOT = CHARACTERS_DIR.parent
FLUTTER_APP_DIR = PROJECT_ROOT.parent / "persona_ai"

# Load .env
try:
    from dotenv import load_dotenv
    for d in [PROJECT_ROOT, CHARACTERS_DIR / "scripts", Path.cwd()]:
        env_file = d / ".env"
        if env_file.exists():
            load_dotenv(env_file)
except ImportError:
    pass


def get_db_url():
    """Derive DATABASE_URL from env vars."""
    url = os.environ.get("DATABASE_URL")
    if url:
        return url
    supabase_url = os.environ.get("SUPABASE_URL", "")
    db_password = os.environ.get("SUPABASE_DATABASE_PASSWORD", "")
    if supabase_url and db_password:
        # Extract project ref from https://xxx.supabase.co
        ref = supabase_url.replace("https://", "").split(".")[0]
        encoded_pw = urllib.parse.quote(db_password, safe="")
        return f"postgresql://postgres:{encoded_pw}@db.{ref}.supabase.co:5432/postgres"
    print("ERROR: Cannot determine DATABASE_URL. Set it in .env or ensure SUPABASE_URL + SUPABASE_DATABASE_PASSWORD are set.")
    sys.exit(1)


def delete_from_db(char_id: str, db_url: str) -> bool:
    """Delete character and all dependent data from remote Supabase."""
    sql = f"""
BEGIN;
DELETE FROM messages WHERE conversation_id IN (
  SELECT id FROM conversations WHERE character_id = '{char_id}'
);
DELETE FROM conversation_summaries WHERE character_id = '{char_id}';
DELETE FROM conversations WHERE character_id = '{char_id}';
DELETE FROM relationship_levels WHERE character_id = '{char_id}';
DELETE FROM character_memories WHERE character_id = '{char_id}';
DELETE FROM gallery_unlocks WHERE character_id = '{char_id}';
DELETE FROM character_diary_entries WHERE character_id = '{char_id}';
DELETE FROM character_photos WHERE character_id = '{char_id}';
DELETE FROM character_drop_members WHERE character_id = '{char_id}';
DELETE FROM primary_companion_log WHERE character_id = '{char_id}';
DELETE FROM primary_companion_log WHERE previous_character_id = '{char_id}';
DELETE FROM proactive_message_log WHERE character_id = '{char_id}';
UPDATE messenger_links SET active_character_id = NULL WHERE active_character_id = '{char_id}';
UPDATE profiles SET primary_character_id = NULL WHERE primary_character_id = '{char_id}';
UPDATE profiles SET last_active_character_id = NULL WHERE last_active_character_id = '{char_id}';
UPDATE profiles SET liked_character_ids = array_remove(liked_character_ids, '{char_id}')
  WHERE '{char_id}' = ANY(liked_character_ids);
DELETE FROM characters WHERE id = '{char_id}';
COMMIT;
"""
    try:
        result = subprocess.run(
            ["psql", db_url, "-c", sql],
            capture_output=True, text=True, timeout=30,
        )
        if result.returncode != 0:
            print(f"  DB error: {result.stderr.strip()}")
            return False
        print(f"  DB: deleted {char_id} and all dependent data")
        return True
    except FileNotFoundError:
        print("  ERROR: psql not found. Install with: brew install libpq && brew link --force libpq")
        return False


def remove_from_character_order(char_id: str):
    """Remove from character_order.json."""
    order_path = CHARACTERS_DIR / "_shared" / "character_order.json"
    if not order_path.exists():
        return
    order = json.loads(order_path.read_text())
    if char_id in order:
        order.remove(char_id)
        order_path.write_text(json.dumps(order, indent=2) + "\n")
        print(f"  character_order.json: removed {char_id}")
    else:
        print(f"  character_order.json: {char_id} not found (skipped)")


def remove_character_dir(char_id: str):
    """Remove character directory from persona-characters."""
    char_dir = CHARACTERS_DIR / char_id
    if char_dir.exists():
        shutil.rmtree(char_dir)
        print(f"  persona-characters: removed {char_dir.name}/")
    else:
        print(f"  persona-characters: {char_id}/ not found (skipped)")


def remove_flutter_assets(char_id: str):
    """Remove Flutter asset directory and pubspec.yaml entry."""
    asset_dir = FLUTTER_APP_DIR / "assets" / "images" / "characters" / char_id
    if asset_dir.exists():
        shutil.rmtree(asset_dir)
        print(f"  Flutter assets: removed {char_id}/")
    else:
        print(f"  Flutter assets: {char_id}/ not found (skipped)")

    pubspec = FLUTTER_APP_DIR / "pubspec.yaml"
    if pubspec.exists():
        content = pubspec.read_text()
        line = f"    - assets/images/characters/{char_id}/\n"
        if line in content:
            content = content.replace(line, "")
            pubspec.write_text(content)
            print(f"  pubspec.yaml: removed {char_id} entry")
        else:
            print(f"  pubspec.yaml: {char_id} entry not found (skipped)")


def regenerate_seed():
    """Regenerate seed.sql."""
    try:
        result = subprocess.run(
            [sys.executable, str(CHARACTERS_DIR / "scripts" / "generate_seed_sql.py")],
            capture_output=True, text=True, timeout=60,
            cwd=str(PROJECT_ROOT),
        )
        if result.returncode == 0:
            print("  seed.sql: regenerated")
        else:
            print(f"  seed.sql: generation failed — {result.stderr.strip()}")
            return False
    except Exception as e:
        print(f"  seed.sql: generation failed — {e}")
        return False
    return True


def deploy_seed():
    """Deploy seed to remote."""
    try:
        result = subprocess.run(
            [str(PROJECT_ROOT / "scripts" / "deploy_remote.sh"), "--seed-only"],
            capture_output=True, text=True, timeout=120,
            cwd=str(PROJECT_ROOT),
        )
        if result.returncode == 0:
            print("  Remote: seed deployed")
        else:
            print(f"  Remote: deploy failed — {result.stderr.strip()}")
            return False
    except Exception as e:
        print(f"  Remote: deploy failed — {e}")
        return False
    return True


def main():
    if len(sys.argv) < 2:
        print("Usage: python remove_character.py <character_id> [--yes]")
        sys.exit(1)

    char_id = sys.argv[1].lower().strip()
    auto_confirm = "--yes" in sys.argv

    # Validate
    char_dir = CHARACTERS_DIR / char_id
    if not char_dir.exists():
        print(f"Character '{char_id}' directory not found at {char_dir}")
        # Still proceed — might exist only in DB
        if not auto_confirm:
            resp = input("Continue with DB + Flutter cleanup anyway? [y/N] ")
            if resp.lower() != "y":
                print("Aborted.")
                sys.exit(0)

    profile_path = char_dir / "profile.json" if char_dir.exists() else None
    name = char_id
    if profile_path and profile_path.exists():
        profile = json.loads(profile_path.read_text())
        name = profile.get("name", char_id)

    print(f"\n  Removing character: {name} ({char_id})")
    print(f"  ─────────────────────────────────────")

    if not auto_confirm:
        resp = input(f"\n  This will permanently delete {name} from DB, both repos, and deploy. Continue? [y/N] ")
        if resp.lower() != "y":
            print("  Aborted.")
            sys.exit(0)

    print()
    db_url = get_db_url()
    delete_from_db(char_id, db_url)
    remove_character_dir(char_id)
    remove_from_character_order(char_id)
    remove_flutter_assets(char_id)
    regenerate_seed()
    deploy_seed()

    print(f"\n  Done. {name} ({char_id}) completely removed.\n")


if __name__ == "__main__":
    main()
