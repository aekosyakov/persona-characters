#!/usr/bin/env python3
"""
Persona AI — Character Pipeline Orchestrator

Orchestrates the character data pipeline: validate → v2data → codegen → avatars.

Commands:
    pipeline.py validate
    pipeline.py sync --phases validate codegen
    pipeline.py sync --characters ren --phases v2data codegen
    pipeline.py create --name "Iris" --concept "forensic botanist"
    pipeline.py select-reference --character ren --variant 1
    pipeline.py post-reference --character ren
    pipeline.py deploy --character ren

Full flow for new character:
    1. generate_text.py generate --name "Ren" --concept "..."
    2. generate_text.py generate-milestones --character ren
    3. pipeline.py sync --character ren --phases validate v2data codegen avatars
    4. USER: review avatars, pick best
    5. pipeline.py select-reference --character ren --variant 1
    6. pipeline.py post-reference --character ren
    7. pipeline.py deploy --character ren
"""

import argparse
import json
import subprocess
import sys
import time
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent
SCRIPTS_DIR = PROJECT_ROOT / "characters" / "scripts"
CHARACTERS_DIR = PROJECT_ROOT / "characters"

PYTHON = sys.executable

ALL_PHASES = ["validate", "v2data", "codegen", "avatars"]


def run_script(script_name: str, args: list[str], description: str) -> bool:
    """Run a Python script and return success status."""
    cmd = [PYTHON, str(SCRIPTS_DIR / script_name)] + args

    print(f"\n{'─' * 60}")
    print(f"  {description}")
    print(f"  $ {' '.join(cmd)}")
    print(f"{'─' * 60}")

    start = time.time()
    result = subprocess.run(cmd, cwd=str(PROJECT_ROOT))
    elapsed = time.time() - start

    status = "OK" if result.returncode == 0 else "FAILED"
    print(f"\n  [{status}] {description} ({elapsed:.1f}s)")

    return result.returncode == 0


def run_command(cmd: list[str], description: str) -> bool:
    """Run an arbitrary command and return success status."""
    print(f"\n{'─' * 60}")
    print(f"  {description}")
    print(f"  $ {' '.join(cmd)}")
    print(f"{'─' * 60}")

    start = time.time()
    result = subprocess.run(cmd, cwd=str(PROJECT_ROOT))
    elapsed = time.time() - start

    status = "OK" if result.returncode == 0 else "FAILED"
    print(f"\n  [{status}] {description} ({elapsed:.1f}s)")

    return result.returncode == 0


# =============================================================================
# Pipeline phases
# =============================================================================

def phase_validate(characters: list[str]) -> bool:
    """Run validation on character data."""
    args = ["validate"]
    if characters:
        args += ["--characters"] + characters
    return run_script("generate_text.py", args, "Validating character data")


def phase_v2data(characters: list[str], force: bool = False) -> bool:
    """Generate V2 structured data for characters using Claude API."""
    success = True
    targets = characters or _discover_characters_without_v2()

    if not targets:
        print("\n  No characters need V2 data generation.")
        return True

    for char_id in targets:
        v2_path = CHARACTERS_DIR / char_id / "v2_data.json"
        if v2_path.exists() and not force:
            print(f"\n  [{char_id}] v2_data.json exists, skipping (use --force to regenerate)")
            continue

        args = ["generate-v2", "--character", char_id]
        if force:
            args.append("--force")
        ok = run_script("generate_text.py", args, f"Generating V2 data for {char_id}")
        success = success and ok

    return success


def phase_codegen(characters: list[str]) -> bool:
    """Generate SQL from JSON. The Flutter app loads data from Supabase at runtime."""
    # Generate seed.sql (always regenerate ALL characters for consistency)
    args = []
    if characters:
        args += ["--characters"] + characters
    return run_script("generate_seed_sql.py", args, "Generating seed.sql")


def phase_avatars(characters: list[str], dry_run: bool = False) -> bool:
    """Generate 5 avatar candidates for characters (user picks reference)."""
    args = ["--types", "avatar_default", "--variations", "5", "--provider", "gemini"]
    if characters:
        args += ["--characters"] + characters
    if dry_run:
        args.append("--dry-run")
    return run_script("generate_images.py", args, "Generating avatar candidates (5 variations)")


