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

# Candidate filter: colors outside these bands don't compete for accent.
_MIN_LIGHTNESS = 0.18  # skip near-black shadow buckets
_MAX_LIGHTNESS = 0.75  # skip near-white highlight buckets
_MIN_SATURATION = 0.20  # skip near-grey

# Post-normalize: after picking the most-chromatic candidate, clamp its
# HSL into a band that always reads as a visible tint when blended at
# alpha ~0.25 over the dark card base. The hue stays — only L and S
# are nudged into a vivid mid-tone band.
_TARGET_LIGHTNESS = (0.32, 0.55)
_TARGET_SATURATION = (0.50, 0.85)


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


def _clamp(value: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, value))


def dominant_color(path: Path) -> str:
    """Return '#RRGGBB' of the chromatic note dominating this image, then
    normalize the result into a vivid mid-tone band so it reads as a
    visible tint on the dark Pulse card.

    Two stages:
      1. Pick: quantize to 16 colors, score each by count * (saturation^1.5),
         skip extreme-lightness buckets, pick the highest-scoring hue. This
         is the colour that most defines the image's mood.
      2. Normalize: clamp the chosen hue's lightness into [0.32, 0.55] and
         saturation into [0.50, 0.85]. Hue is preserved — only L and S
         are nudged. This ensures every card's tint is visibly distinct:
         dark crimson stays crimson but reads at ~0.4 lightness; pale cream
         keeps its warm hue but pulls down to a noticeable amber.
    """
    img = Image.open(path).convert("RGB")
    img.thumbnail((128, 128), Image.Resampling.LANCZOS)
    quantized = img.quantize(colors=16, method=Image.Quantize.MEDIANCUT)
    palette = quantized.getpalette() or []
    counts_raw = quantized.getcolors() or []

    best_idx, best_score = None, -1.0
    fallback_idx, fallback_score = None, -1.0
    for count, idx in counts_raw:
        r = palette[idx * 3]
        g = palette[idx * 3 + 1]
        b = palette[idx * 3 + 2]
        _h, l, s = colorsys.rgb_to_hls(r / 255, g / 255, b / 255)
        loose = count * (0.2 + s)
        if loose > fallback_score:
            fallback_score, fallback_idx = loose, idx
        if l < _MIN_LIGHTNESS or l > _MAX_LIGHTNESS or s < _MIN_SATURATION:
            continue
        score = count * (s ** 1.5)
        if score > best_score:
            best_score, best_idx = score, idx

    chosen = best_idx if best_idx is not None else fallback_idx
    if chosen is None:
        chosen = max(counts_raw, key=lambda kv: kv[0])[1]
    r = palette[chosen * 3]
    g = palette[chosen * 3 + 1]
    b = palette[chosen * 3 + 2]

    # Normalize HSL into the readable band. Hue preserved.
    h, l, s = colorsys.rgb_to_hls(r / 255, g / 255, b / 255)
    l = _clamp(l, *_TARGET_LIGHTNESS)
    s = _clamp(s, *_TARGET_SATURATION)
    nr, ng, nb = colorsys.hls_to_rgb(h, l, s)
    return "#{:02X}{:02X}{:02X}".format(
        round(nr * 255), round(ng * 255), round(nb * 255)
    )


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
