#!/usr/bin/env bash
#
# deploy_function.sh — Deploy edge function with pre-checks
#
# Usage:
#   ./scripts/deploy_function.sh <function-name>
#   ./scripts/deploy_function.sh chat-stream
#   ./scripts/deploy_function.sh scheduled-messages
#   ./scripts/deploy_function.sh --all    # deploy all functions
#
# Checks:
#   1. deno lint — catches unused vars, unreachable code, etc.
#   2. deno check — TypeScript type errors (warnings only, doesn't block)
#   3. supabase functions deploy --no-verify-jwt
#
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
DENO="$HOME/.deno/bin/deno"

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[0;33m'
NC='\033[0m'

if [[ $# -lt 1 ]]; then
  echo "Usage: $0 <function-name|--all>"
  exit 1
fi

# All deployable functions
ALL_FUNCTIONS=(
  chat-stream
  scheduled-messages
  deliver-photos
  extract-memories
  generate-diary-entry
  generate-guidance
  get-music-opinion
  health-check
  google-oauth-callback
  resolve-steam-id
  tvmaze-watchlist
  consolidate-memories
  messenger-webhook
  widget-content
  generate-character
  generate-character-avatar
  moderate-content
)

deploy_one() {
  local fn="$1"
  local fn_path="$PROJECT_ROOT/supabase/functions/$fn/index.ts"

  if [[ ! -f "$fn_path" ]]; then
    echo -e "${RED}✗ Function not found: $fn${NC}"
    return 1
  fi

  echo -e "\n${GREEN}═══ Deploying: $fn ═══${NC}"

  # ── 1. Deno lint ──
  if command -v "$DENO" &>/dev/null; then
    echo -e "${YELLOW}→ Lint...${NC}"
    if ! "$DENO" lint --no-lock "$fn_path" 2>&1 | head -20; then
      echo -e "${RED}✗ Lint failed for $fn${NC}"
      read -p "Deploy anyway? [y/N] " -n 1 -r
      echo
      if [[ ! $REPLY =~ ^[Yy]$ ]]; then
        return 1
      fi
    fi

    # ── 2. Type check (warnings only) ──
    echo -e "${YELLOW}→ Type check...${NC}"
    local tc_output
    tc_output=$("$DENO" check --no-lock "$fn_path" 2>&1 || true)
    local tc_errors=$(echo "$tc_output" | grep -c "ERROR" || true)
    if [[ $tc_errors -gt 0 ]]; then
      echo -e "${YELLOW}⚠ $tc_errors type warnings (most are supabase-js generics, not blocking)${NC}"
      echo "$tc_output" | grep "ERROR" | head -5
    else
      echo -e "${GREEN}✓ No type errors${NC}"
    fi
  else
    echo -e "${YELLOW}⚠ deno not found, skipping checks${NC}"
  fi

  # ── 3. Deploy ──
  echo -e "${YELLOW}→ Deploying...${NC}"
  supabase functions deploy "$fn" --no-verify-jwt 2>&1
  echo -e "${GREEN}✓ Deployed: $fn${NC}"
}

if [[ "$1" == "--all" ]]; then
  echo "Deploying all ${#ALL_FUNCTIONS[@]} functions..."
  for fn in "${ALL_FUNCTIONS[@]}"; do
    deploy_one "$fn" || true
  done
else
  for fn in "$@"; do
    deploy_one "$fn"
  done
fi

echo -e "\n${GREEN}Done.${NC}"