# =============================================================================
# Commands
# =============================================================================

def cmd_validate(args):
    """Validate all character data."""
    characters = _resolve_characters(args.characters) if hasattr(args, 'characters') else []
    ok = phase_validate(characters)
    sys.exit(0 if ok else 1)


def cmd_sync(args):
    """Sync phases: regenerate code/images from JSON."""
    characters = _resolve_characters(args.characters) if args.characters else []
    phases = ALL_PHASES if "all" in args.phases else args.phases

    print(f"\nPersona AI Pipeline — Sync")
    print(f"=" * 60)
    if characters:
        print(f"  Characters: {', '.join(characters)}")
    else:
        print(f"  Characters: all")
    print(f"  Phases: {', '.join(phases)}")
    print(f"=" * 60)

    results = {}

    for phase in ALL_PHASES:
        if phase not in phases:
            continue

        if phase == "validate":
            results[phase] = phase_validate(characters)
            if not results[phase]:
                print(f"\nValidation failed — stopping pipeline.")
                _print_summary(results)
                sys.exit(1)

        elif phase == "v2data":
            results[phase] = phase_v2data(characters, force=args.force)

        elif phase == "codegen":
            results[phase] = phase_codegen(characters)

        elif phase == "avatars":
            results[phase] = phase_avatars(characters, dry_run=args.dry_run)

    _print_summary(results)
    sys.exit(0 if all(results.values()) else 1)


def cmd_create(args):
    """Create a new character and run the pipeline."""
    phases = ALL_PHASES if "all" in args.phases else args.phases
    char_id = args.name.lower().replace(" ", "_")

    print(f"\nPersona AI Pipeline — Create Character")
    print(f"=" * 60)
    print(f"  Name: {args.name}")
    print(f"  Concept: {args.concept}")
    print(f"  Phases: {', '.join(phases)}")
    print(f"=" * 60)

    # Step 1: Generate character via Claude API
    gen_args = ["generate", "--name", args.name, "--concept", args.concept]
    if args.force:
        gen_args.append("--force")
    ok = run_script("generate_text.py", gen_args, f"Generating character: {args.name}")
    if not ok:
        print("\nCharacter generation failed.")
        sys.exit(1)

    # Step 2: Generate milestones
    ms_args = ["generate-milestones", "--character", char_id]
    ok = run_script("generate_text.py", ms_args, f"Generating milestones for {args.name}")
    if not ok:
        print("\nMilestone generation failed (continuing).")

    # Step 2b: Generate level hints
    run_script("generate_text.py",
               ["generate-level-hints", "--character", char_id],
               f"Generating level hints for {args.name}")

    # Step 2c: Generate secrets
    run_script("generate_text.py",
               ["generate-secrets", "--character", char_id],
               f"Generating secrets for {args.name}")

    # Step 2d: Generate gallery manifest (5 initial images)
    run_script("add_gallery_images.py",
               ["--count", "5", "--characters", char_id],
               f"Generating gallery entries for {args.name}")

    # Step 2e: Fix gallery levels
    run_script("fix_gallery_levels.py", [],
               f"Fixing gallery levels")

    # Step 2f: Create chat_photos_manifest.json if missing
    chat_photos_path = CHARACTERS_DIR / char_id / "chat_photos_manifest.json"
    if not chat_photos_path.exists():
        chat_photos_path.write_text(json.dumps({
            "selfie": [{"alt": "casual selfie, warm smile", "style": "natural candid photograph"}],
            "neutral": [{"alt": "looking at phone, relaxed expression", "style": "natural candid photograph"}],
        }, indent=2) + "\n")
        print(f"\n  Created default chat_photos_manifest.json for {args.name}")

    # Step 2g: Add to character_order.json if missing
    order_path = CHARACTERS_DIR / "_shared" / "character_order.json"
    if order_path.exists():
        order = json.loads(order_path.read_text())
        if char_id not in order:
            order.append(char_id)
            order_path.write_text(json.dumps(order, indent=2) + "\n")
            print(f"\n  Added {char_id} to character_order.json")

    # Step 3: Run pipeline phases
    results = {}

    if "validate" in phases:
        results["validate"] = phase_validate([char_id])
        if not results["validate"]:
            print("\nValidation failed — fix issues before continuing.")
            _print_summary(results)
            sys.exit(1)

    if "v2data" in phases:
        results["v2data"] = phase_v2data([char_id], force=args.force)

    # Generate taste profile (after v2data, before codegen)
    if "v2data" in phases or "codegen" in phases:
        tp_ok = run_script("generate_text.py",
                           ["generate-taste-profile", "--characters", char_id, "--force"],
                           f"Generating taste profile for {args.name}")
        results["taste-profile"] = tp_ok

    if "codegen" in phases:
        results["codegen"] = phase_codegen([])  # Regenerate ALL (new char needs to be in the output)

    if "avatars" in phases:
        results["avatars"] = phase_avatars([char_id], dry_run=args.dry_run)
        if results["avatars"] and not args.dry_run:
            imgs_dir = CHARACTERS_DIR / char_id / "images" / "avatar_default"
            print(f"\n  Avatar candidates generated in: {imgs_dir}")
            print(f"  Next: review the candidates and run:")
            print(f"    python scripts/pipeline.py select-reference --character {char_id} --variant N")

    _print_summary(results)
    sys.exit(0 if all(results.values()) else 1)


