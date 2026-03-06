#!/usr/bin/env python3
"""Concept variation manager — favorites, editing, listing.

Commands:
    concept_manager.py list [--file FILE] [--favorites-only]
    concept_manager.py favorite --file FILE --index INDEX [--unfavorite]
    concept_manager.py edit --file FILE --index INDEX --field FIELD --value VALUE
    concept_manager.py generate-favorites --file FILE
"""

import argparse
import json
import sys
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent
SHARED_DIR = PROJECT_ROOT / "characters" / "_shared"


def find_concept_files() -> list[Path]:
    """Find all saved_concepts_*.json files."""
    return sorted(SHARED_DIR.glob("saved_concepts_*.json"))


def load_concepts(path: Path) -> list[dict]:
    with open(path) as f:
        return json.load(f)


def save_concepts(path: Path, concepts: list[dict]):
    with open(path, "w") as f:
        json.dump(concepts, f, indent=2, ensure_ascii=False)
        f.write("\n")


def cmd_list(args):
    """List concept variations."""
    if args.file:
        files = [SHARED_DIR / args.file]
    else:
        files = find_concept_files()

    if not files:
        print("No saved_concepts files found.")
        return

    for path in files:
        if not path.exists():
            print(f"File not found: {path}")
            continue

        concepts = load_concepts(path)
        session_id = path.stem.replace("saved_concepts_", "")
        fav_count = sum(1 for c in concepts if c.get("favorited"))

        print(f"\n{path.name} ({len(concepts)} concepts, {fav_count} favorited)")
        print("-" * 70)

        for i, c in enumerate(concepts):
            if args.favorites_only and not c.get("favorited"):
                continue

            fav = " *" if c.get("favorited") else "  "
            created = " [CREATED]" if c.get("created") else ""
            name = c.get("name", "?")
            occ = c.get("occupation", "?")
            age = c.get("age", "?")
            tags = c.get("tagline", "")[:40]

            print(f"  {i:>2}{fav}  {name:<14} {occ:<30} age {age}{created}")
            if args.verbose:
                print(f"        {tags}")


def cmd_favorite(args):
    """Toggle favorite on a concept variation."""
    path = SHARED_DIR / args.file
    if not path.exists():
        print(f"File not found: {path}")
        sys.exit(1)

    concepts = load_concepts(path)
    if args.index < 0 or args.index >= len(concepts):
        print(f"Index out of range (0-{len(concepts) - 1})")
        sys.exit(1)

    concepts[args.index]["favorited"] = not args.unfavorite
    save_concepts(path, concepts)

    name = concepts[args.index].get("name", "?")
    status = "unfavorited" if args.unfavorite else "favorited"
    print(f"{name} ({args.index}) {status}")


def cmd_edit(args):
    """Edit a field on a concept variation."""
    path = SHARED_DIR / args.file
    if not path.exists():
        print(f"File not found: {path}")
        sys.exit(1)

    concepts = load_concepts(path)
    if args.index < 0 or args.index >= len(concepts):
        print(f"Index out of range (0-{len(concepts) - 1})")
        sys.exit(1)

    concept = concepts[args.index]
    field = args.field

    if field not in concept:
        print(f"Warning: field '{field}' doesn't exist yet, creating it")

    old_value = concept.get(field, "<none>")

    # Try to parse value as JSON for complex types
    try:
        value = json.loads(args.value)
    except json.JSONDecodeError:
        value = args.value

    # Handle age as int
    if field == "age" and isinstance(value, str):
        try:
            value = int(value)
        except ValueError:
            pass

    concept[field] = value
    save_concepts(path, concepts)

    name = concept.get("name", "?")
    print(f"{name}: {field} = {old_value!r} -> {value!r}")


def cmd_generate_favorites(args):
    """Generate characters from all favorited concepts."""
    import subprocess

    path = SHARED_DIR / args.file
    if not path.exists():
        print(f"File not found: {path}")
        sys.exit(1)

    concepts = load_concepts(path)
    favorites = [(i, c) for i, c in enumerate(concepts) if c.get("favorited") and not c.get("created")]

    if not favorites:
        print("No favorited (uncreated) concepts found.")
        return

    print(f"Generating {len(favorites)} favorited concepts:")
    for i, c in favorites:
        print(f"  {i}: {c['name']} — {c['occupation']}")

    if not args.yes:
        confirm = input("\nProceed? [y/N] ")
        if confirm.strip().lower() != "y":
            print("Aborted.")
            return

    pipeline_script = PROJECT_ROOT / "characters" / "scripts" / "pipeline.py"
    for i, concept in favorites:
        name = concept["name"]
        # Build concept string from key fields
        concept_parts = [concept.get("occupation", "")]
        if concept.get("current_city"):
            concept_parts.append(f"from {concept['current_city']}")
        if concept.get("tagline"):
            concept_parts.append(f"— {concept['tagline']}")
        concept_str = ", ".join(p for p in concept_parts if p)

        print(f"\n{'=' * 60}")
        print(f"Creating: {name} — {concept_str}")
        print(f"{'=' * 60}")

        result = subprocess.run(
            [sys.executable, str(pipeline_script), "create",
             "--name", name, "--concept", concept_str],
            cwd=str(PROJECT_ROOT)
        )

        if result.returncode == 0:
            concepts[i]["created"] = True
            save_concepts(path, concepts)
            print(f"  {name} created successfully")
        else:
            print(f"  {name} FAILED (exit code {result.returncode})")
            if not args.continue_on_error:
                print("Stopping. Use --continue-on-error to skip failures.")
                break


def build_parser():
    p = argparse.ArgumentParser(description="Concept variation manager")
    sub = p.add_subparsers(dest="command", required=True)

    # list
    ls = sub.add_parser("list", help="List concept variations")
    ls.add_argument("--file", help="Specific saved_concepts file name")
    ls.add_argument("--favorites-only", action="store_true")
    ls.add_argument("--verbose", "-v", action="store_true")

    # favorite
    fav = sub.add_parser("favorite", help="Toggle favorite on a concept")
    fav.add_argument("--file", required=True, help="Saved concepts file name")
    fav.add_argument("--index", type=int, required=True, help="Concept index")
    fav.add_argument("--unfavorite", action="store_true")

    # edit
    edit = sub.add_parser("edit", help="Edit a concept field")
    edit.add_argument("--file", required=True, help="Saved concepts file name")
    edit.add_argument("--index", type=int, required=True, help="Concept index")
    edit.add_argument("--field", required=True, help="Field name to edit")
    edit.add_argument("--value", required=True, help="New value")

    # generate-favorites
    gen = sub.add_parser("generate-favorites", help="Generate characters from favorites")
    gen.add_argument("--file", required=True, help="Saved concepts file name")
    gen.add_argument("--yes", "-y", action="store_true", help="Skip confirmation")
    gen.add_argument("--continue-on-error", action="store_true")

    return p


def main():
    parser = build_parser()
    args = parser.parse_args()

    if args.command == "list":
        cmd_list(args)
    elif args.command == "favorite":
        cmd_favorite(args)
    elif args.command == "edit":
        cmd_edit(args)
    elif args.command == "generate-favorites":
        cmd_generate_favorites(args)


if __name__ == "__main__":
    main()
