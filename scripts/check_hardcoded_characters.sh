#!/bin/bash
# Checks for hardcoded character ID maps/switches in Edge Functions.
# Run: bash scripts/check_hardcoded_characters.sh

set -euo pipefail

FUNCTIONS_DIR="supabase/functions"
VIOLATIONS=0

echo "Checking for hardcoded character IDs in Edge Functions..."

# Pattern: objects/maps with 3+ character IDs as keys
# We grep for files containing 3+ known character IDs as property keys
CHARACTER_IDS="sofia maya lena nadia marcus kai aria luna leo ren raven sasha victor yuki zara finn meera morrigan seraphine"

for ts_file in $(find "$FUNCTIONS_DIR" -name "*.ts" -not -path "*/_shared/test*"); do
    count=0
    found_ids=""
    for cid in $CHARACTER_IDS; do
        if grep -qE "(\"$cid\"|'$cid'|$cid:)" "$ts_file" 2>/dev/null; then
            count=$((count + 1))
            found_ids="$found_ids $cid"
        fi
    done

    if [ "$count" -ge 3 ]; then
        echo "VIOLATION: $ts_file has $count hardcoded character IDs:$found_ids"
        VIOLATIONS=$((VIOLATIONS + 1))
    fi
done

if [ "$VIOLATIONS" -gt 0 ]; then
    echo ""
    echo "FAILED: $VIOLATIONS file(s) with hardcoded character IDs."
    echo "Character data must come from the 'characters' table in Supabase."
    exit 1
else
    echo "PASSED: No hardcoded character ID maps found."
    exit 0
fi
