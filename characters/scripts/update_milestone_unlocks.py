#!/usr/bin/env python3
"""
Update milestone unlocks to add feature unlock flags at specific levels.

Feature unlock levels:
  - Level 5:  photo
  - Level 10: memory
  - Level 15: quest
  - Level 25: diary
  - Level 50: secret

Preserves all existing unlocks (gallery tiers, etc.) and only adds the
feature unlock if it isn't already present.

Usage:
  python3 characters/scripts/update_milestone_unlocks.py
"""

import glob
import json
import os

FEATURE_UNLOCKS = {
    5: "photo",
    10: "memory",
    15: "quest",
    25: "diary",
    50: "secret",
}

def update_milestone_file(filepath: str) -> bool:
    """Update a single milestone file. Returns True if the file was modified."""
    with open(filepath, "r", encoding="utf-8") as f:
        data = json.load(f)

    changed = False

    for milestone in data.get("milestones", []):
        level = milestone.get("level")
        if level not in FEATURE_UNLOCKS:
            continue

        feature = FEATURE_UNLOCKS[level]
        unlocks = milestone.get("unlocks", [])

        if feature not in unlocks:
            unlocks.append(feature)
            milestone["unlocks"] = unlocks
            changed = True

    if changed:
        with open(filepath, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=2, ensure_ascii=False)
            f.write("\n")

    return changed


def main():
    repo_root = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    pattern = os.path.join(repo_root, "characters", "*", "milestones", "*.json")
    files = sorted(glob.glob(pattern))

    if not files:
        print("No milestone files found.")
        return

    modified = []
    for filepath in files:
        rel = os.path.relpath(filepath, repo_root)
        if update_milestone_file(filepath):
            modified.append(rel)
            print(f"  updated: {rel}")
        else:
            print(f"  no change: {rel}")

    print(f"\n{len(modified)} file(s) modified out of {len(files)} total.")


if __name__ == "__main__":
    main()
