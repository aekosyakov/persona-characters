# Reward Cadence Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Re-level the rewards in the 4 personality progression JSONs so the combined reward stream (packs + modes + milestones) hits the cadence "gap ≤ 3 in Lv 1-30, gap ≤ 6 in Lv 31-50".

**Architecture:** Pure JSON shuffle — only the `level` field of existing reward entries changes. No new content, no DB migration, no client changes. A new Deno test pins the cadence rule programmatically so future edits can't regress.

**Tech Stack:** Deno (edge function runtime + tests), Supabase CLI for deploy, Python for safe JSON rewrites.

**Source spec:** `docs/superpowers/specs/2026-05-16-reward-cadence-redesign-design.md`

---

## File Structure

**Modified files:**
- `supabase/functions/_shared/progression/intellectual.json` — re-level 14 unlock entries
- `supabase/functions/_shared/progression/mysterious.json` — re-level 14 unlock entries
- `supabase/functions/_shared/progression/provocative.json` — re-level 15 unlock entries
- `supabase/functions/_shared/progression/supportive.json` — re-level 14 unlock entries
- `supabase/functions/_shared/progression/index.test.ts` — append a single cadence-rule test

Each JSON edit changes only the `.level` field of existing reward objects. `payload`, `tier_required`, `accent_color`, `flavor_key`, `preview_image_url` are preserved verbatim.

The cadence test belongs in the existing `index.test.ts` because that file already pins cross-cutting invariants (orphan checks, ritual desync). Adding a sibling file would split the same concern.

---

## Task 1: Add the cadence test (must fail today)

**Files:**
- Modify: `supabase/functions/_shared/progression/index.test.ts` — append one test

- [ ] **Step 1: Append the failing cadence test**

Append to the end of `supabase/functions/_shared/progression/index.test.ts`:

```ts
// ─── cadence: graduated gap rule per 2026-05-16 redesign ───────────────────
//
// For any two adjacent reward beats (pack_unlock, mode_unlock, or
// milestone_credits) within a single personality catalog:
//   - if B.level <= 30:  B.level - A.level <= 3
//   - if B.level >  30:  B.level - A.level <= 6
// Spec: docs/superpowers/specs/2026-05-16-reward-cadence-redesign-design.md

Deno.test("cadence: every adjacent reward pair respects the graduated gap rule", () => {
  const COUNTED_TYPES = new Set([
    "photo_pack",
    "mode_unlock",
    "milestone_credits",
  ]);
  for (const p of PERSONALITIES) {
    const catalog = getProgressionCatalog(p);
    const beats = catalog.rewards
      .filter((r) => COUNTED_TYPES.has(r.type))
      .map((r) => ({ id: r.id, level: r.level }))
      .sort((a, b) => a.level - b.level);
    for (let i = 1; i < beats.length; i++) {
      const a = beats[i - 1];
      const b = beats[i];
      const gap = b.level - a.level;
      const limit = b.level <= 30 ? 3 : 6;
      assertEquals(
        gap <= limit,
        true,
        `[${p}] gap ${a.id}(Lv${a.level}) → ${b.id}(Lv${b.level}) = ${gap}, limit ${limit}`,
      );
    }
  }
});
```

- [ ] **Step 2: Run the new test to confirm it fails**

Run: `~/.deno/bin/deno test --no-check --allow-read supabase/functions/_shared/progression/index.test.ts --filter "cadence: every"`

Expected: FAIL on at least one personality because today's intellectual has Lv 18 → Lv 28 (gap 10) which violates the `≤ 3` rule. Failing message will name the offending pair.

- [ ] **Step 3: Do NOT commit yet**

The test is intentionally red. Move on to Task 2 — it goes green after all 4 JSONs are re-leveled.

---

## Task 2: Re-level intellectual.json

**Files:**
- Modify: `supabase/functions/_shared/progression/intellectual.json` — overwrite `.level` on 14 rewards

- [ ] **Step 1: Apply the new levels via Python script**

Run this script from repo root:

