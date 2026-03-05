#!/usr/bin/env bash
#
# deploy_remote.sh — Deploy character data to remote Supabase
#
# Usage:
#   ./scripts/deploy_remote.sh              # full deploy: migrations + seed + images
#   ./scripts/deploy_remote.sh --seed-only  # just apply character seed data
#   ./scripts/deploy_remote.sh --dry-run    # preview what would happen
#   ./scripts/deploy_remote.sh --skip-images # migrations + seed, no image upload
#
# Prerequisites:
#   - psql on PATH (brew install libpq && brew link --force libpq)
#   - DATABASE_URL in .env (get from Supabase Dashboard > Settings > Database > Connection string URI)
#   - Python 3 with project dependencies
#
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

# ── Defaults ──────────────────────────────────────────────────
SEED_ONLY=false
DRY_RUN=false
SKIP_IMAGES=false

# ── Parse args ────────────────────────────────────────────────
while [[ $# -gt 0 ]]; do
  case "$1" in
    --seed-only)  SEED_ONLY=true; shift ;;
    --dry-run)    DRY_RUN=true; shift ;;
    --skip-images) SKIP_IMAGES=true; shift ;;
    -h|--help)
      head -14 "$0" | tail -13
      exit 0
      ;;
    *)
      echo "Unknown option: $1"
      exit 1
      ;;
  esac
done

# ── Load .env ─────────────────────────────────────────────────
if [[ -f "$PROJECT_ROOT/.env" ]]; then
  set -a
  # shellcheck disable=SC1091
  source "$PROJECT_ROOT/.env"
  set +a
fi

# ── Derive DATABASE_URL if not set ────────────────────────────
if [[ -z "${DATABASE_URL:-}" ]]; then
  # Auto-construct from SUPABASE_URL + SUPABASE_DATABASE_PASSWORD
  if [[ -n "${SUPABASE_URL:-}" && -n "${SUPABASE_DATABASE_PASSWORD:-}" ]]; then
    # Extract project ref from https://xxxxx.supabase.co
    PROJECT_REF="${SUPABASE_URL#https://}"
    PROJECT_REF="${PROJECT_REF%.supabase.co}"
    # URL-encode the password (handle special chars like !, @, #)
    ENCODED_PW=$(python3 -c "import urllib.parse; print(urllib.parse.quote('${SUPABASE_DATABASE_PASSWORD//\'/\\\'}', safe=''))")
    # Use direct connection (not pooler) — deterministic from project ref
    DATABASE_URL="postgresql://postgres:${ENCODED_PW}@db.${PROJECT_REF}.supabase.co:5432/postgres"
    echo "  (Derived DATABASE_URL from SUPABASE_URL + SUPABASE_DATABASE_PASSWORD)"
  else
    echo "ERROR: DATABASE_URL not set, and cannot derive from SUPABASE_URL + SUPABASE_DATABASE_PASSWORD."
    echo ""
    echo "Either set DATABASE_URL directly in .env, or ensure SUPABASE_URL and SUPABASE_DATABASE_PASSWORD are set."
    echo "Get DATABASE_URL from: Supabase Dashboard > Settings > Database > Connection string (URI)"
    echo "Example: postgresql://postgres.[ref]:[password]@db.[ref].supabase.co:5432/postgres"
    exit 1
  fi
fi

if ! command -v psql &>/dev/null; then
  echo "ERROR: psql not found on PATH."
  echo "Install with: brew install libpq && brew link --force libpq"
  exit 1
fi

PYTHON="${PYTHON:-python3}"
SEED_SQL="$PROJECT_ROOT/supabase/seed.sql"
CODEGEN_SCRIPT="$PROJECT_ROOT/characters/scripts/generate_seed_sql.py"

# ── Header ────────────────────────────────────────────────────
echo ""
echo "============================================================"
echo "  Persona AI — Remote Deploy"
echo "============================================================"
echo "  Seed only:    $SEED_ONLY"
echo "  Dry run:      $DRY_RUN"
echo "  Skip images:  $SKIP_IMAGES"
echo "  Database:     ${DATABASE_URL%%@*}@..."
echo "============================================================"
echo ""

# ── Step 1: Push migrations (unless --seed-only) ─────────────
if [[ "$SEED_ONLY" == false ]]; then
  echo "── Step 1: Push migrations to remote ──"
  if [[ "$DRY_RUN" == true ]]; then
    echo "  [DRY RUN] Would run: supabase db push"
  else
    (cd "$PROJECT_ROOT" && supabase db push)
  fi
  echo ""
