#!/usr/bin/env python3
"""Extract one dominant accent color per reward preview JPEG and write
it back to rewards_catalog.accent_color for the matching flavor_key.

Algorithm:
  1. Resize to 128x128 thumbnail.
  2. Median-cut quantize to 16 colors.
  3. Histogram all pixels by quantized RGB.
  4. Score each color by count * (0.5 + saturation), skipping near-grey,
     near-white, and near-black candidates.
  5. The highest-scoring color is the chromatic note humans read first
     when glancing at the image.

Run after a regen pass:
  python characters/scripts/extract_reward_accents.py            # all JPEGs in cache
  python characters/scripts/extract_reward_accents.py --keys pack_night,mode_charmer

Reads from characters/_shared/reward_previews_cache/ (populated by
generate_reward_previews.py); writes to rewards_catalog.accent_color
on remote via PATCH. Idempotent.
"""

import argparse
import colorsys
import json
import os
import sys
import urllib.parse
from pathlib import Path

import requests
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
CACHE_DIR = ROOT / "characters" / "_shared" / "reward_previews_cache"
CATALOG_PATH = ROOT / "characters" / "_shared" / "rewards_catalog.json"

# Filter thresholds — colors outside these bands are treated as "neutral"
# and don't compete for the accent slot.
_MIN_LIGHTNESS = 0.15  # skip very dark (near-black shadows)
_MAX_LIGHTNESS = 0.85  # skip very bright (near-white highlights)
_MIN_SATURATION = 0.20  # skip greyscale / washed-out


def _supabase_env() -> tuple[str, str]:
    try:
        from dotenv import load_dotenv  # type: ignore[import-not-found]
        for name in (".env", ".env.development", ".env.production"):
            p = ROOT / name
            if p.is_file():
                load_dotenv(p)
                break
    except ImportError:
        pass
    url = os.environ.get("SUPABASE_URL", "").rstrip("/")
    key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")
    if not url or not key:
        sys.stderr.write(
            "Need SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY in env or .env\n"
        )
        sys.exit(2)
    return url, key


def dominant_color(path: Path) -> str:
    """Return '#RRGGBB' of the chromatic note dominating this image."""
    img = Image.open(path).convert("RGB")
    img.thumbnail((128, 128), Image.Resampling.LANCZOS)
    quantized = img.quantize(colors=16, method=Image.Quantize.MEDIANCUT)
    palette = quantized.getpalette() or []
    counts = {idx: c for c, idx in (quantized.getcolors() or [])}

    best_idx, best_score = None, -1.0
    for idx, count in counts.items():
        r = palette[idx * 3]
        g = palette[idx * 3 + 1]
        b = palette[idx * 3 + 2]
        h, l, s = colorsys.rgb_to_hls(r / 255, g / 255, b / 255)
        if l < _MIN_LIGHTNESS or l > _MAX_LIGHTNESS or s < _MIN_SATURATION:
            continue
        score = count * (0.5 + s)
        if score > best_score:
            best_score, best_idx = score, idx

    # All colors fell into the neutral bands — fall back to the most
    # common color ignoring the saturation gate so we still emit something.
    if best_idx is None:
        best_idx = max(counts.items(), key=lambda kv: kv[1])[0]

    r = palette[best_idx * 3]
    g = palette[best_idx * 3 + 1]
    b = palette[best_idx * 3 + 2]
    return f"#{r:02X}{g:02X}{b:02X}"


def patch_catalog(flavor_key: str, hex_color: str) -> None:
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
    body = json.dumps({"accent_color": hex_color})
    resp = requests.patch(url, headers=headers, data=body, timeout=30)
    if not resp.ok:
        raise RuntimeError(
            f"PATCH failed for {flavor_key}: {resp.status_code} {resp.text[:200]}"
        )


def discover_targets(filter_keys: set[str] | None) -> list[tuple[str, Path]]:
    """Cross-reference catalog rows with cached JPEGs."""
    catalog = json.loads(CATALOG_PATH.read_text())
    targets: list[tuple[str, Path]] = []
    missing: list[str] = []
    for row in catalog:
        flavor_key = row["flavor_key"]
        if filter_keys is not None and flavor_key not in filter_keys:
            continue
        path = CACHE_DIR / f"{flavor_key}.jpg"
        if not path.is_file():
            if filter_keys is not None or row.get("type") in {
                "photo_pack",
                "mode_unlock",
                "ritual_unlock",
            }:
                missing.append(flavor_key)
            continue
        targets.append((flavor_key, path))
    if missing:
        sys.stderr.write(
            "Missing cached JPEGs for: " + ", ".join(missing) + "\n"
            "Run characters/scripts/generate_reward_previews.py first.\n"
        )
    return targets


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument(
        "--keys",
        type=str,
        help="Comma-separated flavor_keys to process (default: all cached).",
    )
    p.add_argument(
        "--dry-run",
        action="store_true",
        help="Print extracted colors; do not PATCH the catalog.",
    )
    args = p.parse_args()

    filter_keys: set[str] | None = None
    if args.keys:
        filter_keys = {k.strip() for k in args.keys.split(",") if k.strip()}

    targets = discover_targets(filter_keys)
    if not targets:
        sys.stderr.write("No cached previews matched.\n")
        return 1

    print(f"Targets: {len(targets)}")
    failures: list[tuple[str, str]] = []
    for flavor_key, path in targets:
        try:
            color = dominant_color(path)
            print(f"  {flavor_key:24s} {color}")
            if not args.dry_run:
                patch_catalog(flavor_key, color)
        except Exception as e:  # noqa: BLE001
            print(f"  {flavor_key}: FAILED {e}", file=sys.stderr)
            failures.append((flavor_key, str(e)))

    if failures:
        return 1
    if args.dry_run:
        print("\nDry run — no PATCH calls.")
    else:
        print(f"\nPATCHed {len(targets)} catalog rows.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