```bash
python3 << 'EOF'
import json
from pathlib import Path

path = Path("supabase/functions/_shared/progression/intellectual.json")
new_levels = {
    "pack_base":         1,
    "pack_library":      3,
    "pack_weather":      5,
    "pack_studio":       7,
    "mode_nerd":         9,
    "milestone_lv10":   10,
    "pack_food":        12,
    "mode_poetic":      14,
    "pack_active":      17,
    "milestone_lv20":   20,
    "pack_real":        23,
    "mode_mentor":      26,
    "pack_daily_life":  29,
    "milestone_lv30":   30,
    "mode_samurai":     34,
    "pack_cinematic":   39,
    "milestone_lv40":   40,
    "mode_astrology":   45,
    "milestone_lv50":   50,
}

with open(path) as fp:
    d = json.load(fp)

ids_in_json = {r["id"] for r in d["rewards"]}
ids_in_map = set(new_levels.keys())
missing_in_json = ids_in_map - ids_in_json
missing_in_map = ids_in_json - ids_in_map
assert not missing_in_json, f"map has unknown ids: {missing_in_json}"
assert not missing_in_map,  f"json has unmapped ids: {missing_in_map}"

for r in d["rewards"]:
    r["level"] = new_levels[r["id"]]

d["rewards"].sort(key=lambda r: r["level"])
d["version"] = "2026-05-16"

with open(path, "w") as fp:
    json.dump(d, fp, indent=2, ensure_ascii=False)
    fp.write("\n")
print(f"intellectual.json: {len(d['rewards'])} rewards re-leveled")
EOF
```

Expected output: `intellectual.json: 19 rewards re-leveled`

The assertions guard against silent drift — if the JSON has a reward id we didn't account for (or vice versa), the script aborts before writing.

- [ ] **Step 2: Eyeball the result**

Run: `python3 -c "import json; d=json.load(open('supabase/functions/_shared/progression/intellectual.json')); [print(f'  Lv {r[\"level\"]:2}  {r[\"id\"]}') for r in d['rewards']]"`

Expected output (in this exact order):
```
  Lv  1  pack_base
  Lv  3  pack_library
  Lv  5  pack_weather
  Lv  7  pack_studio
  Lv  9  mode_nerd
  Lv 10  milestone_lv10
  Lv 12  pack_food
  Lv 14  mode_poetic
  Lv 17  pack_active
  Lv 20  milestone_lv20
  Lv 23  pack_real
  Lv 26  mode_mentor
  Lv 29  pack_daily_life
  Lv 30  milestone_lv30
  Lv 34  mode_samurai
  Lv 39  pack_cinematic
  Lv 40  milestone_lv40
  Lv 45  mode_astrology
  Lv 50  milestone_lv50
```

If anything is off, fix the `new_levels` map and re-run the script — it's idempotent.

---

## Task 3: Re-level mysterious.json

**Files:**
- Modify: `supabase/functions/_shared/progression/mysterious.json`

- [ ] **Step 1: Apply the new levels via Python script**

```bash
python3 << 'EOF'
import json
from pathlib import Path

path = Path("supabase/functions/_shared/progression/mysterious.json")
new_levels = {
    "pack_base":         1,
    "pack_night":        3,
    "pack_weather":      5,
    "pack_midnight":     7,
    "mode_poetic":       9,
    "milestone_lv10":   10,
    "pack_vibe":        12,
    "mode_vampire":     14,
    "pack_real":        17,
    "milestone_lv20":   20,
    "mode_noir":        23,
    "pack_daily_life":  26,
    "pack_after_dark":  29,
    "milestone_lv30":   30,
    "mode_samurai":     34,
    "pack_cinematic":   39,
    "milestone_lv40":   40,
    "mode_astrology":   45,
    "milestone_lv50":   50,
}

with open(path) as fp:
    d = json.load(fp)

ids_in_json = {r["id"] for r in d["rewards"]}
ids_in_map = set(new_levels.keys())
assert not (ids_in_map - ids_in_json), f"map has unknown ids: {ids_in_map - ids_in_json}"
assert not (ids_in_json - ids_in_map), f"json has unmapped ids: {ids_in_json - ids_in_map}"

for r in d["rewards"]:
    r["level"] = new_levels[r["id"]]
d["rewards"].sort(key=lambda r: r["level"])
d["version"] = "2026-05-16"

with open(path, "w") as fp:
    json.dump(d, fp, indent=2, ensure_ascii=False)
    fp.write("\n")
print(f"mysterious.json: {len(d['rewards'])} rewards re-leveled")
EOF
```