fi

# ── Step 2: Regenerate seed.sql ───────────────────────────────
echo "── Step 2: Regenerate seed.sql from character JSON ──"
if [[ "$DRY_RUN" == true ]]; then
  echo "  [DRY RUN] Would run: $PYTHON $CODEGEN_SCRIPT"
else
  "$PYTHON" "$CODEGEN_SCRIPT"
fi
echo ""

# ── Step 3: Apply seed.sql to remote via psql ────────────────
echo "── Step 3: Apply seed.sql to remote database ──"
if [[ ! -f "$SEED_SQL" ]]; then
  echo "  ERROR: $SEED_SQL not found. Codegen may have failed."
  exit 1
fi

LINE_COUNT=$(wc -l < "$SEED_SQL" | tr -d ' ')
echo "  File: $SEED_SQL ($LINE_COUNT lines)"

if [[ "$DRY_RUN" == true ]]; then
  echo "  [DRY RUN] Would run: psql \$DATABASE_URL -f $SEED_SQL"
else
  echo "  Applying..."
  psql "$DATABASE_URL" -f "$SEED_SQL"
  echo "  Seed data applied successfully."
fi
echo ""

# ── Step 3b: Apply gallery photo levels ────────────────────
GALLERY_SQL="$PROJECT_ROOT/supabase/seed_gallery_photo_levels.sql"
GALLERY_SCRIPT="$PROJECT_ROOT/characters/scripts/seed_gallery_photo_levels.py"
if [[ -f "$GALLERY_SCRIPT" ]]; then
  echo "── Step 3b: Regenerate & apply gallery photo levels ──"
  if [[ "$DRY_RUN" == true ]]; then
    echo "  [DRY RUN] Would regenerate and apply gallery_photo_levels"
  else
    "$PYTHON" "$GALLERY_SCRIPT" > "$GALLERY_SQL"
    psql "$DATABASE_URL" -f "$GALLERY_SQL"
    echo "  Gallery photo levels applied."
  fi
  echo ""
fi

# ── Step 3c: Deploy changed edge functions ─────────────────
if [[ "$SEED_ONLY" == false ]]; then
  echo "── Step 3c: Deploy edge functions ──"
  FUNCTIONS_DIR="$PROJECT_ROOT/supabase/functions"
  # List of all deployable functions (directories with index.ts)
  EDGE_FUNCTIONS=()
  for fn_dir in "$FUNCTIONS_DIR"/*/; do
    fn_name="$(basename "$fn_dir")"
    # Skip _shared and hidden dirs
    [[ "$fn_name" == _* ]] && continue
    [[ -f "$fn_dir/index.ts" ]] || continue
    EDGE_FUNCTIONS+=("$fn_name")
  done

  if [[ "$DRY_RUN" == true ]]; then
    echo "  [DRY RUN] Would deploy: ${EDGE_FUNCTIONS[*]}"
  else
    for fn in "${EDGE_FUNCTIONS[@]}"; do
      echo "  Deploying $fn..."
      (cd "$PROJECT_ROOT" && supabase functions deploy "$fn" --no-verify-jwt 2>&1 | grep -E "^(Deployed|Error)" || true)
    done
    echo "  Edge functions deployed."
  fi
  echo ""
fi

# ── Step 4: Upload images (unless --seed-only or --skip-images) ──
if [[ "$SEED_ONLY" == false && "$SKIP_IMAGES" == false ]]; then
  echo "── Step 4: Upload images to Supabase Storage ──"
  if [[ "$DRY_RUN" == true ]]; then
    echo "  [DRY RUN] Would upload images via pipeline.py deploy --skip-upload=false"
    echo "  (Image upload not included in dry run — run without --dry-run to upload)"
  else
    echo "  Note: Image upload uses pipeline.py's upload logic."
    echo "  To upload images for a specific character, run:"
    echo "    python characters/scripts/pipeline.py deploy --character <id>"
    echo ""
    echo "  Skipping bulk image upload (run per-character deploy for images)."
  fi
  echo ""
else
  echo "── Step 4: Image upload skipped ──"
  echo ""
fi

# ── Done ──────────────────────────────────────────────────────
echo "============================================================"
echo "  Deploy complete!"
if [[ "$DRY_RUN" == true ]]; then
  echo "  (This was a dry run — no changes were made)"
fi
echo "============================================================"
echo ""
echo "Verify:"
echo "  - Supabase Dashboard > Table Editor > characters"
echo "  - Open the app and check character data loads"
echo ""
