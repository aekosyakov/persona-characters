# Pulse Reward Preview Imagery Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the synthetic-gradient look of the Pulse "Что впереди" feed with real preview imagery — 24 universal hero images (12 photo packs + 8 voice modes + 4 rituals) wired through `rewards_catalog.preview_image_url`, served from a public Supabase Storage bucket, surfaced through the existing `fetchFeed` flow, and resilient to UGC characters (zero per-character generation).

**Architecture:**
- One nullable column on `rewards_catalog`; one Storage bucket; one Python pipeline script generating per-`flavor_key` WebPs once.
- `fetchFeed` adds a single field to its SELECT and threads `preview_image_url: string | null` through every `FeedItem` (catalog rows pass through, drip synthesises `null`, `foldMilestoneBonus` carries the main item's preview).
- Drip and milestone rows render text-with-icon (no preview); only catalog rewards with a generated WebP show a hero image.

**Tech Stack:** ALTER TABLE migration; **existing** public Supabase Storage bucket `character-images` (subfolder `_shared/reward_previews/`); Python 3 + `google-genai` + `Pillow` + `requests` for the pipeline (mirrors existing `generate_avatars.py` / `generate_gallery.py` / `pipeline.py:_upload_images()` patterns); JPEG quality 92 to match every other image in the codebase; Deno + `_shared/pulse.ts` for the server changes.

**Reuse, do not reinvent:**
- Visual style baseline comes from `characters/_shared/style_directive.json` (`base_style` / `style_short`). We extend it with one new key for character-free scenes; we do **not** invent a parallel style direction.
- Image format = JPEG quality 92, same as every other generator in `characters/scripts/`.
- Storage upload follows `pipeline.py:_upload_images()` (POST `/storage/v1/object/{bucket}/{path}` with `Content-Type: image/jpeg`, `x-upsert: true`, service-role bearer).
- Bucket is the existing public `character-images`; subfolder convention follows `_shared/categories/` precedent.

**Spec:** `docs/superpowers/specs/2026-05-04-pulse-reward-preview-imagery-design.md`

---

## File Structure

**Create:**

| Path | Responsibility |
|---|---|
| `supabase/migrations/00157_rewards_catalog_preview_image_url.sql` | Add `preview_image_url text NULL` column |
| `characters/_shared/reward_preview_prompts.json` | Per-`flavor_key` art-direction prompt strings (24 entries) |
| `characters/scripts/generate_reward_previews.py` | One-shot pipeline: load catalog + prompts → Gemini → WebP → Storage → DB UPDATE |
| `supabase/functions/_shared/pulse.test.ts` | Deno tests for `foldMilestoneBonus` and drip-synthesis preview-field plumbing |
| `docs/pulse-reward-preview-handoff.md` | Server handoff doc for client-side work + ops runbook |

**Modify:**

| Path | Change |
|---|---|
| `supabase/functions/_shared/pulse.ts` | `FeedItem.preview_image_url`; SELECT it in `fetchFeed`; thread through catalog mapping, drip synthesis, and `foldMilestoneBonus` |

**Storage:** uses the **existing** public bucket `character-images` (already provisioned, already used by `_shared/categories/*.jpg` and per-character images). New subfolder `_shared/reward_previews/` follows the same convention. **No bucket creation needed.**

| Bucket | Subfolder | Files |
|---|---|---|
| `character-images` (existing, public) | `_shared/reward_previews/` | One JPEG per `flavor_key`, e.g. `pack_night.jpg`, `mode_vampire.jpg`, `ritual_daily_look.jpg` |

---

## Task 1: Add `preview_image_url` column to `rewards_catalog`

**Files:**
- Create: `supabase/migrations/00157_rewards_catalog_preview_image_url.sql`

- [ ] **Step 1: Confirm 00157 is the next free slot**

Run:
```bash
ls supabase/migrations/ | sort | tail -5
```

Expected: highest existing number is `00156_*`. If it's higher (more migrations landed since this plan was written), bump the slot number in this task and re-check. Plan-time slot drift is real — see precedent in commit `7f12540`.

- [ ] **Step 2: Write the migration**

Create `supabase/migrations/00157_rewards_catalog_preview_image_url.sql`:

```sql
-- rewards_catalog.preview_image_url — V1 hero imagery substrate.
--
-- Single nullable text column. Filled by the
-- characters/scripts/generate_reward_previews.py pipeline. Drip and
-- milestone rows stay null intentionally — they render text-with-icon.
-- Future per-character override lives in
-- character_rewards_flavor.flavor.preview_image_url; this column is
-- the generic fallback. See
-- docs/superpowers/specs/2026-05-04-pulse-reward-preview-imagery-design.md.

ALTER TABLE public.rewards_catalog
  ADD COLUMN IF NOT EXISTS preview_image_url text NULL;
```

- [ ] **Step 3: Apply via MCP**

Use `mcp__supabase__apply_migration` with:
- `project_id`: `pgzailvadrtccrtnlspm`
- `name`: `rewards_catalog_preview_image_url`
- `query`: the SQL block from Step 2

Expected: `{"success": true}`.

- [ ] **Step 4: Verify column exists**

Run via `mcp__supabase__execute_sql` against `pgzailvadrtccrtnlspm`:

```sql
SELECT column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'rewards_catalog'
  AND column_name = 'preview_image_url';
```

Expected: one row, `data_type='text'`, `is_nullable='YES'`.

- [ ] **Step 5: Verify all existing rows have preview_image_url null**

```sql
SELECT
  COUNT(*) AS total,
  COUNT(preview_image_url) AS with_url
FROM public.rewards_catalog;
```

Expected: `total = 26` (12 packs + 8 modes + 4 rituals + 2 milestones — adjust if catalog has changed since plan time), `with_url = 0`.

- [ ] **Step 6: Commit**

```bash
git add supabase/migrations/00157_rewards_catalog_preview_image_url.sql
git commit -m "rewards: add preview_image_url column for hero imagery"
```

---

## Task 2: Wire `preview_image_url` through `fetchFeed` and `FeedItem`

**Files:**
- Modify: `supabase/functions/_shared/pulse.ts`

- [ ] **Step 1: Add the field to `FeedItem`**

In `supabase/functions/_shared/pulse.ts`, locate the existing `FeedItem` interface (the one with `bonus: string | null`) and append:

```ts
export interface FeedItem {
  reward_id: string;
  level: number;
  category: RewardCategory;
  type: RewardType;
  state: FeedState;
  title: string;
  description: string;
  tier_required: SubscriptionTier;
  bonus: string | null;
  /** Per-flavor_key hero image hosted in Supabase Storage's
   *  rewards-previews bucket. Null for synthesised drip rows and for
   *  milestone_credits rows that didn't receive a generated preview.
   *  See docs/superpowers/specs/2026-05-04-pulse-reward-preview-imagery-design.md. */
  preview_image_url: string | null;
}
```

- [ ] **Step 2: Add the column to the catalog SELECT**

In the same file, find the existing catalog query inside `fetchFeed`:

```ts
const { data: catalogRows, error: catErr } = await supabase
  .from("rewards_catalog")
  .select("id, level, tier_required, category, type, flavor_key, display_order")
  .gte("level", ctx.level)
  .order("level", { ascending: true })
  .order("display_order", { ascending: true });
```

Replace the `.select(...)` argument with:

```ts
.select("id, level, tier_required, category, type, flavor_key, display_order, preview_image_url")
```

- [ ] **Step 3: Pass it through in the catalog → FeedItem mapping**

Find the existing `rawCatalogItems` mapping in `fetchFeed` and add the new field:

```ts
const rawCatalogItems: FeedItem[] = eligible.map((r) => {
  const flavor = flavorByKey.get(r.flavor_key as string) ?? {};
  const flavorKey = r.flavor_key as string;
  const type = r.type as RewardType;
  return {
    reward_id: r.id as string,
    level: r.level as number,
    category: r.category as RewardCategory,
    type,
    state: r.level === ctx.level ? "just_unlocked" : "next",
    title: flavorTitle(flavorKey, flavor),
    description: flavorDescription(type, flavor),
    tier_required: r.tier_required as SubscriptionTier,
    bonus: null,
    preview_image_url: (r.preview_image_url as string | null) ?? null,
  };
});
```

- [ ] **Step 4: Synthesise null on drip items**

Find the drip-synthesis loop (the one that pushes `level_drip` items into `dripItems`). Add `preview_image_url: null`:

```ts
dripItems.push({
  reward_id: `lvl_drip_${lvl}`,
  level: lvl,
  category: "photo",
  type: "level_drip",
  state: "next",
  title: amount === 1 ? "+1 photo credit" : `+${amount} photo credits`,
  description: "",
  tier_required: "free",
  bonus: null,
  preview_image_url: null,
});
```

- [ ] **Step 5: Make `foldMilestoneBonus` carry the preview through**

The current implementation reads:

```ts
if (milestones.length === 1 && others.length === 1) {
  out.push({ ...others[0], bonus: milestones[0].title });
}
```

The spread already preserves `others[0].preview_image_url` (which is what we want — Real Pack's preview survives, milestone_lv25's null preview is dropped). No change needed in this step beyond verifying the spread does the right thing in the test at Task 3.

Add a clarifying comment above the merge:

```ts
if (milestones.length === 1 && others.length === 1) {
  // Spread preserves others[0].preview_image_url (catalog hero) and
  // others[0].bonus=null is overwritten by the milestone title.
  out.push({ ...others[0], bonus: milestones[0].title });
}
```

- [ ] **Step 6: Lint + Deno tests**

Run:
```bash
deno check supabase/functions/_shared/pulse.ts
deno test supabase/functions/_shared/
```

Expected: no type errors; existing tests pass.

- [ ] **Step 7: Commit**

```bash
git add supabase/functions/_shared/pulse.ts
git commit -m "pulse: thread preview_image_url through fetchFeed"
```

---

## Task 3: Add Deno tests for `foldMilestoneBonus` preview behaviour

**Files:**
- Create: `supabase/functions/_shared/pulse.test.ts`

The repository already has Deno tests for many `_shared/` modules but none for `pulse.ts`. We add a focused test file that exercises the parts changed in Task 2 — specifically that the milestone fold preserves `preview_image_url` correctly. Direct tests on `fetchFeed` would require a fake Supabase client; we keep this task tight and test only the pure helper.

- [ ] **Step 1: Export `foldMilestoneBonus` from pulse.ts**

`foldMilestoneBonus` is currently a file-local function. Make it `export function foldMilestoneBonus(...)` in `supabase/functions/_shared/pulse.ts` so the test can import it.

- [ ] **Step 2: Write the failing test file**

Create `supabase/functions/_shared/pulse.test.ts`:

```ts
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { foldMilestoneBonus, type FeedItem } from "./pulse.ts";

function mockItem(over: Partial<FeedItem>): FeedItem {
  return {
    reward_id: "x",
    level: 1,
    category: "photo",
    type: "photo_pack",
    state: "next",
    title: "X",
    description: "",
    tier_required: "free",
    bonus: null,
    preview_image_url: null,
    ...over,
  };
}

Deno.test("foldMilestoneBonus: lone non-milestone item passes through unchanged", () => {
  const items = [mockItem({
    reward_id: "pack_night",
    level: 5,
    type: "photo_pack",
    title: "Night Pack",
    preview_image_url: "https://cdn/x/pack_night.webp",
  })];
  const out = foldMilestoneBonus(items);
  assertEquals(out.length, 1);
  assertEquals(out[0].title, "Night Pack");
  assertEquals(out[0].bonus, null);
  assertEquals(out[0].preview_image_url, "https://cdn/x/pack_night.webp");
});

Deno.test("foldMilestoneBonus: lone milestone item passes through; bonus stays null", () => {
  const items = [mockItem({
    reward_id: "milestone_lv50",
    level: 50,
    type: "milestone_credits",
    title: "+30 photo credits",
    preview_image_url: null,
  })];
  const out = foldMilestoneBonus(items);
  assertEquals(out.length, 1);
  assertEquals(out[0].title, "+30 photo credits");
  assertEquals(out[0].bonus, null);
  assertEquals(out[0].preview_image_url, null);
});

Deno.test("foldMilestoneBonus: pack + milestone at same level → one item, bonus from milestone, preview from pack", () => {
  const items = [
    mockItem({
      reward_id: "pack_real",
      level: 25,
      type: "photo_pack",
      title: "Real Pack",
      preview_image_url: "https://cdn/x/pack_real.webp",
    }),
    mockItem({
      reward_id: "milestone_lv25",
      level: 25,
      type: "milestone_credits",
      title: "+15 photo credits",
      preview_image_url: null,
    }),
  ];
  const out = foldMilestoneBonus(items);
  assertEquals(out.length, 1);
  assertEquals(out[0].reward_id, "pack_real");
  assertEquals(out[0].title, "Real Pack");
  assertEquals(out[0].bonus, "+15 photo credits");
  assertEquals(out[0].preview_image_url, "https://cdn/x/pack_real.webp");
});

Deno.test("foldMilestoneBonus: two non-milestones at same level emit separately (catalog drift)", () => {
  const items = [
    mockItem({ reward_id: "mode_noir",   level: 28, type: "mode_unlock" }),
    mockItem({ reward_id: "pack_active", level: 28, type: "photo_pack" }),
  ];
  const out = foldMilestoneBonus(items);
  assertEquals(out.length, 2);
  assertEquals(
    out.map((i) => i.reward_id).sort(),
    ["mode_noir", "pack_active"],
  );
});
```

- [ ] **Step 3: Run tests to verify they fail BEFORE the export change is applied**

If you wrote this test before Step 1 of this task, the test fails on import (`foldMilestoneBonus` not exported). Confirm:

```bash
deno test supabase/functions/_shared/pulse.test.ts
```

Expected: import error, "foldMilestoneBonus is not exported by pulse.ts".

If you applied Step 1 first, the test runs and (with Task 2's spread-preserves-preview behaviour) should already pass — note that as the verification.

- [ ] **Step 4: Apply Step 1 and re-run**

Make sure `foldMilestoneBonus` is exported. Re-run:

```bash
deno test supabase/functions/_shared/pulse.test.ts
```

Expected: all 4 tests pass.

- [ ] **Step 5: Commit**

```bash
git add supabase/functions/_shared/pulse.ts supabase/functions/_shared/pulse.test.ts
git commit -m "pulse: tests for foldMilestoneBonus preview/bonus plumbing"
```

---

## Task 4: Extend `style_directive.json` with a scene-only style + author short scene phrases

**Files:**
- Modify: `characters/_shared/style_directive.json`
- Create: `characters/_shared/reward_preview_prompts.json`

The existing `style_directive.json` has `base_style` + `style_short` — both written for **character portraits** ("smooth stylized skin", "expressive cartoon eyes"). Reward previews are character-free scenes, so we add **one** new sibling key — `style_short_scene` — that keeps the same Pixar-style baseline while explicitly excluding faces. Per-key prompt JSON stays SHORT and descriptive; the script composes `{scene_phrase}. {style_short_scene}.` at generation time, so visual consistency comes from the shared style file rather than 24 hand-rolled long prompts.

- [ ] **Step 1: Add `style_short_scene` to `style_directive.json`**

Read the current file:
```bash
cat characters/_shared/style_directive.json
```

Add a new key (do not touch `base_style`, `style_short`, or `seed_phrases`):

```json
{
  "base_style": "...existing value...",
  "style_short": "...existing value...",
  "style_short_scene": "Disney Pixar-style 3D rendered environment, polished animated film quality like a Disney movie scene still, smooth stylized surfaces, dramatic cinematic lighting, warm tones, rich atmospheric environment, NOT photorealistic, NO people, NO characters, NO faces, NO bodies, NO hands, NO text, NO captions, NO logos, single composed scene, 16:9 widescreen composition",
  "seed_phrases": [...existing array...]
}
```

The duplicated "NO people / NO characters / NO faces / NO bodies / NO hands" is intentional — Gemini's image model needs the constraint repeated to actually honour it across diverse scene prompts (tested empirically when extending similar prompts in `generate_special_images.py`).

- [ ] **Step 2: Verify the JSON parses + the new key is present**

```bash
python -c "
import json, pathlib
d = json.loads(pathlib.Path('characters/_shared/style_directive.json').read_text())
assert 'style_short_scene' in d, 'style_short_scene missing'
assert 'NO people' in d['style_short_scene'], 'character-exclusion missing'
print('ok')
"
```

Expected: `ok`.

- [ ] **Step 3: Create the per-key scene phrases file**

`reward_preview_prompts.json` holds **only the scene-specific phrase** — short, just enough to direct what's in the frame. The visual style suffix is appended by the script at generation time using `style_short_scene` from Step 1, so this file stays terse and easy to tune:

```json
{
  "pack_base":       "minimalist personal corner with wool throw, open book, warm lamp on wooden side table, golden hour",
  "pack_night":      "quiet neon-lit city street at night, reflective wet pavement, soft bokeh signage, warm cool contrast",
  "pack_weather":    "rain-streaked window with city lights bokeh beyond, condensation detail, moody overcast palette",
  "pack_style":      "curated outfit flat-lay on warm marble — leather jacket, vintage watch, sunglasses, perfume bottle, soft daylight",
  "pack_cozy":       "soft morning kitchen with a latte, knitted throw, open book on wooden table, golden window light",
  "pack_date":       "candlelit restaurant table for two — wine glass, plated dish, soft bokeh of room beyond, warm tone",
  "pack_vibe":       "sunset rooftop with string lights, wine glasses on a low table, distant city skyline, magic hour palette",
  "pack_real":       "candid everyday corner — coffee mug on a desk by a window, journal open, plant in soft daylight",
  "pack_active":     "sunrise running trail in the woods, warm low sun through pines, breath on cold air mood",
  "pack_daily_life": "sunny corner cafe with espresso cup, croissant, folded newspaper on marble table",
  "pack_party":      "colourful nightlife scene — disco ball reflections, soft motion blur on string lights, deep saturated palette",
  "pack_cinematic":  "wide cinematic frame — dramatic sky over an open coastal road at twilight, anamorphic flare",

  "mode_poetic":     "open notebook and fountain pen on a windowsill at golden hour, single rose, soft palette",
  "mode_nerd":       "dim study desk lit by a single warm lamp, stacked books, vintage analogue gauges",
  "mode_vampire":    "crimson moonlight over gothic architecture, low-key lighting, deep crimson and indigo palette",
  "mode_noir":       "venetian blind shadows on a brick wall, single hanging bulb, monochrome mysterious mood",
  "mode_samurai":    "katana resting on a stone garden by a still water pond, single drifting cherry blossom petal, restrained palette",
  "mode_rockstar":   "stage in low-key purple and gold light, microphone on a stand, faint smoke",
  "mode_royalty":    "velvet-draped ornate room with gilded mirror and a single tall candle, deep wine and gold palette",
  "mode_astrology":  "deep starry sky over silhouetted mountains, faint nebula, mystical palette",

  "ritual_daily_look":       "single polaroid camera with one freshly-printed photo emerging on a neutral cream surface, soft pastel palette, isolated composition",
  "ritual_weekly_playlist":  "vinyl record on a turntable with a few tape cassettes scattered, warm earth-tone palette, isolated composition",
  "ritual_friday_watchlist": "vintage CRT television showing an abstract grid of show tiles, popcorn bowl beside it, dusk-blue palette, isolated composition",
  "ritual_city_radar":       "folded city map with a concert ticket and a small pin marker on top, warm neutral palette, isolated composition"
}
```

The composed prompt at gen time becomes (example for `pack_night`):

```
quiet neon-lit city street at night, reflective wet pavement, soft bokeh signage, warm cool contrast. Disney Pixar-style 3D rendered environment, polished animated film quality like a Disney movie scene still, smooth stylized surfaces, dramatic cinematic lighting, warm tones, rich atmospheric environment, NOT photorealistic, NO people, NO characters, NO faces, NO bodies, NO hands, NO text, NO captions, NO logos, single composed scene, 16:9 widescreen composition.
```

This puts every reward image in the same Pixar-style universe as the character portraits — they belong to the same product.

- [ ] **Step 4: Verify JSON parses + 24 entries**

```bash
python -c "import json; print(len(json.load(open('characters/_shared/reward_preview_prompts.json'))))"
```

Expected: `24`.

- [ ] **Step 5: Commit**

```bash
git add characters/_shared/style_directive.json characters/_shared/reward_preview_prompts.json
git commit -m "rewards: extend style directive with scene baseline + per-key phrases"
```

---

## Task 5: Build `generate_reward_previews.py` skeleton with `--dry-run`

**Files:**
- Create: `characters/scripts/generate_reward_previews.py`

We build the script in three commits — first the skeleton (loads catalog + prompts, validates pairing, supports `--dry-run`), then Gemini generation, then upload + DB UPDATE. This keeps each commit reviewable.

- [ ] **Step 1: Write the skeleton**

Create `characters/scripts/generate_reward_previews.py`:

```python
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
import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CATALOG_PATH = ROOT / "characters" / "_shared" / "rewards_catalog.json"
PROMPTS_PATH = ROOT / "characters" / "_shared" / "reward_preview_prompts.json"
STYLE_PATH   = ROOT / "characters" / "_shared" / "style_directive.json"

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

    # Generation, upload, and DB UPDATE land in Tasks 6 and 7. The skeleton
    # exits here so this commit is bisectable.
    sys.stderr.write(
        "Generation not implemented in this commit — pass --dry-run to preview.\n"
    )
    return 1


if __name__ == "__main__":
    sys.exit(main())
```

- [ ] **Step 2: Make executable + test dry-run**

```bash
chmod +x characters/scripts/generate_reward_previews.py
python characters/scripts/generate_reward_previews.py --all --dry-run | head -30
```

Expected: prints 24 targets (one per flavor_key in PREVIEW_TYPES), each with its prompt; ends with "Dry run — no Gemini calls, no uploads, no DB updates."

- [ ] **Step 3: Sanity-check the filter modes**

```bash
python characters/scripts/generate_reward_previews.py --types ritual --dry-run | head
```

Expected: prints 4 ritual_* targets only.

```bash
python characters/scripts/generate_reward_previews.py --keys pack_night,mode_vampire --dry-run | head
```

Expected: prints exactly 2 targets — pack_night and mode_vampire.

- [ ] **Step 4: Commit**

```bash
git add characters/scripts/generate_reward_previews.py
git commit -m "rewards: preview generator skeleton (--dry-run only)"
```

---

## Task 6: Add Gemini generation + local JPEG write to the script

**Files:**
- Modify: `characters/scripts/generate_reward_previews.py`

This step generates images locally to a cache directory but does NOT upload yet — that lands in Task 7. We can spot-check the JPEGs visually before involving Storage. Format and key-rotation pattern match every other generator in `characters/scripts/` (e.g. `gallery_manager.py:_generate_concept_portrait`, `generate_avatars.py`, `generate_special_images.py`): JPEG quality 92, Gemini `gemini-3-pro-image-preview` model, fall through 3 keys on 429.

- [ ] **Step 1: Add the Gemini generation function**

In `characters/scripts/generate_reward_previews.py`:

1. Add `import io` and `import time` to the existing imports block at the top of the file (after `import sys`).
2. Add the `LOCAL_CACHE` constant right after the existing `STYLE_PATH` line:

```python
# Local cache directory for generated JPEGs. The upload step in Task 7
# reads from here. Listed in .gitignore.
LOCAL_CACHE = ROOT / "characters" / "_shared" / "reward_previews_cache"
```

3. Add the helper function after `compose_prompt`:

```python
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
                    image_config=genai_types.ImageConfig(aspect_ratio="16:9"),
                ),
            )
            for part in resp.candidates[0].content.parts:
                if part.inline_data is None:
                    continue
                img = PILImage.open(io.BytesIO(part.inline_data.data)).convert("RGB")
                # Target ~1280x720 (16:9). Resize down only — never upscale.
                if img.width > 1280:
                    h = round(img.height * (1280 / img.width))
                    img = img.resize((1280, h), PILImage.LANCZOS)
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
```

- [ ] **Step 2: Wire generation into `main`**

Replace the placeholder error-out at the end of `main` with:

```python
    LOCAL_CACHE.mkdir(parents=True, exist_ok=True)
    failures: list[tuple[str, str]] = []
    for t in targets:
        out_path = LOCAL_CACHE / f"{t['flavor_key']}.jpg"
        print(f"  generating {t['flavor_key']} → {out_path}")
        try:
            generate_preview(t["prompt"], out_path)
            size_kb = out_path.stat().st_size // 1024
            print(f"    ok ({size_kb} KB)")
        except Exception as e:  # noqa: BLE001
            print(f"    FAILED: {e}", file=sys.stderr)
            failures.append((t["flavor_key"], str(e)))

    if failures:
        print(f"\n{len(failures)} failures:", file=sys.stderr)
        for k, err in failures:
            print(f"  {k}: {err}", file=sys.stderr)
        return 1
    print(f"\nGenerated {len(targets)} images into {LOCAL_CACHE}")
    return 0
```

- [ ] **Step 3: Smoke-run on a single key**

```bash
python characters/scripts/generate_reward_previews.py --keys ritual_daily_look
```

Expected: prints `generating ritual_daily_look → .../reward_previews_cache/ritual_daily_look.jpg`, then `ok (NNN KB)`. JPEG file lands in `characters/_shared/reward_previews_cache/`.

- [ ] **Step 4: Eyeball the result**

Open `characters/_shared/reward_previews_cache/ritual_daily_look.jpg`. Should look like the composed prompt: a polaroid camera with a printed photo emerging on a neutral background, Pixar-3D-style, no faces, no text, 16:9.

If it looks wrong (faces, text, totally off-theme), tweak the scene phrase in `reward_preview_prompts.json` (or — last resort — the `style_short_scene` in `style_directive.json`) and re-run for that key only.

- [ ] **Step 5: Add cache directory to `.gitignore`**

Append to `.gitignore` (project root):

```
characters/_shared/reward_previews_cache/
```

- [ ] **Step 6: Commit**

```bash
git add characters/scripts/generate_reward_previews.py .gitignore
git commit -m "rewards: Gemini generation + local JPEG write for previews"
```

---

## Task 7: Upload to existing `character-images` bucket + UPDATE catalog

**Files:**
- Modify: `characters/scripts/generate_reward_previews.py`

**No bucket creation step.** The existing public `character-images` bucket already hosts shared assets under `_shared/categories/*.jpg`. Reward previews follow the same convention under `_shared/reward_previews/{flavor_key}.jpg`. Upload pattern mirrors `pipeline.py:_upload_images()` — POST to `/storage/v1/object/{bucket}/{path}` with `Content-Type: image/jpeg` and `x-upsert: true`, no per-request `Cache-Control` (bucket-level rules apply).

- [ ] **Step 1: Add upload + DB UPDATE helpers**

In `characters/scripts/generate_reward_previews.py`:

1. Add `import urllib.parse` and `import requests` to the imports block at the top of the file.
2. Add the bucket constants after `LOCAL_CACHE`:

```python
STORAGE_BUCKET = "character-images"
STORAGE_PREFIX = "_shared/reward_previews"
```

3. Add these two helper functions after `generate_preview`:

```python
def _supabase_env() -> tuple[str, str]:
    """Read SUPABASE_URL + service-role key from env or .env files. Mirrors
    the loader in pipeline.py:_upload_images so we honour the same .env
    discovery convention."""
    url = os.environ.get("SUPABASE_URL", "")
    key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")
    if not url or not key:
        try:
            from dotenv import load_dotenv  # type: ignore[import-not-found]
            for name in (".env", ".env.development", ".env.production"):
                p = ROOT / name
                if p.exists():
                    load_dotenv(p)
                    url = os.environ.get("SUPABASE_URL", url)
                    key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", key)
        except ImportError:
            pass
    if not url or not key:
        sys.stderr.write(
            "Need SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in env or .env.\n"
        )
        sys.exit(2)
    return url.rstrip("/"), key


def upload_preview(local: Path, flavor_key: str) -> str:
    """Upload local JPEG to character-images/_shared/reward_previews/.
    Returns the public URL. Pattern mirrors pipeline.py:_upload_images."""
    base, key = _supabase_env()
    object_path = f"{STORAGE_PREFIX}/{flavor_key}.jpg"
    url = f"{base}/storage/v1/object/{STORAGE_BUCKET}/{urllib.parse.quote(object_path)}"
    headers = {
        "Authorization": f"Bearer {key}",
        "Content-Type": "image/jpeg",
        "x-upsert": "true",
    }
    with local.open("rb") as f:
        resp = requests.post(url, headers=headers, data=f, timeout=30)
    if resp.status_code not in (200, 201):
        raise RuntimeError(
            f"Upload failed for {flavor_key}: {resp.status_code} {resp.text[:200]}"
        )
    return (
        f"{base}/storage/v1/object/public/{STORAGE_BUCKET}/"
        f"{urllib.parse.quote(object_path)}"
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
```

- [ ] **Step 2: Wire upload + DB UPDATE into the per-target loop**

Replace the per-target block in `main` (the one that currently only generates) with:

```python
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
```

- [ ] **Step 3: Smoke-test on one key**

```bash
python characters/scripts/generate_reward_previews.py --keys ritual_daily_look
```

Expected output:
```
  ritual_daily_look: generating ...
    generated (NNN KB)
    uploading ...
    uploaded → https://pgzailvadrtccrtnlspm.supabase.co/storage/v1/object/public/character-images/_shared/reward_previews/ritual_daily_look.jpg
    updating catalog ...
    catalog updated
Processed 1 previews end-to-end.
```

- [ ] **Step 4: Verify the URL serves**

```bash
curl -I "https://pgzailvadrtccrtnlspm.supabase.co/storage/v1/object/public/character-images/_shared/reward_previews/ritual_daily_look.jpg"
```

Expected: `HTTP/2 200`, `content-type: image/jpeg`. (The existing `character-images` bucket already serves with cache headers configured at bucket level.)

- [ ] **Step 5: Verify the catalog row was updated**

Use `mcp__supabase__execute_sql`:

```sql
SELECT id, level, preview_image_url
FROM public.rewards_catalog
WHERE flavor_key = 'ritual_daily_look';
```

Expected: `preview_image_url` is the URL printed in Step 3.

- [ ] **Step 6: Commit**

```bash
git add characters/scripts/generate_reward_previews.py
git commit -m "rewards: upload previews to character-images + UPDATE catalog"
```

---

## Task 8: Run the full pipeline + verify all 24 keys are populated

**Files:** none modified.

- [ ] **Step 1: Generate everything**

```bash
python characters/scripts/generate_reward_previews.py --all
```

Expected: ~80–120s wall time; 24 keys printed each going through generating → uploading → catalog updated. Final line: `Processed 24 previews end-to-end.`

If a single key fails (rate limits, transient API error), re-run with that key:

```bash
python characters/scripts/generate_reward_previews.py --keys <flavor_key>
```

- [ ] **Step 2: Verify all 24 catalog rows are populated**

```sql
SELECT
  type,
  COUNT(*)                                AS total,
  COUNT(preview_image_url)                AS with_url,
  COUNT(*) - COUNT(preview_image_url)     AS without_url
FROM public.rewards_catalog
GROUP BY type
ORDER BY type;
```

Expected:
- `photo_pack`: total=12, with_url=12
- `mode_unlock`: total=8, with_url=8
- `ritual_unlock`: total=4, with_url=4
- `milestone_credits`: total=2, with_url=0 (intentional)

- [ ] **Step 3: Spot-check 3 URLs serve**

```bash
for k in pack_night mode_vampire ritual_city_radar; do
  echo "=== $k ==="
  curl -sI "https://pgzailvadrtccrtnlspm.supabase.co/storage/v1/object/public/character-images/_shared/reward_previews/${k}.jpg" \
    | grep -E '^(HTTP|content-type|cache-control)'
done
```

Expected for each: `HTTP/2 200`, `content-type: image/jpeg`. Cache headers come from the existing `character-images` bucket configuration.

- [ ] **Step 4: Eyeball a sample**

Open 3-4 URLs in a browser. Confirm:
- 16:9 aspect ratio
- No faces, no people, no text overlays
- On-theme (Night Pack = night street; Vampire Voice = crimson/gothic; etc.)

If any image is off-theme, tweak its prompt in `reward_preview_prompts.json` and re-run with `--keys <flavor_key>`. Commit the prompt tweaks.

- [ ] **Step 5: Redeploy `pulse` so the new field flows to clients**

```bash
supabase functions deploy pulse --no-verify-jwt
```

Expected: `Deployed Functions on project pgzailvadrtccrtnlspm: pulse`.

- [ ] **Step 6: Live smoke against pulse**

For a real authenticated user (substitute `$USER_JWT`):

```bash
curl -X POST "https://pgzailvadrtccrtnlspm.supabase.co/functions/v1/pulse" \
  -H "Authorization: Bearer $USER_JWT" \
  -H "Content-Type: application/json" \
  -d '{"character_id":"lena"}' \
  | jq '.feed[] | {level, type, title, preview_image_url, bonus}'
```

Expected: catalog rows (`photo_pack`/`mode_unlock`/`ritual_unlock`) include `preview_image_url` (an https URL); `level_drip` and `milestone_credits` rows (other than folded-bonus rows) carry `preview_image_url: null`. The folded Lv 25 row carries Real Pack's URL with `bonus: "+15 photo credits"`.

If you don't have a USER_JWT handy, defer this smoke to the persona_ai client session.

---

## Task 9: Handoff doc + final commit

**Files:**
- Create: `docs/pulse-reward-preview-handoff.md`

- [ ] **Step 1: Write the handoff doc**

Create `docs/pulse-reward-preview-handoff.md` with the same structure as the existing handoffs in `docs/` (e.g. `chat-theming-v2-server-handoff.md`):

```markdown
# Pulse Reward Preview Imagery — Server Handoff

**Status:** server-side shipped. 24 generic previews live on remote;
`rewards_catalog.preview_image_url` populated; `pulse` function
returns the field on every FeedItem.

**Date:** 2026-05-04
**Spec:** `docs/superpowers/specs/2026-05-04-pulse-reward-preview-imagery-design.md`
**Plan:** `docs/superpowers/plans/2026-05-04-pulse-reward-preview-imagery.md`

## What landed

- Migration 00157 — `rewards_catalog.preview_image_url text NULL`
- Public Storage bucket `rewards-previews/` with one WebP per
  generic flavor_key (24 total: 12 pack_*, 8 mode_*, 4 ritual_*)
- Python pipeline `characters/scripts/generate_reward_previews.py`
  (`--all` / `--keys` / `--types` / `--dry-run`)
- `_shared/pulse.ts`: `FeedItem.preview_image_url`; threaded through
  catalog mapping, drip synthesis (null), and foldMilestoneBonus
  (carries main item's preview)

## Flutter work (persona_ai repo, separate session)

- Add `preview_image_url: String?` to PulseFeedItem model
- When non-null, render as full-bleed top hero on the card (16:9);
  title/level overlay below or beside
- When null (drip + milestone rows), fall back to the existing
  gradient placeholder — that's the design intent for those
- Cache: standard cached_network_image; immutable URLs allow
  aggressive caching
- No Pulse client work breaks if the field is missing — pure-additive

## Operations runbook

Re-run pipeline after a prompt tweak:
\`\`\`bash
python characters/scripts/generate_reward_previews.py --keys pack_night
\`\`\`

Add a new pack/voice/ritual:
1. Add catalog row to characters/_shared/rewards_catalog.json
2. Add prompt to characters/_shared/reward_preview_prompts.json
3. Run --keys <new_key>

Cost: ~$0.02 per regenerated image (Gemini Image).

## What's intentionally null

- milestone_lv25, milestone_lv50 — render text-with-icon
- All synthesised level_drip items — no preview, big "+N photo credits" typography
- The pre-existing 5 mode_anime / mode_gen_z forward-looking
  DEFAULT_TITLES entries don't have catalog rows yet, so no
  preview either; harmless

## Future per-character override (out of V1 scope)

When product calls for premium per-(built-in char, flavor_key)
hero imagery, the contract is: read
character_rewards_flavor.flavor.preview_image_url first, fall back
to rewards_catalog.preview_image_url. UGC characters always get
generic. Adds ~10 lines of fetchFeed code; no schema change.

## Reference paths

| Concept | File |
|---|---|
| Spec | docs/superpowers/specs/2026-05-04-pulse-reward-preview-imagery-design.md |
| Plan | docs/superpowers/plans/2026-05-04-pulse-reward-preview-imagery.md |
| Migration | supabase/migrations/00157_rewards_catalog_preview_image_url.sql |
| Catalog source | characters/_shared/rewards_catalog.json |
| Prompts | characters/_shared/reward_preview_prompts.json |
| Pipeline | characters/scripts/generate_reward_previews.py |
| Pulse code | supabase/functions/_shared/pulse.ts |
| Pulse tests | supabase/functions/_shared/pulse.test.ts |
| Project deploy runbook | HOW_TO_UPDATE_SUPABASE_DB_FOR_CLAUDE.md |
```

- [ ] **Step 2: Commit**

```bash
git add docs/pulse-reward-preview-handoff.md
git commit -m "docs: pulse reward preview imagery server handoff"
```

---

## Acceptance gate

After Task 8, all of these must be true:

- [ ] `rewards_catalog.preview_image_url` exists, nullable text
- [ ] 24 catalog rows have populated `preview_image_url` (12 pack_*, 8 mode_*, 4 ritual_*)
- [ ] 2 milestone_* rows have `preview_image_url = NULL` (intentional)
- [ ] 24 JPEGs in `character-images/_shared/reward_previews/`, each ≤300 KB target, 16:9, JPEG quality 92
- [ ] Public URLs return HTTP 200 with `content-type: image/jpeg`
- [ ] Each preview is in the project's Pixar-style universe (composed via `style_short_scene`), no people/faces/text
- [ ] `pulse` function returns `preview_image_url` populated on catalog items, null on drip/milestone (other than folded-bonus rows)
- [ ] Folded Lv 25 row has `preview_image_url` (Real Pack's) + `bonus: "+15 photo credits"`
- [ ] All Deno tests pass; `pulse.test.ts` adds 4 new ones
- [ ] Handoff doc committed in `docs/`

---

## Notes for the engineer

- **Slot drift on migrations:** if migrations >00156 land on `main` between the time this plan was written and the time you execute Task 1, bump the slot number in the filename and SQL.
- **Gemini key rotation:** the script uses `GEMINI_API_KEY[/_2/_3]` from env, falls through to the next key on 429. Keep all three loaded if you're regenerating the full set in one shot.
- **Don't burn credits:** if a prompt produces a bad image, fix the prompt FIRST, then regenerate just that key. The full set is ~$0.50, but iterating "bad image → tweak → full regen → still bad" wastes more.
- **Storage CDN caching:** the `character-images` bucket has its own bucket-level cache config; we don't override it per-upload. If a future prompt change needs to bust the cache, append `?v=2` (or higher) to the URL stored in the catalog row and update `update_catalog_url` to write that suffix. V1 doesn't need this; add it the first time we actually update a prompt post-launch.
- **Don't redeploy `chat-stream`:** `chat-stream` doesn't bundle pulse.ts. Only the `pulse` function needs a redeploy after Task 2 + Task 8.
- **Don't invent prompt structure:** the visual baseline lives in `style_directive.json:style_short_scene`. Per-key entries in `reward_preview_prompts.json` are SHORT scene phrases — the script composes them with the style suffix at gen time. If quality drifts, edit `style_short_scene` once and re-run; do not duplicate style language into every prompt entry.