Expected output: `mysterious.json: 19 rewards re-leveled`

- [ ] **Step 2: Eyeball the result**

Run: `python3 -c "import json; d=json.load(open('supabase/functions/_shared/progression/mysterious.json')); [print(f'  Lv {r[\"level\"]:2}  {r[\"id\"]}') for r in d['rewards']]"`

Expected:
```
  Lv  1  pack_base
  Lv  3  pack_night
  Lv  5  pack_weather
  Lv  7  pack_midnight
  Lv  9  mode_poetic
  Lv 10  milestone_lv10
  Lv 12  pack_vibe
  Lv 14  mode_vampire
  Lv 17  pack_real
  Lv 20  milestone_lv20
  Lv 23  mode_noir
  Lv 26  pack_daily_life
  Lv 29  pack_after_dark
  Lv 30  milestone_lv30
  Lv 34  mode_samurai
  Lv 39  pack_cinematic
  Lv 40  milestone_lv40
  Lv 45  mode_astrology
  Lv 50  milestone_lv50
```

---

## Task 4: Re-level provocative.json

**Files:**
- Modify: `supabase/functions/_shared/progression/provocative.json`

Provocative is the asymmetric personality — 15 unlocks instead of 14. The extra slot is `pack_active` at Lv 16.

- [ ] **Step 1: Apply the new levels via Python script**

```bash
python3 << 'EOF'
import json
from pathlib import Path

path = Path("supabase/functions/_shared/progression/provocative.json")
new_levels = {
    "pack_base":         1,
    "pack_night":        3,
    "pack_style":        5,
    "pack_date":         7,
    "mode_charmer":      9,
    "milestone_lv10":   10,
    "pack_vibe":        12,
    "mode_vampire":     14,
    "pack_active":      16,
    "pack_real":        19,
    "milestone_lv20":   20,
    "mode_anime":       23,
    "pack_after_dark":  26,
    "mode_rockstar":    29,
    "milestone_lv30":   30,
    "pack_party":       34,
    "pack_cinematic":   39,
    "milestone_lv40":   40,
    "mode_royalty":     45,
    "milestone_lv50":   50,
}

with open(path) as fp:
    d = json.load(fp)

ids_in_json = {r["id"] for r in d["rewards"]}
ids_in_map = set(new_levels.keys())
assert not (ids_in_map - ids_in_json), f"map has unknown ids: {ids_in_map - ids_in_json}"
assert not (ids_in_json - ids_in_map), f"json has unmapped ids: {ids_in_json - ids_in_map}"

for r in d["rewards"]:
    r["level"] = new_levels[r["id"]]
d["rewards"].sort(key=lambda r: r["level"])
d["version"] = "2026-05-16"

with open(path, "w") as fp:
    json.dump(d, fp, indent=2, ensure_ascii=False)
    fp.write("\n")
print(f"provocative.json: {len(d['rewards'])} rewards re-leveled")
EOF
```

Expected output: `provocative.json: 20 rewards re-leveled`

- [ ] **Step 2: Eyeball the result**

Run: `python3 -c "import json; d=json.load(open('supabase/functions/_shared/progression/provocative.json')); [print(f'  Lv {r[\"level\"]:2}  {r[\"id\"]}') for r in d['rewards']]"`

