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
    pipeline.py deploy-to-app --app-path ../persona_ai

Full flow for new character:
    1. generate_text.py generate --name "Ren" --concept "..."
    2. generate_text.py generate-milestones --character ren
    3. pipeline.py sync --character ren --phases validate v2data codegen avatars
    4. USER: review avatars, pick best
    5. pipeline.py select-reference --character ren --variant 1
    6. pipeline.py post-reference --character ren
    7. pipeline.py deploy --character ren
    8. pipeline.py deploy-to-app --app-path ../persona_ai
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
    """Generate SQL and Dart code from JSON."""
    success = True

    # Generate seed.sql (always regenerate ALL characters for consistency)
    args = []
    if characters:
        args += ["--characters"] + characters
    ok = run_script("generate_seed_sql.py", args, "Generating seed.sql")
    success = success and ok

    # Generate Dart code
    args = []
    if characters:
        args += ["--characters"] + characters
    ok = run_script("generate_dart.py", args, "Generating Dart code")
    success = success and ok

    return success


def phase_avatars(characters: list[str], dry_run: bool = False) -> bool:
    """Generate 5 avatar candidates for characters (user picks reference)."""
    args = ["--types", "avatar_default", "--variations", "5"]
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
    """Copy a chosen avatar candidate as the reference image."""
    import shutil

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
    print(f"\n  Next steps:")
    print(f"    python scripts/pipeline.py post-reference --character {cid}")


def cmd_post_reference(args):
    """Generate all images that require the reference: path avatars, gallery, special."""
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

    # 1. Path avatars (romantic, friend, mentor)
    avatar_args = [cid]
    results["path-avatars"] = run_script("generate_avatars.py", avatar_args,
                                          f"Generating path avatars for {cid}")

    # 2. Gallery images (all paths, all tiers)
    gallery_args = ["--characters", cid, "--paths", "romance", "friendship", "mentor",
                     "--tiers", "tier1", "tier2", "tier3", "tier4"]
    if args.dry_run:
        gallery_args.append("--dry-run")
    results["gallery"] = run_script("generate_gallery.py", gallery_args,
                                     f"Generating gallery images for {cid}")

    # 3. Special images (paywall, events, pet)
    special_args = ["--characters", cid]
    if args.dry_run:
        special_args.append("--dry-run")
    results["special"] = run_script("generate_special_images.py", special_args,
                                     f"Generating special images for {cid}")

    _print_summary(results)
    sys.exit(0 if all(results.values()) else 1)


def cmd_deploy(args):
    """Deploy character: regenerate codegen, apply seed SQL, upload images to Supabase Storage."""
    cid = args.character

    print(f"\nPersona AI Pipeline — Deploy ({cid})")
    print(f"=" * 60)
    print(f"  Character: {cid}")
    print(f"=" * 60)

    results = {}

    # 1. Regenerate codegen (seed.sql + dart)
    results["codegen"] = phase_codegen([])

    # 2. Apply seed.sql to Supabase
    seed_path = PROJECT_ROOT / "supabase" / "seed.sql"
    if seed_path.exists():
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
    pet_name = profile.get("pet", {}).get("name", "pet").lower()

    # Build upload mapping: (local_path, bucket, remote_path)
    uploads = []

    # character-images bucket (public)
    special_dir = char_dir / "special"
    public_images = {
        "avatar.jpg": f"{cid}/avatar.jpg",
        "chat_avatar.jpg": f"{cid}/chat_avatar.jpg",
        "paywall_sad.jpg": f"{cid}/paywall_sad.jpg",
        "level_up_happy.jpg": f"{cid}/level_up_happy.jpg",
        "event_diary_unlock.jpg": f"{cid}/event_diary_unlock.jpg",
        "event_memory_unlock.jpg": f"{cid}/event_memory_unlock.jpg",
        "event_anniversary.jpg": f"{cid}/event_anniversary.jpg",
    }
    for local_name, remote_path in public_images.items():
        local_path = special_dir / local_name
        if local_path.exists():
            uploads.append((local_path, "character-images", remote_path))

    # Path avatars
    avatars_dir = char_dir / "avatars"
    for rtype in ["romantic", "friend", "mentor"]:
        local_path = avatars_dir / f"{rtype}.jpg"
        if local_path.exists():
            uploads.append((local_path, "character-images", f"{cid}/avatars/{rtype}.jpg"))

    # Pet photos
    pet_dir = special_dir / "pet"
    if pet_dir.exists():
        for pet_img in sorted(pet_dir.glob("*.jpg")):
            uploads.append((pet_img, "character-images", f"{cid}/pet/{pet_img.name}"))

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


def cmd_deploy_to_app(args):
    """Copy generated Dart files from output/dart/ to the Flutter app."""
    import os
    import shutil
    import filecmp

    app_path = Path(args.app_path or os.environ.get("PERSONA_APP_PATH", "../persona_ai")).resolve()
    dart_output = PROJECT_ROOT / "output" / "dart"
    app_models = app_path / "lib" / "data" / "models"

    dart_files = [
        "character_data.dart",
        "character_gallery.dart",
        "character_stories.dart",
        "character_milestones.dart",
    ]

    print(f"\nPersona AI Pipeline — Deploy to App")
    print(f"=" * 60)
    print(f"  Source: {dart_output}")
    print(f"  Target: {app_models}")
    print(f"=" * 60)

    if not dart_output.is_dir():
        print(f"\n  Error: source directory not found: {dart_output}")
        print(f"  Run codegen first: pipeline.py sync --phases codegen")
        sys.exit(1)

    if not app_models.is_dir():
        print(f"\n  Error: target directory not found: {app_models}")
        print(f"  Is --app-path correct? Got: {app_path}")
        sys.exit(1)

    copied = 0
    skipped = 0
    missing = 0

    for filename in dart_files:
        src = dart_output / filename
        dst = app_models / filename

        if not src.exists():
            print(f"  MISSING  {filename}")
            missing += 1
            continue

        if dst.exists() and filecmp.cmp(src, dst, shallow=False):
            print(f"  unchanged  {filename}")
            skipped += 1
            continue

        shutil.copy2(src, dst)
        print(f"  COPIED   {filename}")
        copied += 1

    print(f"\n  {copied} copied, {skipped} unchanged, {missing} missing")
    if missing:
        sys.exit(1)


# =============================================================================
# Helpers
# =============================================================================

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
                           help="Generate all images after reference is set (path avatars, gallery, special)")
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

    # deploy-to-app
    dta = sub.add_parser("deploy-to-app",
                          help="Copy generated Dart files to the Flutter app")
    dta.add_argument("--app-path", default=None,
                      help="Path to the Flutter app (default: $PERSONA_APP_PATH or ../persona_ai)")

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
    elif args.command == "deploy-to-app":
        cmd_deploy_to_app(args)


if __name__ == "__main__":
    main()
