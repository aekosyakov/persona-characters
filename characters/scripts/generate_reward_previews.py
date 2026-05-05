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
import io
import json
import os
import sys
import time
import urllib.parse
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parents[2]
CATALOG_PATH = ROOT / "characters" / "_shared" / "rewards_catalog.json"
PROMPTS_PATH = ROOT / "characters" / "_shared" / "reward_preview_prompts.json"
STYLE_PATH   = ROOT / "characters" / "_shared" / "style_directive.json"

# Match the .env-loading pattern used by other scripts in characters/scripts/
# (e.g. generate_avatars.py) so GEMINI_API_KEY[/_2/_3], SUPABASE_URL, and
# SUPABASE_SERVICE_ROLE_KEY pick up from .env automatically.
try:
    from dotenv import load_dotenv  # type: ignore[import-not-found]
    for _candidate in (ROOT / ".env", ROOT / ".env.development"):
        if _candidate.is_file():
            load_dotenv(_candidate)
            break
except ImportError:
    pass

# Local cache directory for generated JPEGs. The upload step in Task 7
# reads from here. Listed in .gitignore.
LOCAL_CACHE = ROOT / "characters" / "_shared" / "reward_previews_cache"

STORAGE_BUCKET = "character-images"
STORAGE_PREFIX = "_shared/reward_previews"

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


def _gemini_keys() -> list[str]:
    keys = [
        os.environ[k]
        for k in ("GEMINI_API_KEY", "GEMINI_API_KEY_2", "GEMINI_API_KEY_3")
        if os.environ.get(k)
    ]
    if not keys:
        sys.stderr.write(
            "No GEMINI_API_KEY[/_2/_3] env var set. Add at least one to .env.\n"
        )
        sys.exit(2)
    return keys


def generate_preview(prompt: str, out_path: Path) -> None:
    """Generate one 16:9 image via Gemini, save as JPEG q92 at out_path.

    Mirrors the rotation pattern in gallery_manager.py:_generate_concept_portrait
    and the JPEG q92 convention used across characters/scripts/."""
    from google import genai
    from google.genai import types as genai_types
    from PIL import Image as PILImage

    keys = _gemini_keys()
    last_err: Exception | None = None
    for i, key in enumerate(keys):
        try:
            client = genai.Client(api_key=key)
            resp = client.models.generate_content(
                model="gemini-3-pro-image-preview",
                contents=[prompt],
                config=genai_types.GenerateContentConfig(
                    response_modalities=["IMAGE"],
                    image_config=genai_types.ImageConfig(aspect_ratio="1:1"),
                ),
            )
            for part in resp.candidates[0].content.parts:
                if part.inline_data is None:
                    continue
                img = PILImage.open(io.BytesIO(part.inline_data.data)).convert("RGB")
                # Target ~1024x1024 (1:1). Resize down only — never upscale.
                if img.width > 1024:
                    h = round(img.height * (1024 / img.width))
                    img = img.resize((1024, h), PILImage.LANCZOS)
                out_path.parent.mkdir(parents=True, exist_ok=True)
                img.save(out_path, "JPEG", quality=92)
                return
            raise RuntimeError("Gemini returned no inline_data")
        except Exception as e:  # noqa: BLE001
            last_err = e
            msg = str(e)
            if ("429" in msg or "RESOURCE_EXHAUSTED" in msg) and i < len(keys) - 1:
                time.sleep(1)
                continue
            raise
    raise last_err  # type: ignore[misc]


def _supabase_env() -> tuple[str, str]:
    """Read SUPABASE_URL + service-role key from env (already populated by
    the module-level load_dotenv at the top of this file)."""
    url = os.environ.get("SUPABASE_URL", "")
    key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")
    if not url or not key:
        sys.stderr.write(
            "Need SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in env or .env.\n"
        )
        sys.exit(2)
    return url.rstrip("/"), key


def upload_preview(local: Path, flavor_key: str) -> str:
    """Upload local JPEG to character-images/_shared/reward_previews/.
    Returns the public URL with a ?v=YYYYMMDD cache-buster suffix.

    The version suffix is critical: image URLs are otherwise stable per
    flavor_key, and `cached_network_image` on the Flutter client caches
    forever by URL. Without a fresh version, regen'd images would never
    surface to already-launched devices. ISO-date granularity is plenty
    — same-day regens reuse the version (acceptable; rarely happens),
    cross-day regens always invalidate."""
    from datetime import datetime, timezone
    base, key = _supabase_env()
    object_path = f"{STORAGE_PREFIX}/{flavor_key}.jpg"
    upload_url = f"{base}/storage/v1/object/{STORAGE_BUCKET}/{urllib.parse.quote(object_path)}"
    headers = {
        "Authorization": f"Bearer {key}",
        "Content-Type": "image/jpeg",
        "x-upsert": "true",
    }
    with local.open("rb") as f:
        resp = requests.post(upload_url, headers=headers, data=f, timeout=30)
    if resp.status_code not in (200, 201):
        raise RuntimeError(
            f"Upload failed for {flavor_key}: {resp.status_code} {resp.text[:200]}"
        )
    version = datetime.now(timezone.utc).strftime("%Y%m%d")
    return (
        f"{base}/storage/v1/object/public/{STORAGE_BUCKET}/"
        f"{urllib.parse.quote(object_path)}?v={version}"
    )


def update_catalog_url(flavor_key: str, public_url: str) -> None:
    """UPDATE rewards_catalog.preview_image_url for one row via PostgREST.
    Service-role bypasses RLS."""
    base, key = _supabase_env()
    url = (
        f"{base}/rest/v1/rewards_catalog"
        f"?flavor_key=eq.{urllib.parse.quote(flavor_key)}"
    )
    headers = {
        "Authorization": f"Bearer {key}",
        "apikey": key,
        "Content-Type": "application/json",
        "Prefer": "return=minimal",
    }
    body = json.dumps({"preview_image_url": public_url})
    resp = requests.patch(url, headers=headers, data=body, timeout=30)
    if not resp.ok:
        raise RuntimeError(
            f"PATCH failed for {flavor_key}: {resp.status_code} {resp.text[:200]}"
        )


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

    LOCAL_CACHE.mkdir(parents=True, exist_ok=True)
    failures: list[tuple[str, str]] = []
    for t in targets:
        flavor_key = t["flavor_key"]
        out_path = LOCAL_CACHE / f"{flavor_key}.jpg"
        try:
            print(f"  {flavor_key}: generating ...")
            generate_preview(t["prompt"], out_path)
            size_kb = out_path.stat().st_size // 1024
            print(f"    generated ({size_kb} KB)")

            print(f"    uploading ...")
            public_url = upload_preview(out_path, flavor_key)
            print(f"    uploaded → {public_url}")

            print(f"    updating catalog ...")
            update_catalog_url(flavor_key, public_url)
            print(f"    catalog updated")
        except Exception as e:  # noqa: BLE001
            print(f"    FAILED: {e}", file=sys.stderr)
            failures.append((flavor_key, str(e)))

    if failures:
        print(f"\n{len(failures)} failures:", file=sys.stderr)
        for k, err in failures:
            print(f"  {k}: {err}", file=sys.stderr)
        return 1
    print(f"\nProcessed {len(targets)} previews end-to-end.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
