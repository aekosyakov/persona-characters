#!/usr/bin/env python3
"""Convert all gallery/header images to proper PNG for Flutter compatibility."""
from pathlib import Path
from PIL import Image

ASSETS = Path(__file__).resolve().parent.parent.parent / "assets" / "images" / "characters"

count = 0
for jpg in ASSETS.rglob("*.jpg"):
    img = Image.open(jpg)
    img = img.convert("RGB")
    png_path = jpg.with_suffix(".png")
    img.save(png_path, "PNG")
    jpg.unlink()
    count += 1
    print(f"  {jpg.parent.name}/{png_path.name}")

print(f"\nConverted {count} images to PNG")