Expected:
```
  Lv  1  pack_base
  Lv  3  pack_night
  Lv  5  pack_style
  Lv  7  pack_date
  Lv  9  mode_charmer
  Lv 10  milestone_lv10
  Lv 12  pack_vibe
  Lv 14  mode_vampire
  Lv 16  pack_active
  Lv 19  pack_real
  Lv 20  milestone_lv20
  Lv 23  mode_anime
  Lv 26  pack_after_dark
  Lv 29  mode_rockstar
  Lv 30  milestone_lv30
  Lv 34  pack_party
  Lv 39  pack_cinematic
  Lv 40  milestone_lv40
  Lv 45  mode_royalty
  Lv 50  milestone_lv50
```

---

## Task 5: Re-level supportive.json

**Files:**
- Modify: `supabase/functions/_shared/progression/supportive.json`

- [ ] **Step 1: Apply the new levels via Python script**

```bash
python3 << 'EOF'
import json
from pathlib import Path

path = Path("supabase/functions/_shared/progression/supportive.json")
new_levels = {
    "pack_base":         1,
    "pack_cozy":         3,
    "pack_weather":      5,
    "pack_date":         7,
    "mode_therapist":    9,
    "milestone_lv10":   10,
    "pack_food":        12,
    "mode_poetic":      14,
    "pack_active":      17,
    "milestone_lv20":   20,
    "pack_real":        23,
    "mode_anime":       26,
    "pack_daily_life":  29,
    "milestone_lv30":   30,
    "mode_mentor":      34,
    "pack_cinematic":   39,
    "milestone_lv40":   40,
    "mode_royalty":     45,
    "milestone_lv50":   50,
}

with open(path) as fp:
    d = json.load(fp)

ids_in_json = {r["id"] for r in d["rewards"]}
ids_in_map = set(new_levels.keys())
assert not (ids_in_map - ids_in_json), f"map has unknown ids: {ids_in_map - ids_in_json}"
assert not (ids_in_json - ids_in_map), f"json has unmapped ids: {ids_in_json - ids_in_map}"

for r in d["rewards"]:
    r["level"] = new_levels[r["id"]]
d["rewards"].sort(key=lambda r: r["level"])
d["version"] = "2026-05-16"

with open(path, "w") as fp:
    json.dump(d, fp, indent=2, ensure_ascii=False)
    fp.write("\n")
print(f"supportive.json: {len(d['rewards'])} rewards re-leveled")
EOF
```

Expected output: `supportive.json: 19 rewards re-leveled`

- [ ] **Step 2: Eyeball the result**

Run: `python3 -c "import json; d=json.load(open('supabase/functions/_shared/progression/supportive.json')); [print(f'  Lv {r[\"level\"]:2}  {r[\"id\"]}') for r in d['rewards']]"`

Expected:
```
  Lv  1  pack_base
  Lv  3  pack_cozy
  Lv  5  pack_weather
  Lv  7  pack_date
  Lv  9  mode_therapist
  Lv 10  milestone_lv10
  Lv 12  pack_food
  Lv 14  mode_poetic
  Lv 17  pack_active
  Lv 20  milestone_lv20
  Lv 23  pack_real
  Lv 26  mode_anime
  Lv 29  pack_daily_life
  Lv 30  milestone_lv30
  Lv 34  mode_mentor
  Lv 39  pack_cinematic
  Lv 40  milestone_lv40
  Lv 45  mode_royalty
  Lv 50  milestone_lv50
```

---

## Task 6: All progression + rituals tests pass

**Files:** (none modified — verification only)

- [ ] **Step 1: Run the full progression test file**

Run: `~/.deno/bin/deno test --no-check --allow-read supabase/functions/_shared/progression/index.test.ts`

Expected: all tests pass, **including** the cadence test added in Task 1.

If the cadence test still fails, the failure message names the offending personality + reward pair. Fix the `new_levels` map for that personality and re-run that personality's Task script.

- [ ] **Step 2: Run rituals tests (they import rituals.ts which boots off progression JSONs)**

Run: `~/.deno/bin/deno test --no-check --allow-read supabase/functions/_shared/rituals.test.ts`

Expected: 3 tests pass. The `RITUAL_DEFINITIONS` resolver must still boot — none of the ritual unlock fallback levels overlap with new pack/mode levels in a problematic way (fallbacks live in `RITUAL_LEVEL_FALLBACK`, not in catalogs).