def cmd_select_reference(args):
    """Copy a chosen avatar candidate as the reference image + create avatar.jpg + add to gallery."""
    import shutil
    from PIL import Image

    cid = args.character
    v = args.variant
    candidates_dir = CHARACTERS_DIR / cid / "images" / "avatar_default"
    ref_path = CHARACTERS_DIR / cid / "images" / "reference.png"

    # Find the original-size candidate
    src = candidates_dir / f"v{v}_original_1024x1024.png"
    if not src.exists():
        for p in candidates_dir.glob(f"v{v}_original_*"):
            src = p
            break
    if not src.exists():
        print(f"Error: candidate v{v} not found in {candidates_dir}")
        sys.exit(1)

    shutil.copy2(src, ref_path)
    print(f"\n  Reference image set: {ref_path}")
    print(f"  Source: {src.name}")

    # Create avatar.jpg from reference (default avatar = reference image)
    special_dir = CHARACTERS_DIR / cid / "images" / "special"
    special_dir.mkdir(parents=True, exist_ok=True)
    avatar_path = special_dir / "avatar.jpg"
    img = Image.open(ref_path)
    img.save(avatar_path, "JPEG", quality=90)
    print(f"  Avatar created: {avatar_path}")

    # Add reference as first gallery image
    _add_reference_to_gallery(cid, ref_path)

    print(f"\n  Next steps:")
    print(f"    python scripts/pipeline.py post-reference --character {cid}")


def cmd_post_reference(args):
    """Generate all images that require the reference: gallery images."""
    cid = args.character
    ref_path = CHARACTERS_DIR / cid / "images" / "reference.png"

    if not ref_path.exists():
        print(f"Error: no reference.png for '{cid}'. Run select-reference first.")
        sys.exit(1)

    print(f"\nPersona AI Pipeline — Post-Reference ({cid})")
    print(f"=" * 60)
    print(f"  Character: {cid}")
    print(f"  Reference: {ref_path}")
    if args.dry_run:
        print(f"  Mode: DRY RUN")
    print(f"=" * 60)

    results = {}

    # Gallery images
    gallery_args = ["--characters", cid]
    if args.dry_run:
        gallery_args.append("--dry-run")
    results["gallery"] = run_script("generate_gallery.py", gallery_args,
                                     f"Generating gallery images for {cid}")

    _print_summary(results)
    sys.exit(0 if all(results.values()) else 1)


