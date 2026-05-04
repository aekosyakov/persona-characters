#!/usr/bin/env python3
"""Generate hero preview images for each generic flavor_key in
rewards_catalog.

Loads characters/_shared/rewards_catalog.json + reward_preview_prompts.json
(short scene phrases) + style_directive.json (style_short_scene), composes
the final Gemini prompt at runtime, generates one JPEG per flavor_key,
uploads to the existing character-images public bucket under
_shared/reward_previews/, and UPDATEs rewards_catalog.preview_image_url.

Drip and milestone catalog rows are deliberately skipped — they render
text-with-icon on the client, no preview image.

Style + format match the rest of characters/scripts/: JPEG quality 92,
Gemini key rotation across GEMINI_API_KEY[/_2/_3], style_short_scene
appended to every prompt for visual consistency.

Spec: docs/superpowers/specs/2026-05-04-pulse-reward-preview-imagery-design.md
"""

import argparse
import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CATALOG_PATH = ROOT / "characters" / "_shared" / "rewards_catalog.json"
PROMPTS_PATH = ROOT / "characters" / "_shared" / "reward_preview_prompts.json"
STYLE_PATH   = ROOT / "characters" / "_shared" / "style_directive.json"

# Catalog row types that should receive a generated preview. Drip is
# synthesised client-side; milestones intentionally render text-with-icon.
PREVIEW_TYPES = {"photo_pack", "mode_unlock", "ritual_unlock"}


def _style_suffix() -> str:
    """Return the project-wide environmental style direction. Reused by
    every prompt so reward previews share the visual universe of the
    character portraits (style_directive.json:style_short_scene)."""
    style = json.loads(STYLE_PATH.read_text())
    suffix = style.get("style_short_scene")
    if not suffix:
        sys.stderr.write(
            "style_directive.json is missing 'style_short_scene'. "
            "Add it (see plan Task 4 step 1).\n"
        )
        sys.exit(2)
    return suffix


def compose_prompt(scene_phrase: str, style_suffix: str) -> str:
    """Compose the final Gemini prompt: '{scene}. {style}.'"""
    return f"{scene_phrase.strip().rstrip('.')}. {style_suffix.strip().rstrip('.')}."


def load_targets() -> list[dict]:
    """Return a list of {flavor_key, type, scene, prompt} for every
    catalog row whose type is in PREVIEW_TYPES, with the final composed
    prompt ready for Gemini."""
    catalog = json.loads(CATALOG_PATH.read_text())
    prompts = json.loads(PROMPTS_PATH.read_text())
    style_suffix = _style_suffix()

    targets = []
    missing_prompts = []
    for row in catalog:
        if row["type"] not in PREVIEW_TYPES:
            continue
        flavor_key = row["flavor_key"]
        if flavor_key not in prompts:
            missing_prompts.append(flavor_key)
            continue
        scene = prompts[flavor_key]
        targets.append({
            "flavor_key": flavor_key,
            "type": row["type"],
            "scene": scene,
            "prompt": compose_prompt(scene, style_suffix),
        })

    if missing_prompts:
        sys.stderr.write(
            "Missing prompts for flavor_keys: "
            + ", ".join(missing_prompts) + "\n"
            "Add entries to characters/_shared/reward_preview_prompts.json\n"
        )
        sys.exit(2)

    return targets


def parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description=__doc__)
    sel = p.add_mutually_exclusive_group(required=True)
    sel.add_argument("--all", action="store_true",
                     help="Generate every preview-eligible flavor_key.")
    sel.add_argument("--keys", type=str,
                     help="Comma-separated flavor_keys to (re)generate, "
                          "e.g. pack_night,mode_vampire.")
    sel.add_argument("--types", type=str,
                     help="Comma-separated reward types to filter, "
                          "e.g. pack,mode,ritual.")
    p.add_argument("--dry-run", action="store_true",
                   help="Print prompts and target paths; do not call Gemini "
                        "or write to Storage/DB.")
    return p.parse_args()


def filter_targets(targets: list[dict], args: argparse.Namespace) -> list[dict]:
    if args.all:
        return targets
    if args.keys:
        wanted = {k.strip() for k in args.keys.split(",") if k.strip()}
        return [t for t in targets if t["flavor_key"] in wanted]
    if args.types:
        prefixes = tuple(p.strip() + "_" for p in args.types.split(",") if p.strip())
        return [t for t in targets if t["flavor_key"].startswith(prefixes)]
    return []


def main() -> int:
    args = parse_args()
    targets = filter_targets(load_targets(), args)
    if not targets:
        sys.stderr.write("No targets matched the filters.\n")
        return 1

    print(f"Targets: {len(targets)}")
    for t in targets:
        print(f"  - {t['flavor_key']} ({t['type']})")
        if args.dry_run:
            print(f"      prompt: {t['prompt']}")

    if args.dry_run:
        print("\nDry run — no Gemini calls, no uploads, no DB updates.")
        return 0

    # Generation, upload, and DB UPDATE land in Tasks 6 and 7. The skeleton
    # exits here so this commit is bisectable.
    sys.stderr.write(
        "Generation not implemented in this commit — pass --dry-run to preview.\n"
    )
    return 1


if __name__ == "__main__":
    sys.exit(main())