- [ ] **Step 3: Type-check edge functions that bundle progression**

Run: `~/.deno/bin/deno check supabase/functions/cron-rituals/index.ts supabase/functions/rituals/index.ts supabase/functions/pulse/index.ts supabase/functions/character-catalog/index.ts supabase/functions/chat-stream/index.ts`

Expected: all 5 succeed, no errors.

---

## Task 7: Deploy

**Files:** (none — deploy step)

The progression JSONs ship inside edge function bundles. Every function that imports the progression chain must be redeployed.

- [ ] **Step 1: Deploy the 7 affected functions**

Run each in sequence (they're independent, but run sequentially for readable logs):

```bash
supabase functions deploy cron-rituals --no-verify-jwt
supabase functions deploy rituals --no-verify-jwt
supabase functions deploy pulse --no-verify-jwt
supabase functions deploy character-catalog --no-verify-jwt
supabase functions deploy generate-rewards-flavor --no-verify-jwt
supabase functions deploy chat-stream --no-verify-jwt
supabase functions deploy messenger-webhook --no-verify-jwt
```

Each should output:
```
Bundling Function: <name>
Deploying Function: <name> (script size: …)
Deployed Functions on project pgzailvadrtccrtnlspm: <name>
```

If any deploy errors, stop and investigate — do not proceed to verification.

- [ ] **Step 2: Smoke-test the deployment**

Pull recent edge-function logs:

```bash
echo "Fetch recent edge-function logs via supabase MCP get_logs or dashboard"
```

(In Claude Code, use the `mcp__supabase__get_logs` tool with `service: "edge-function"`, `project_id: "pgzailvadrtccrtnlspm"`.)

Expected: no 5xx errors for `cron-rituals`, `rituals`, `pulse`, `character-catalog`, `chat-stream` in the post-deploy window. Pre-existing `chat-stream` 401s on unauthed pre-flight checks are not deployment regressions.

- [ ] **Step 3: Eyeball Pulse for a Lv 5 test user**

If you have a Lv 5 user account: open the app, navigate to a primary character's Pulse "Что впереди". Confirm the next upcoming reward is `pack_weather` (Lv 5) or `pack_studio` (Lv 7) — proves the new layout is live.

If no test account is available, query the deployed function directly:
```bash
curl "https://pgzailvadrtccrtnlspm.supabase.co/functions/v1/character-catalog?character_id=lena" \
  -H "Authorization: Bearer <user-anon-token>"
```
And confirm the returned `rewards` list reflects the new levels (e.g., `pack_library` at Lv 3 for an intellectual character).

---

## Task 8: Commit

**Files:** (commit only)

- [ ] **Step 1: Stage and commit**

```bash
git add \
  supabase/functions/_shared/progression/intellectual.json \
  supabase/functions/_shared/progression/mysterious.json \
  supabase/functions/_shared/progression/provocative.json \
  supabase/functions/_shared/progression/supportive.json \
  supabase/functions/_shared/progression/index.test.ts \
  docs/superpowers/specs/2026-05-16-reward-cadence-redesign-design.md \
  docs/superpowers/plans/2026-05-16-reward-cadence-redesign.md

git commit -m "$(cat <<'EOF'
progression: graduated reward cadence (step 2-3 early, 4-5-6 late)

Re-level rewards in all 4 personality progression JSONs so the combined
stream (packs + modes + milestones) has gap ≤ 3 in Lv 1-30 and gap ≤ 6
in Lv 31-50. Closes the worst gap today (Lv 18 → Lv 28 = 10 levels in
intellectual/supportive). No new content, no DB migration.

Adds a programmatic cadence test that pins the rule for future edits.

Spec: docs/superpowers/specs/2026-05-16-reward-cadence-redesign-design.md

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

- [ ] **Step 2: Confirm the commit landed**

Run: `git log -1 --oneline`

Expected: the commit message above appears as HEAD.

---

## Rollback

Single `git revert HEAD` of the commit from Task 8, then redeploy the 7 functions from Task 7. No data migration to undo — level positions live only in the JSON bundles.