def cmd_deploy(args):
    """Deploy character: regenerate seed SQL, apply to DB, upload images to Supabase Storage."""
    cid = args.character

    print(f"\nPersona AI Pipeline — Deploy ({cid})")
    print(f"=" * 60)
    print(f"  Character: {cid}")
    print(f"=" * 60)

    results = {}

    # 1. Regenerate seed.sql
    results["codegen"] = phase_codegen([])

    # 2. Apply seed.sql to remote Supabase
    seed_path = PROJECT_ROOT / "supabase" / "seed.sql"
    deploy_script = PROJECT_ROOT / "scripts" / "deploy_remote.sh"
    if seed_path.exists() and deploy_script.exists():
        results["seed-sql"] = run_command(
            ["bash", str(deploy_script), "--seed-only"],
            "Deploying seed SQL to remote (deploy_remote.sh --seed-only)"
        )
    elif seed_path.exists():
        print("\n  Warning: deploy_remote.sh not found, falling back to local reset")
        results["seed-sql"] = run_command(
            ["supabase", "db", "reset"],
            "Applying seed SQL (supabase db reset)"
        )
    else:
        print("\n  Warning: seed.sql not found, skipping database seed")
        results["seed-sql"] = False

    # 3. Upload images to Supabase Storage
    if args.skip_upload:
        print("\n  Skipping image upload (--skip-upload)")
        results["upload"] = True
    else:
        results["upload"] = _upload_images(cid, dry_run=args.dry_run)

    _print_summary(results)
    sys.exit(0 if all(results.values()) else 1)


def _upload_images(cid: str, dry_run: bool = False) -> bool:
    """Upload character images to Supabase Storage buckets."""
    import os

    supabase_url = os.environ.get("SUPABASE_URL", "")
    service_key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")

    if not supabase_url or not service_key:
        # Try loading from .env files
        try:
            from dotenv import load_dotenv
            for name in [".env", ".env.development", ".env.production"]:
                env_path = PROJECT_ROOT / name
                if env_path.exists():
                    load_dotenv(env_path)
                    supabase_url = os.environ.get("SUPABASE_URL", supabase_url)
                    service_key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", service_key)
        except ImportError:
            pass

    if not supabase_url or not service_key:
        print("\n  Error: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY required for image upload.")
        print("  Set them in environment or .env file.")
        return False

    char_dir = CHARACTERS_DIR / cid / "images"
    profile_path = CHARACTERS_DIR / cid / "profile.json"
    profile = json.loads(profile_path.read_text()) if profile_path.exists() else {}
    pet_name = (profile.get("pet", {}).get("name") or "pet").lower()

    # Build upload mapping: (local_path, bucket, remote_path)
    uploads = []

    # character-images bucket (public)
    special_dir = char_dir / "special"
    public_images = {
        "avatar.jpg": f"{cid}/avatar.jpg",
        "paywall_sad.jpg": f"{cid}/paywall_sad.jpg",
        "level_up_happy.jpg": f"{cid}/level_up_happy.jpg",
        "event_diary_unlock.jpg": f"{cid}/event_diary_unlock.jpg",
        "event_memory_unlock.jpg": f"{cid}/event_memory_unlock.jpg",
        "event_anniversary.jpg": f"{cid}/event_anniversary.jpg",
        "event_secret_unlock.jpg": f"{cid}/event_secret_unlock.jpg",
        "event_music_access.jpg": f"{cid}/event_music_access.jpg",
        "featured.jpg": f"{cid}/featured.jpg",
    }
    for local_name, remote_path in public_images.items():
        local_path = special_dir / local_name
        if local_path.exists():
            uploads.append((local_path, "character-images", remote_path))

    # Pet photos
    pet_dir = special_dir / "pet"
    if pet_dir.exists():
        for pet_img in sorted(pet_dir.glob("*.jpg")):
            uploads.append((pet_img, "character-images", f"{cid}/pet/{pet_img.name}"))

    # Shared category images (uploaded once, idempotent)
    category_dir = CHARACTERS_DIR / "_shared" / "images" / "categories"
    if category_dir.exists():
        for cat_img in sorted(category_dir.glob("*.jpg")):
            uploads.append((cat_img, "character-images", f"_shared/categories/{cat_img.name}"))

    # character-gallery bucket (private)
    gallery_dir = char_dir / "gallery"
    if gallery_dir.exists():
        for gallery_img in sorted(gallery_dir.glob("*.jpg")):
            uploads.append((gallery_img, "character-gallery", f"{cid}/{gallery_img.name}"))

    if not uploads:
        print("\n  No images found to upload.")
        return True

    print(f"\n  Uploading {len(uploads)} images to Supabase Storage...")

    if dry_run:
        for local_path, bucket, remote_path in uploads:
            size_kb = local_path.stat().st_size // 1024
            print(f"    [{bucket}] {remote_path} ({size_kb}KB)")
        return True

    try:
        import requests
    except ImportError:
        print("  Error: requests package required. Install with: pip install requests")
        return False

    success = True
    for i, (local_path, bucket, remote_path) in enumerate(uploads, 1):
        url = f"{supabase_url}/storage/v1/object/{bucket}/{remote_path}"
        headers = {
            "Authorization": f"Bearer {service_key}",
            "Content-Type": "image/jpeg",
            "x-upsert": "true",
        }

        try:
            with open(local_path, "rb") as f:
                resp = requests.post(url, headers=headers, data=f)
            if resp.status_code in (200, 201):
                size_kb = local_path.stat().st_size // 1024
                print(f"    [{i}/{len(uploads)}] {remote_path} ({size_kb}KB)")
            else:
                print(f"    [{i}/{len(uploads)}] {remote_path} FAILED: {resp.status_code} {resp.text[:100]}")
                success = False
        except Exception as e:
            print(f"    [{i}/{len(uploads)}] {remote_path} FAILED: {str(e)[:100]}")
            success = False

    return success


def cmd_hide(args):
    """Toggle character visibility (hide/show from client feed)."""
    cid = args.character
    char_dir = CHARACTERS_DIR / cid
    profile_path = char_dir / "profile.json"

    if not profile_path.exists():
        print(f"Error: character '{cid}' not found (no profile.json)")
        sys.exit(1)

    profile = json.loads(profile_path.read_text())
    current = profile.get("visible", True)
    new_value = not current if args.toggle else not args.show

    profile["visible"] = new_value
    profile_path.write_text(json.dumps(profile, indent=2, ensure_ascii=False) + "\n")

    status = "visible" if new_value else "hidden"
    print(f"Character '{cid}' is now {status}")

    # Regenerate seed.sql
    phase_codegen([])
    print(f"seed.sql regenerated. Deploy with: ./scripts/deploy_remote.sh --seed-only")


def cmd_list(args):
    """List all characters with categories, status, and position."""
    order_path = CHARACTERS_DIR / "_shared" / "character_order.json"
    order = json.loads(order_path.read_text()) if order_path.exists() else []

    chars = []
    for entry in sorted(CHARACTERS_DIR.iterdir()):
        if entry.is_dir() and not entry.name.startswith("_") and entry.name not in ("scripts", "output"):
            profile_path = entry / "profile.json"
            if profile_path.exists():
                profile = json.loads(profile_path.read_text())
                pos = order.index(entry.name) + 1 if entry.name in order else 0
                chars.append((pos, entry.name, profile))

    chars.sort(key=lambda x: x[0] if x[0] > 0 else 999)

    # Print table
    print(f"\n{'#':>3}  {'ID':<14} {'Name':<14} {'Categories':<22} {'Visible':>7}  {'Featured':>8}")
    print("-" * 80)
    for pos, cid, profile in chars:
        cats = ", ".join(profile.get("categories", []))
        visible = "yes" if profile.get("visible", True) else "HIDDEN"
        featured = "yes" if profile.get("is_featured", False) else ""
        name = profile.get("name", cid)
        print(f"{pos:>3}  {cid:<14} {name:<14} {cats:<22} {visible:>7}  {featured:>8}")

    # Category counts
    cat_counts = {"flirt": 0, "deep": 0, "warm": 0}
    for _, _, profile in chars:
        for c in profile.get("categories", []):
            if c in cat_counts:
                cat_counts[c] += 1
    print(f"\nTotal: {len(chars)} characters")
    print(f"Flirt: {cat_counts['flirt']}  Deep: {cat_counts['deep']}  Warm: {cat_counts['warm']}")


def cmd_set_categories(args):
    """Assign vibe categories to a character."""
    cid = args.character
    profile_path = CHARACTERS_DIR / cid / "profile.json"

    if not profile_path.exists():
        print(f"Error: character '{cid}' not found")
        sys.exit(1)

    valid = {"flirt", "deep", "warm"}
    cats = [c.strip().lower() for c in args.categories]
    invalid = [c for c in cats if c not in valid]
    if invalid:
        print(f"Error: invalid categories: {invalid}. Valid: {sorted(valid)}")
        sys.exit(1)
    if len(cats) < 2 or len(cats) > 3:
        print(f"Error: assign 2-3 categories (got {len(cats)})")
        sys.exit(1)

    profile = json.loads(profile_path.read_text())
    old = profile.get("categories", [])
    profile["categories"] = cats
    profile["primary_category"] = cats[0]
    profile_path.write_text(json.dumps(profile, indent=2, ensure_ascii=False) + "\n")

    print(f"{cid}: {old} -> {cats}")
    phase_codegen([])
    print("seed.sql regenerated.")


def cmd_set_featured(args):
    """Set or clear the Character of the Week / featured status."""
    cid = args.character
    profile_path = CHARACTERS_DIR / cid / "profile.json"

    if not profile_path.exists():
        print(f"Error: character '{cid}' not found")
        sys.exit(1)

    profile = json.loads(profile_path.read_text())

    if args.clear:
        profile["is_featured"] = False
        print(f"{cid}: featured cleared")
    else:
        profile["is_featured"] = True
        print(f"{cid}: set as featured")

    profile_path.write_text(json.dumps(profile, indent=2, ensure_ascii=False) + "\n")
    phase_codegen([])
    print("seed.sql regenerated.")


def cmd_reorder(args):
    """Reorder characters — move a character to a specific position."""
    order_path = CHARACTERS_DIR / "_shared" / "character_order.json"
    if not order_path.exists():
        print("Error: character_order.json not found")
        sys.exit(1)

    order = json.loads(order_path.read_text())
    cid = args.character

    if cid not in order:
        print(f"Error: '{cid}' not in character_order.json")
        sys.exit(1)

    pos = args.position - 1  # 1-indexed to 0-indexed
    if pos < 0 or pos >= len(order):
        print(f"Error: position must be 1-{len(order)}")
        sys.exit(1)

    old_pos = order.index(cid)
    order.remove(cid)
    order.insert(pos, cid)
    order_path.write_text(json.dumps(order, indent=2) + "\n")

    print(f"{cid}: position {old_pos + 1} -> {pos + 1}")
    phase_codegen([])
    print("seed.sql regenerated.")


def cmd_create_drop(args):
    """Create a character drop — a themed batch of characters."""
    drop_name = args.name
    theme = args.theme or ""
    characters = args.characters

    # Validate all characters exist
    for cid in characters:
        if not (CHARACTERS_DIR / cid / "profile.json").exists():
            print(f"Error: character '{cid}' not found")
            sys.exit(1)

    # Generate SQL for the drop
    drop_sql_path = PROJECT_ROOT / "supabase" / "seed_drops.sql"

    sql_lines = [
        f"-- Drop: {drop_name}",
        f"INSERT INTO character_drops (name, theme, dropped_at, new_badge_until)",
        f"VALUES ('{drop_name}', '{theme}', NOW(), NOW() + INTERVAL '14 days')",
        f"ON CONFLICT DO NOTHING;",
        "",
        f"-- Add members to '{drop_name}'",
    ]
    for cid in characters:
        sql_lines.append(
            f"INSERT INTO character_drop_members (drop_id, character_id) "
            f"SELECT d.id, '{cid}' FROM character_drops d WHERE d.name = '{drop_name}' "
            f"ON CONFLICT DO NOTHING;"
        )
    sql_lines.append("")

    drop_sql_path.write_text("\n".join(sql_lines) + "\n")
    print(f"Drop '{drop_name}' ({len(characters)} characters)")
    print(f"  Theme: {theme}")
    print(f"  Characters: {', '.join(characters)}")
    print(f"  SQL written to: {drop_sql_path}")
    print(f"\nDeploy with: psql $DATABASE_URL -f {drop_sql_path}")
    print(f"Or use: execute_sql MCP tool to run the SQL directly.")


def cmd_delete(args):
    """Delete a character completely — directory, order list, and optionally remote data."""
    import shutil
    cid = args.character
    char_dir = CHARACTERS_DIR / cid

    if not char_dir.exists():
        print(f"Error: character directory '{cid}' not found")
        sys.exit(1)

    print(f"\nDeleting character: {cid}")
    print(f"  Directory: {char_dir}")

    if not args.yes:
        confirm = input("  Type 'yes' to confirm deletion: ")
        if confirm.strip().lower() != "yes":
            print("  Aborted.")
            sys.exit(0)

    # Remove from character_order.json
    order_path = CHARACTERS_DIR / "_shared" / "character_order.json"
    if order_path.exists():
        order = json.loads(order_path.read_text())
        if cid in order:
            order.remove(cid)
            order_path.write_text(json.dumps(order, indent=2) + "\n")
            print(f"  Removed from character_order.json")

    # Delete directory
    shutil.rmtree(char_dir)
    print(f"  Deleted directory: {char_dir}")

    # Regenerate seed.sql
    phase_codegen([])
    print(f"  seed.sql regenerated (character removed)")
    print(f"\nDone. Deploy with: ./scripts/deploy_remote.sh --seed-only")
    if not args.skip_remote:
        print(f"Note: character data remains in remote DB until next seed deploy.")
        print(f"      Gallery images remain in Supabase Storage (manual cleanup).")


# =============================================================================
# Helpers
# =============================================================================

def _add_reference_to_gallery(cid: str, ref_path: Path) -> None:
    """Add the reference image as the first entry in the gallery manifest + directory."""
    from PIL import Image

    gallery_dir = CHARACTERS_DIR / cid / "images" / "gallery"
    gallery_dir.mkdir(parents=True, exist_ok=True)
    manifest_path = CHARACTERS_DIR / cid / "gallery_manifest.json"

    ref_id = f"{cid}_reference"
    gallery_jpg = gallery_dir / f"{ref_id}.jpg"

    # Convert reference PNG → gallery JPG
    img = Image.open(ref_path)
    img.save(gallery_jpg, "JPEG", quality=90)
    print(f"  Reference added to gallery: {gallery_jpg}")

    # Update manifest — insert as first image with unlock_level 1
    manifest = {}
    if manifest_path.exists():
        manifest = json.loads(manifest_path.read_text())

    images = manifest.get("images", [])
    # Remove existing reference entry if present
    images = [i for i in images if i.get("id") != ref_id]
    # Insert at position 0
    ref_entry = {
        "id": ref_id,
        "alt": "Character reference portrait",
        "unlock_level": 1,
    }
    images.insert(0, ref_entry)
    manifest["images"] = images
    manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n")
    print(f"  Gallery manifest updated: {ref_id} at position 0")


def _resolve_characters(raw: list[str] | None) -> list[str]:
    """Resolve character list."""
    if not raw or raw == ["all"]:
        return []
    return raw


def _discover_characters_without_v2() -> list[str]:
    """Find characters that have profile.json but no v2_data.json."""
    result = []
    for entry in sorted(CHARACTERS_DIR.iterdir()):
        if entry.is_dir() and not entry.name.startswith("_") and entry.name not in ("scripts", "output"):
            if (entry / "profile.json").exists() and not (entry / "v2_data.json").exists():
                # Must have backstory + scenarios (enough data to generate V2)
                if (entry / "backstory.txt").exists() and (entry / "scenarios.json").exists():
                    result.append(entry.name)
    return result


def _print_summary(results: dict):
    """Print pipeline summary."""
    print(f"\n{'=' * 60}")
    print("Pipeline Summary")
    print(f"{'=' * 60}")
    for phase, ok in results.items():
        status = "PASS" if ok else "FAIL"
        print(f"  {phase:20s} [{status}]")
    print(f"{'=' * 60}")
    overall = "SUCCESS" if all(results.values()) else "FAILED"
    print(f"  Overall: {overall}")
    print()


# =============================================================================
# CLI
# =============================================================================

def build_parser():
    p = argparse.ArgumentParser(
        description="Persona AI — Character Pipeline Orchestrator",
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    sub = p.add_subparsers(dest="command", required=True)

    # validate
    val = sub.add_parser("validate", help="Validate character data")
    val.add_argument("--characters", nargs="+", default=["all"])

    # sync
    sync = sub.add_parser("sync", help="Regenerate code/images from JSON")
    sync.add_argument("--characters", nargs="+")
    sync.add_argument("--phases", nargs="+", default=["validate", "codegen"],
                       choices=ALL_PHASES + ["all"],
                       help="Phases to run (default: validate codegen)")
    sync.add_argument("--dry-run", action="store_true",
                       help="Dry run for image generation")
    sync.add_argument("--force", action="store_true",
                       help="Force regenerate (e.g. overwrite v2_data.json)")

    # create
    create = sub.add_parser("create", help="Create a new character")
    create.add_argument("--name", required=True, help="Character name")
    create.add_argument("--concept", required=True, help="Character concept")
    create.add_argument("--phases", nargs="+", default=["validate", "codegen"],
                         choices=ALL_PHASES + ["all"])
    create.add_argument("--force", action="store_true")
    create.add_argument("--dry-run", action="store_true")

    # select-reference
    sel = sub.add_parser("select-reference",
                          help="Pick an avatar candidate as the reference image")
    sel.add_argument("--character", required=True, help="Character ID")
    sel.add_argument("--variant", type=int, required=True,
                      help="Variant number (1-5)")

    # post-reference
    post = sub.add_parser("post-reference",
                           help="Generate gallery images after reference is set")
    post.add_argument("--character", required=True, help="Character ID")
    post.add_argument("--dry-run", action="store_true")

    # deploy
    dep = sub.add_parser("deploy",
                          help="Deploy character: codegen + seed SQL + upload images")
    dep.add_argument("--character", required=True, help="Character ID")
    dep.add_argument("--skip-upload", action="store_true",
                      help="Skip image upload to Supabase Storage")
    dep.add_argument("--dry-run", action="store_true",
                      help="Preview upload without actually uploading")

    # list
    lst = sub.add_parser("list", help="List all characters with categories and status")

    # set-categories
    setcat = sub.add_parser("set-categories", help="Assign vibe categories to a character")
    setcat.add_argument("--character", required=True, help="Character ID")
    setcat.add_argument("--categories", nargs="+", required=True,
                         help="2-3 vibe categories: flirt, deep, warm")

    # set-featured
    feat = sub.add_parser("set-featured", help="Set/clear Character of the Week")
    feat.add_argument("--character", required=True, help="Character ID")
    feat.add_argument("--clear", action="store_true", help="Remove featured status")

    # reorder
    reord = sub.add_parser("reorder", help="Move character to a specific position")
    reord.add_argument("--character", required=True, help="Character ID")
    reord.add_argument("--position", type=int, required=True, help="Target position (1-based)")

    # create-drop
    drop = sub.add_parser("create-drop", help="Create a character drop (themed batch)")
    drop.add_argument("--name", required=True, help="Drop name (e.g. 'Midnight Collection')")
    drop.add_argument("--theme", help="Drop theme description")
    drop.add_argument("--characters", nargs="+", required=True, help="Character IDs in the drop")

    # hide
    hide = sub.add_parser("hide", help="Toggle character visibility (hide/show from feed)")
    hide.add_argument("--character", required=True, help="Character ID")
    hide.add_argument("--show", action="store_true", help="Make visible (default: hide)")
    hide.add_argument("--toggle", action="store_true", help="Toggle current state")

    # delete
    delete = sub.add_parser("delete", help="Delete a character completely")
    delete.add_argument("--character", required=True, help="Character ID")
    delete.add_argument("--yes", "-y", action="store_true", help="Skip confirmation")
    delete.add_argument("--skip-remote", action="store_true",
                         help="Don't print remote cleanup notes")

    return p


def main():
    parser = build_parser()
    args = parser.parse_args()

    if args.command == "validate":
        cmd_validate(args)
    elif args.command == "sync":
        cmd_sync(args)
    elif args.command == "create":
        cmd_create(args)
    elif args.command == "select-reference":
        cmd_select_reference(args)
    elif args.command == "post-reference":
        cmd_post_reference(args)
    elif args.command == "deploy":
        cmd_deploy(args)
    elif args.command == "list":
        cmd_list(args)
    elif args.command == "set-categories":
        cmd_set_categories(args)
    elif args.command == "set-featured":
        cmd_set_featured(args)
    elif args.command == "reorder":
        cmd_reorder(args)
    elif args.command == "create-drop":
        cmd_create_drop(args)
    elif args.command == "hide":
        cmd_hide(args)
    elif args.command == "delete":
        cmd_delete(args)


if __name__ == "__main__":
    main()
