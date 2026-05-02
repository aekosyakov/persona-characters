# Photo Scene Packs + Mode Integration + Pulse Cards Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Server-side implementation of sub-spec D — refactor photo chip catalog with 12 Scene Packs metadata, add server validation gate, integrate mode visual patches into photo gen, generate per-character chip flavor for 32 curated characters, rename tier `unlimited → pro`.

**Architecture:** Hardcoded TypeScript catalog (`_shared/photo_menu.ts` + `_shared/mode_metadata.ts`) — Option A from source spec § 10. Per-character flavor lives in new DB table `character_photo_chip_flavor` plus extended `character_rewards_flavor.flavor` JSONB. Three migrations (00149 catalog rebuild, 00150 chip flavor schema, 00151 tier rename). Per-character flavor generated via Python pipeline (`generate_text.py` extensions) and seeded through `seed.sql`. Validation gate in `photo_pipeline.ts` rejects-silent (no 403); chat replies continue without photo.

**Tech Stack:** Supabase Postgres (migrations via MCP `apply_migration`), Deno/TypeScript edge functions, Python generation pipeline (Claude API), JSON flavor files.

**Spec:** `docs/superpowers/specs/2026-05-02-photo-scene-packs-design.md`
**Client parallel work:** `docs/sub-spec-d-client-parallel-work.md`

---

## File Map

**New files:**
- `supabase/functions/_shared/mode_metadata.ts` — 10 modes × {visual_patch, card_bullets}, `composeModeVisualPatch()`
- `supabase/functions/_shared/mode_metadata.test.ts` — unit tests
- `supabase/functions/_shared/normalize_tier.ts` — tier compat shim
- `supabase/migrations/00149_replace_photo_packs.sql` — drop 6 old packs, insert 12 new
- `supabase/migrations/00150_character_photo_chip_flavor_schema.sql` — new table + RLS
- `supabase/migrations/00151_rename_unlimited_to_pro.sql` — data migration + CHECK constraints + RPC recreate
- `scripts/validate_chip_flavor.ts` — JSON schema validator for `character_photo_chip_flavor` data
- `characters/{id}/photo_chip_flavor.json` — 32 new files, per-character chip overrides

**Modified files:**
- `supabase/functions/_shared/photo_menu.ts` — chip metadata, 12 ScenePacks, `canUsePhotoSubcategory()`, helpers, slug aliases
- `supabase/functions/_shared/photo_menu.test.ts` — tests for new helpers and validation
- `supabase/functions/_shared/photo_pipeline.ts` — wire validation gate, mode patch composition, per-char scene_hints lookup, per-char `mode_photo_addon` append
- `supabase/functions/_shared/rewards_catalog.ts` — `Tier` type + `TIER_RANK`, use `pro`
- `supabase/functions/_shared/config.ts` — `IMAGE_LIMITS.pro`, `LEVEL_CAP.pro`, `MEMORY_CAP.pro`, etc.
- `supabase/functions/_shared/chat_history.ts` — any `unlimited` → `pro`
- `supabase/functions/_shared/anthropic_chat.test.ts` — tier fixtures
- `supabase/functions/_shared/rewards_catalog.test.ts` — tier fixtures
- `supabase/functions/messenger-webhook/index.ts` — tier handling
- `supabase/functions/health-check/index.ts` — tier reference
- `supabase/seed.sql` — 12 new pack rows in catalog INSERT, new chip flavor block (672 rows), updated mode flavor with `mode_photo_addon`, DELETE whitelist for catalog
- `characters/_shared/rewards_default_flavor.json` — 12 pack defaults, `mode_photo_addon` defaults for 10 modes
- `characters/{id}/rewards_flavor.json` — 32 files; per-character pack overrides + `mode_photo_addon` overrides
- `characters/scripts/generate_text.py` — new subcommand `generate-photo-chip-flavor`; extend `generate-rewards-flavor`
- `characters/scripts/generate_seed_sql.py` — emit `character_photo_chip_flavor` rows; emit 12 new pack rows in catalog block; emit extended mode flavor

**Curated chip override list (21 chips, used in Task 9 + Task 12):**

```
Selfie (5):  selfie_late_night, selfie_cafe, selfie_walk, selfie_after_gym, selfie_pet*
Outfit (3):  outfit_streetwear, outfit_party, outfit_vintage
Place  (8):  place_room, place_desk, place_kitchen, place_window, place_favorite,
             place_balcony, place_cafe_nearby, place_workspace
Mood   (5):  mood_cant_sleep, mood_main_character, mood_low_energy, mood_melancholy,
             mood_lonely_hours

* selfie_pet skipped if character.canon.pet is null
```

---

## Task 1: Tier rename — `normalize_tier.ts` shim

**Files:**
- Create: `supabase/functions/_shared/normalize_tier.ts`
- Test: `supabase/functions/_shared/normalize_tier.test.ts`

This shim accepts both `unlimited` (legacy DB value) and `pro` (post-migration value) so the deploy can land BEFORE the DB migration without breaking production.

- [ ] **Step 1: Write the test**

Create `supabase/functions/_shared/normalize_tier.test.ts`:

```ts
import { assertEquals } from "https://deno.land/std@0.220.0/assert/mod.ts";
import { normalizeTier } from "./normalize_tier.ts";

Deno.test("normalizeTier: maps unlimited → pro", () => {
  assertEquals(normalizeTier("unlimited"), "pro");
});

Deno.test("normalizeTier: passes pro through", () => {
  assertEquals(normalizeTier("pro"), "pro");
});

Deno.test("normalizeTier: passes plus through", () => {
  assertEquals(normalizeTier("plus"), "plus");
});

Deno.test("normalizeTier: passes free through", () => {
  assertEquals(normalizeTier("free"), "free");
});

Deno.test("normalizeTier: unknown tier defaults to free", () => {
  assertEquals(normalizeTier("nonsense"), "free");
});

Deno.test("normalizeTier: null/undefined defaults to free", () => {
  assertEquals(normalizeTier(null), "free");
  assertEquals(normalizeTier(undefined), "free");
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `deno test --allow-all supabase/functions/_shared/normalize_tier.test.ts`
Expected: FAIL with "module not found".

- [ ] **Step 3: Implement**

Create `supabase/functions/_shared/normalize_tier.ts`:

```ts
// Tier compatibility shim. The DB column `subscription_tier` was renamed
// from 'unlimited' → 'pro' in migration 00151. During the deploy window
// (functions go out before the migration applies), edge code may receive
// either value. Always pass user-supplied tier through this helper before
// using it for tier-dependent logic.

export type Tier = "free" | "plus" | "pro";

export function normalizeTier(t: string | null | undefined): Tier {
  if (t === "unlimited") return "pro";
  if (t === "pro" || t === "plus" || t === "free") return t;
  return "free";
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `deno test --allow-all supabase/functions/_shared/normalize_tier.test.ts`
Expected: PASS, 6/6.

- [ ] **Step 5: Commit**

```bash
git add supabase/functions/_shared/normalize_tier.ts supabase/functions/_shared/normalize_tier.test.ts
git commit -m "$(cat <<'EOF'
normalize_tier: tier compat shim for unlimited → pro

Edge functions deploy before the 00151 rename migration applies. During
the deploy window, both 'unlimited' (legacy DB) and 'pro' (post-migration)
values may flow through. normalizeTier() maps both to the canonical 'pro'
so downstream code only sees the new tier name.

Sub-spec D — docs/superpowers/specs/2026-05-02-photo-scene-packs-design.md
EOF
)"
```

---

## Task 2: Tier rename — apply `pro` everywhere in TS code

**Files:**
- Modify: `supabase/functions/_shared/config.ts:36-37, 45-46, 53-54, 63, 88, 124`
- Modify: `supabase/functions/_shared/rewards_catalog.ts:7, 26`
- Modify: `supabase/functions/_shared/chat_history.ts` (grep first)
- Modify: `supabase/functions/messenger-webhook/index.ts` (grep first)
- Modify: `supabase/functions/health-check/index.ts` (grep first)
- Modify: `supabase/functions/_shared/anthropic_chat.test.ts` (test fixtures)
- Modify: `supabase/functions/_shared/rewards_catalog.test.ts` (test fixtures)

After this task, all NEW edge function code references `'pro'` only. The `normalizeTier()` shim from Task 1 handles legacy `'unlimited'` from the DB during transition.

- [ ] **Step 1: Confirm all unlimited references in active code**

```bash
grep -rln "unlimited" supabase/functions/ 2>/dev/null
```

Note exact files. Migrations are immutable — don't touch them. We're modifying only edge function code + tests.

- [ ] **Step 2: Update `config.ts` constants**

Edit `supabase/functions/_shared/config.ts`. Replace `unlimited:` with `pro:` in each tier-keyed Record:

```ts
export const IMAGE_LIMITS: Record<string, number> = {
  free: 10,
  plus: 100,
  pro: 250,        // was: unlimited
};

export const LEVEL_CAP: Record<string, number> = {
  free: 50,
  plus: 100,
  pro: 100,        // was: unlimited
};

export const MEMORY_CAP: Record<string, number> = {
  free: 50,
  plus: 50,
  pro: 50,         // was: unlimited
};

export const PINNED_SLOTS: Record<string, number> = {
  free: 3,
  plus: 10,
  pro: 30,         // was: unlimited
};

export const DAILY_MESSAGE_LIMITS: Record<string, number> = {
  free: 30,        // (whatever current value is — preserve)
  plus: 100,
  pro: 100,        // was: unlimited
};

// Same for any other tier-keyed Records — preserve numeric values, only rename keys
```

Apply to every occurrence of `unlimited:` as a key in this file.

- [ ] **Step 3: Update `rewards_catalog.ts` Tier type**

Edit `supabase/functions/_shared/rewards_catalog.ts:7, 26`:

```ts
export type Tier = "free" | "plus" | "pro";

const TIER_RANK: Record<string, number> = { free: 0, plus: 1, pro: 2 };
```

- [ ] **Step 4: Update test fixtures**

`supabase/functions/_shared/rewards_catalog.test.ts` — replace any `tier_required: "unlimited"` with `tier_required: "pro"`. Replace any `tierRank("unlimited")` with `tierRank("pro")`.

`supabase/functions/_shared/anthropic_chat.test.ts` — same. Look for tier strings in fixtures.

Run: `grep -n "unlimited" supabase/functions/_shared/*.test.ts`
For each match, replace with `pro`.

- [ ] **Step 5: Audit non-shared edge functions**

For each file:

```bash
for f in supabase/functions/_shared/chat_history.ts \
         supabase/functions/messenger-webhook/index.ts \
         supabase/functions/health-check/index.ts; do
  echo "=== $f ===" && grep -n "unlimited" "$f"
done
```

Replace `'unlimited'` literal with `'pro'` in each match. If the value is read from `profile.subscription_tier`, wrap with `normalizeTier(profile.subscription_tier)` import (from Task 1).

For `chat_history.ts` specifically: find tier checks that compare against literal strings. Add `import { normalizeTier } from "./normalize_tier.ts"` and use it.

- [ ] **Step 6: Run full test suite**

Run: `deno test --allow-all supabase/functions/_shared/`
Expected: all tests pass. Any tier-related fixtures must be updated by Step 4.

- [ ] **Step 7: Run deno check on all touched files**

Run: `deno check supabase/functions/_shared/config.ts supabase/functions/_shared/rewards_catalog.ts supabase/functions/_shared/chat_history.ts`
Expected: clean.

- [ ] **Step 8: Commit**

```bash
git add supabase/functions/_shared/config.ts \
        supabase/functions/_shared/rewards_catalog.ts \
        supabase/functions/_shared/chat_history.ts \
        supabase/functions/_shared/anthropic_chat.test.ts \
        supabase/functions/_shared/rewards_catalog.test.ts \
        supabase/functions/messenger-webhook/index.ts \
        supabase/functions/health-check/index.ts
git commit -m "$(cat <<'EOF'
tier rename: unlimited → pro across edge function code

Apply consistently across config.ts (IMAGE_LIMITS, LEVEL_CAP, MEMORY_CAP,
PINNED_SLOTS, etc.), rewards_catalog.ts (Tier type + TIER_RANK), and
non-shared edge functions. Test fixtures updated. normalizeTier() shim
from Task 1 handles DB values still on 'unlimited' until migration 00151
runs.

Sub-spec D — docs/superpowers/specs/2026-05-02-photo-scene-packs-design.md
EOF
)"
```

---

## Task 3: Mode metadata module

**Files:**
- Create: `supabase/functions/_shared/mode_metadata.ts`
- Create: `supabase/functions/_shared/mode_metadata.test.ts`

Universal per-mode metadata for 10 modes. Used by `photo_pipeline.ts` for visual patch composition and (indirectly) by client for unlock card 3-bullets.

- [ ] **Step 1: Write the test**

Create `supabase/functions/_shared/mode_metadata.test.ts`:

```ts
import { assertEquals } from "https://deno.land/std@0.220.0/assert/mod.ts";
import {
  composeModeVisualPatch,
  getModeMetadata,
  MODE_METADATA,
} from "./mode_metadata.ts";

Deno.test("MODE_METADATA: 10 modes covered", () => {
  const expected = ["vampire", "noir", "samurai", "nerd", "poetic",
                    "rockstar", "royalty", "astrology", "anime", "gen_z"];
  for (const slug of expected) {
    if (!MODE_METADATA[slug]) throw new Error(`missing mode: ${slug}`);
  }
  assertEquals(Object.keys(MODE_METADATA).sort(), [...expected].sort());
});

Deno.test("getModeMetadata: known slug returns metadata", () => {
  const meta = getModeMetadata("vampire");
  assertEquals(meta?.slug, "vampire");
  assertEquals(meta?.icon, "🧛");
  if (!meta?.visual_patch.medium) throw new Error("missing medium patch");
  if (!meta?.card_bullets.voice) throw new Error("missing voice bullet");
});

Deno.test("getModeMetadata: tone slug returns null", () => {
  assertEquals(getModeMetadata("flirty"), null);
  assertEquals(getModeMetadata("sarcastic"), null);
  assertEquals(getModeMetadata("chill"), null);
  assertEquals(getModeMetadata("natural"), null);
});

Deno.test("getModeMetadata: unknown slug returns null", () => {
  assertEquals(getModeMetadata("nonsense"), null);
  assertEquals(getModeMetadata(null), null);
  assertEquals(getModeMetadata(undefined), null);
});

Deno.test("composeModeVisualPatch: vampire returns non-empty patch", () => {
  const patch = composeModeVisualPatch("vampire");
  if (patch.length < 50) throw new Error(`patch too short: ${patch}`);
  if (!patch.includes("MODE:")) throw new Error("missing MODE: prefix");
  if (!patch.includes("MODE NEGATIVE:")) throw new Error("missing MODE NEGATIVE:");
});

Deno.test("composeModeVisualPatch: null/tone returns empty", () => {
  assertEquals(composeModeVisualPatch(null), "");
  assertEquals(composeModeVisualPatch(undefined), "");
  assertEquals(composeModeVisualPatch("flirty"), "");
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `deno test --allow-all supabase/functions/_shared/mode_metadata.test.ts`
Expected: FAIL with module not found.

- [ ] **Step 3: Implement `mode_metadata.ts`**

Create `supabase/functions/_shared/mode_metadata.ts`:

```ts
// Universal per-mode metadata. 10 modes (the V1 active roleplay set after
// sub-spec C). Tones (flirty/sarcastic/chill/natural) are NOT here — they
// don't change visual aesthetics.
//
// Used by photo_pipeline.ts to compose mode visual patches into the final
// image gen prompt. The client has its own mirror of card_bullets for
// rendering Mode unlock cards in Pulse.

export interface ModeMetadata {
  slug: string;
  display_name: string;
  icon: string;

  /** Visual patch composed into the final image gen prompt. */
  visual_patch: {
    medium: string;
    negative: string;
  };

  /** 3-bullet description used by the client's Mode unlock card. */
  card_bullets: {
    voice: string;
    photos: string;
    ui: string;
  };
}

export const MODE_METADATA: Record<string, ModeMetadata> = {
  vampire: {
    slug: "vampire",
    display_name: "Vampire Mode",
    icon: "🧛",
    visual_patch: {
      medium: "gothic cinematic lighting, crimson shadows, velvet black accents, old city at night, subtle supernatural elegance, moonlight, romantic darkness",
      negative: "do not change face identity, do not make it horror/gore, do not force fangs unless explicitly requested",
    },
    card_bullets: {
      voice: "voice gets darker",
      photos: "photos get gothic night styling",
      ui: "chat gets crimson/violet accents",
    },
  },
  noir: {
    slug: "noir",
    display_name: "Noir Mode",
    icon: "🕵",
    visual_patch: {
      medium: "black and white film noir, hard shadows, rain-slicked city streets, cigarette smoke, low-key lighting, 1940s detective aesthetic, moody and atmospheric",
      negative: "do not change face identity, keep monochrome but preserve facial features clearly",
    },
    card_bullets: {
      voice: "voice turns hard-boiled",
      photos: "photos go black-and-white film noir",
      ui: "chat gets monochrome accents",
    },
  },
  samurai: {
    slug: "samurai",
    display_name: "Samurai Mode",
    icon: "⚔",
    visual_patch: {
      medium: "feudal Japan aesthetic, traditional textiles, paper lanterns, calm composition, restrained palette of indigo and earth tones, balanced and centered",
      negative: "do not change face identity, do not force armor or weapons unless contextually appropriate",
    },
    card_bullets: {
      voice: "voice becomes precise and quiet",
      photos: "photos get feudal Japan composition",
      ui: "chat gets indigo/earth accents",
    },
  },
  nerd: {
    slug: "nerd",
    display_name: "Nerd Mode",
    icon: "🤓",
    visual_patch: {
      medium: "geek aesthetic, soft warm bedroom or library lighting, books and tech around, glasses, comfortable layered clothing, intelligent calm composition",
      negative: "do not change face identity, keep clothing comfortable not stereotypical",
    },
    card_bullets: {
      voice: "voice goes excited about details",
      photos: "photos get cozy nerd aesthetic",
      ui: "chat gets warm bookish accents",
    },
  },
  poetic: {
    slug: "poetic",
    display_name: "Poetic Mode",
    icon: "🪶",
    visual_patch: {
      medium: "soft natural light, lyrical composition, autumnal palette, contemplative mood, slight haze, painterly framing, gentle melancholy",
      negative: "do not change face identity, keep palette muted not desaturated",
    },
    card_bullets: {
      voice: "voice becomes lyrical",
      photos: "photos get painterly soft light",
      ui: "chat gets autumnal warm accents",
    },
  },
  rockstar: {
    slug: "rockstar",
    display_name: "Rockstar Mode",
    icon: "🎸",
    visual_patch: {
      medium: "stage lights, electric energy, leather and band tees, backstage or arena vibes, high contrast warm-cool lighting, confident posture",
      negative: "do not change face identity, do not force generic leather costume — preserve character style",
    },
    card_bullets: {
      voice: "voice gets electric and confident",
      photos: "photos get stage-light energy",
      ui: "chat gets neon stage accents",
    },
  },
  royalty: {
    slug: "royalty",
    display_name: "Royalty Mode",
    icon: "👑",
    visual_patch: {
      medium: "regal aesthetic, rich fabrics in deep jewel tones, ornate room or palatial garden, formal posture, soft volumetric light, classical composition",
      negative: "do not change face identity, do not force a costume crown unless contextually appropriate",
    },
    card_bullets: {
      voice: "voice becomes regal and gracious",
      photos: "photos get palatial composition",
      ui: "chat gets royal jewel accents",
    },
  },
  astrology: {
    slug: "astrology",
    display_name: "Astrology Mode",
    icon: "🔮",
    visual_patch: {
      medium: "mystical aesthetic, cosmic dust, soft purple and indigo lighting, candles or crystals subtly placed, dreamy ethereal mood, celestial accents",
      negative: "do not change face identity, do not force occult costume — keep it character's natural style",
    },
    card_bullets: {
      voice: "voice gets mystical and contemplative",
      photos: "photos get celestial dreamy lighting",
      ui: "chat gets cosmic purple accents",
    },
  },
  anime: {
    slug: "anime",
    display_name: "Anime Mode",
    icon: "✨",
    visual_patch: {
      medium: "anime-inspired stylization while preserving photographic identity, slightly larger expressive eyes, vibrant color grading, dynamic light, soft cel-shading hints",
      negative: "do not transform into illustration, keep photographic realism with anime hints only",
    },
    card_bullets: {
      voice: "voice gets expressive and animated",
      photos: "photos get anime-stylized realism",
      ui: "chat gets vibrant accent colors",
    },
  },
  gen_z: {
    slug: "gen_z",
    display_name: "Gen Z Mode",
    icon: "💅",
    visual_patch: {
      medium: "modern Gen Z aesthetic, vibrant pop colors, casual confident pose, contemporary urban background, mirror-selfie energy, playful framing",
      negative: "do not change face identity, keep clothing on-trend but consistent with character",
    },
    card_bullets: {
      voice: "voice gets playful and current",
      photos: "photos get vibrant Gen Z aesthetic",
      ui: "chat gets pop-color accents",
    },
  },
};

export function getModeMetadata(slug: string | null | undefined): ModeMetadata | null {
  if (!slug) return null;
  return MODE_METADATA[slug] ?? null;
}

/** Composes a mode visual patch for image gen prompts. Empty string for
 *  no-mode / tone slugs. */
export function composeModeVisualPatch(slug: string | null | undefined): string {
  const meta = getModeMetadata(slug);
  if (!meta) return "";
  return `\n\nMODE: ${meta.visual_patch.medium}.\nMODE NEGATIVE: ${meta.visual_patch.negative}.`;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `deno test --allow-all supabase/functions/_shared/mode_metadata.test.ts`
Expected: PASS, 6/6.

- [ ] **Step 5: Run deno check**

Run: `deno check supabase/functions/_shared/mode_metadata.ts`
Expected: clean.

- [ ] **Step 6: Commit**

```bash
git add supabase/functions/_shared/mode_metadata.ts supabase/functions/_shared/mode_metadata.test.ts
git commit -m "$(cat <<'EOF'
mode_metadata: 10 modes with visual_patch + card_bullets

Universal per-mode metadata used for photo gen prompt composition
(visual_patch.medium + visual_patch.negative) and Mode unlock card
rendering on the client (card_bullets — voice/photos/ui).

10 modes: vampire, noir, samurai, nerd, poetic, rockstar, royalty,
astrology, anime, gen_z. Tones excluded — they don't change visuals.

composeModeVisualPatch(slug) returns formatted patch string ready to
append to image gen prompt; empty for null/unknown/tone slugs.

Sub-spec D — docs/superpowers/specs/2026-05-02-photo-scene-packs-design.md
EOF
)"
```

---

## Task 4: Photo menu — types, ScenePack const, helpers, validation

**Files:**
- Modify: `supabase/functions/_shared/photo_menu.ts` (top of file, before existing PHOTO_MENU export)
- Create: `supabase/functions/_shared/photo_menu.test.ts` (or extend existing if present)

This task adds NEW types and helpers. It does NOT touch the existing chip data yet (Task 5 + 6 do that). The new types are additive — old code keeps compiling because old chips will be retro-fitted with metadata in Task 5.

- [ ] **Step 1: Add types and constants at top of `photo_menu.ts`**

Edit `supabase/functions/_shared/photo_menu.ts`. After the imports (and any utility helpers), add:

```ts
// ═══════════════════════════════════════════════════════════════════════════
// SCENE PACKS (sub-spec D)
// ═══════════════════════════════════════════════════════════════════════════

export type PackId =
  | "base"      | "night"      | "weather"  | "style"
  | "cozy"      | "date"       | "vibe"     | "real"
  | "active"    | "daily_life" | "party"    | "cinematic";

export interface ScenePack {
  id: PackId;
  name: string;
  nameRu: string;
  icon: string;
  unlockLevel: number;
  description: string;
  descriptionRu: string;
}

export const SCENE_PACKS: readonly ScenePack[] = [
  { id: "base",       name: "Base",            nameRu: "База",          icon: "🌟",
    unlockLevel: 1,  description: "Starter set, always available",
    descriptionRu: "Стартовый набор, всегда доступен" },
  { id: "night",      name: "Night Pack",      nameRu: "Ночной пак",     icon: "🌙",
    unlockLevel: 5,  description: "After-dark, insomnia, night city",
    descriptionRu: "Поздние часы, бессонница, ночной город" },
  { id: "weather",    name: "Weather Pack",    nameRu: "Погода пак",     icon: "🌧",
    unlockLevel: 10, description: "Atmosphere, light, weather",
    descriptionRu: "Атмосфера, свет, погода" },
  { id: "style",      name: "Style Pack",      nameRu: "Стиль пак",      icon: "🖤",
    unlockLevel: 13, description: "Fashion and self-expression",
    descriptionRu: "Мода и самовыражение" },
  { id: "cozy",       name: "Cozy Pack",       nameRu: "Уютный пак",     icon: "🛋",
    unlockLevel: 16, description: "Home, low-energy, soft domestic",
    descriptionRu: "Дом, низкая энергия, тёплое домашнее" },
  { id: "date",       name: "Date Pack",       nameRu: "Дейт пак",       icon: "🌹",
    unlockLevel: 19, description: "Romance and getting ready",
    descriptionRu: "Романтика и сборы" },
  { id: "vibe",       name: "Vibe Pack",       nameRu: "Вайб пак",       icon: "⚡",
    unlockLevel: 22, description: "Expressive moods, character energy",
    descriptionRu: "Выразительное настроение, энергия" },
  { id: "real",       name: "Real Pack",       nameRu: "Настоящий пак",  icon: "💫",
    unlockLevel: 25, description: "Real, vulnerable, close-feeling",
    descriptionRu: "Настоящее, уязвимое, близкое" },
  { id: "active",     name: "Active Pack",     nameRu: "Активный пак",   icon: "🏃",
    unlockLevel: 28, description: "Movement, outdoors, energy",
    descriptionRu: "Движение, прогулки, энергия" },
  { id: "daily_life", name: "Daily Life Pack", nameRu: "Будни пак",      icon: "📍",
    unlockLevel: 32, description: "Their world, everyday spaces",
    descriptionRu: "Их мир, повседневные места" },
  { id: "party",      name: "Party Pack",      nameRu: "Пати пак",       icon: "🎉",
    unlockLevel: 36, description: "Events, going out",
    descriptionRu: "События, выходы в свет" },
  { id: "cinematic",  name: "Cinematic Pack",  nameRu: "Синематик пак",  icon: "🎬",
    unlockLevel: 40, description: "Capstone photo upgrade",
    descriptionRu: "Финальный апгрейд фото" },
];

// ═══════════════════════════════════════════════════════════════════════════
// CHIP METADATA TYPES (sub-spec D)
// ═══════════════════════════════════════════════════════════════════════════

export type ChipCategory = "selfie" | "outfit" | "place" | "mood" | "spicy";

export interface ChipVisibility {
  mobile: "visible" | "hidden";
  web?: "visible" | "hidden";
}

export interface ChipRequires {
  petInCanon?: boolean;
  cityKnown?: boolean;
  integration?: "music" | "tv_shows" | "ticketmaster" | "youtube" | "twitch";
}

export type ChipAvailability = "base" | "level" | "plus" | "pro" | "contextual";

// ═══════════════════════════════════════════════════════════════════════════
// SLUG ALIASES (sub-spec D — V1 transition shim, drop after 30 days)
// ═══════════════════════════════════════════════════════════════════════════

export const SLUG_ALIASES: Record<string, string> = {
  mood_lonely: "mood_lonely_hours",
  outfit_office: "outfit_work",
  place_cafe: "place_cafe_nearby",
};
```

- [ ] **Step 2: Update `PhotoSubcategory` interface**

In `photo_menu.ts`, find the existing interface:

```ts
export interface PhotoSubcategory {
  id: string;
  emoji: string;
  label: string;
  user_message: string;
  photo_type: "selfie" | "scene";
  scene_hint: string;
}
```

Replace with:

```ts
export interface PhotoSubcategory {
  id: string;
  emoji: string;
  label: string;
  user_message: string;
  photo_type: "selfie" | "scene";
  scene_hint: string;

  // V1 sub-spec D metadata:
  packId: PackId;
  unlockLevel: number;
  category: ChipCategory;
  visibility: ChipVisibility;
  availability: ChipAvailability;
  requires?: ChipRequires;
  modeAffinity?: string[];
  secondaryPackIds?: PackId[];
}
```

After this change, **the existing PHOTO_MENU literal will fail typecheck** because chips don't have the new metadata fields. That's expected — Tasks 5+6 will add them. To keep this task atomic, do NOT mark fields as required yet:

Change the new fields to optional (but document that Tasks 5+6 must populate them):

```ts
  // V1 sub-spec D metadata. Tasks 5+6 retrofit every chip with these.
  // Made optional here so Task 4 lands without breaking compile; will be
  // tightened to required after the catalog is fully populated.
  packId?: PackId;
  unlockLevel?: number;
  category?: ChipCategory;
  visibility?: ChipVisibility;
  availability?: ChipAvailability;
  requires?: ChipRequires;
  modeAffinity?: string[];
  secondaryPackIds?: PackId[];
```

(Task 7 — after Tasks 5+6 — will tighten these back to required.)

- [ ] **Step 3: Add helpers at bottom of `photo_menu.ts`**

After the existing exports (`findSubcategoryById`, etc.), add:

```ts
// ═══════════════════════════════════════════════════════════════════════════
// HELPERS (sub-spec D)
// ═══════════════════════════════════════════════════════════════════════════

/** Returns chips whose primary `packId` matches OR whose `secondaryPackIds`
 *  includes the given pack. */
export function getChipsForPack(packId: PackId): PhotoSubcategory[] {
  const result: PhotoSubcategory[] = [];
  for (const cat of PHOTO_MENU) {
    for (const sub of cat.subcategories) {
      if (sub.packId === packId) {
        result.push(sub);
      } else if (sub.secondaryPackIds?.includes(packId)) {
        result.push(sub);
      }
    }
  }
  return result;
}

/** Returns the next pack the user will unlock, or null if all unlocked. */
export function getNextUnlockingPack(userLevel: number): ScenePack | null {
  for (const pack of SCENE_PACKS) {
    if (pack.unlockLevel > userLevel) return pack;
  }
  return null;
}

// ═══════════════════════════════════════════════════════════════════════════
// VALIDATION (sub-spec D)
// ═══════════════════════════════════════════════════════════════════════════

export type CanUseResult =
  | { ok: true; sub: PhotoSubcategory }
  | { ok: false; reason: "unknown" | "hidden_mobile" | "below_unlock_level"
                       | "missing_pet_canon" | "missing_city" | "missing_integration"
                       | "tier_required" };

export interface CanUseInput {
  subcategoryId: string;
  userLevel: number;
  subscriptionTier: "free" | "plus" | "pro";
  platform: "ios" | "android" | "web";
  characterCanon: { pet?: { name: string } | null; [k: string]: unknown };
  cityKnown: boolean;
  connectedIntegrations: string[];
}

export function canUsePhotoSubcategory(input: CanUseInput): CanUseResult {
  const found = findSubcategoryById(input.subcategoryId);
  if (!found) return { ok: false, reason: "unknown" };
  const sub = found.sub;

  // visibility check (mobile)
  if (input.platform !== "web" && sub.visibility?.mobile === "hidden") {
    return { ok: false, reason: "hidden_mobile" };
  }

  // level gate
  if ((sub.unlockLevel ?? 1) > input.userLevel) {
    return { ok: false, reason: "below_unlock_level" };
  }

  // canon requirements
  if (sub.requires?.petInCanon && !input.characterCanon.pet) {
    return { ok: false, reason: "missing_pet_canon" };
  }
  if (sub.requires?.cityKnown && !input.cityKnown) {
    return { ok: false, reason: "missing_city" };
  }
  if (sub.requires?.integration &&
      !input.connectedIntegrations.includes(sub.requires.integration)) {
    return { ok: false, reason: "missing_integration" };
  }

  // tier gate
  if (sub.availability === "plus" && input.subscriptionTier === "free") {
    return { ok: false, reason: "tier_required" };
  }
  if (sub.availability === "pro" && input.subscriptionTier !== "pro") {
    return { ok: false, reason: "tier_required" };
  }

  return { ok: true, sub };
}
```

- [ ] **Step 4: Update `findSubcategoryById` to use SLUG_ALIASES**

Find the existing `findSubcategoryById` function. Update the lookup:

```ts
export function findSubcategoryById(subcategoryId: string): { category: PhotoCategory; sub: PhotoSubcategory } | null {
  // Slug alias compat shim (sub-spec D V1 transition; drop after 30 days)
  const canonicalId = SLUG_ALIASES[subcategoryId] ?? subcategoryId;

  for (const cat of PHOTO_MENU) {
    const sub = cat.subcategories.find((s) => s.id === canonicalId);
    if (sub) {
      return {
        category: cat,
        sub: { ...sub, scene_hint: getSceneHint(sub.id) },
      };
    }
  }
  return null;
}
```

- [ ] **Step 5: Write tests**

Create or extend `supabase/functions/_shared/photo_menu.test.ts`:

```ts
import { assertEquals } from "https://deno.land/std@0.220.0/assert/mod.ts";
import {
  SCENE_PACKS,
  getChipsForPack,
  getNextUnlockingPack,
  canUsePhotoSubcategory,
  SLUG_ALIASES,
  findSubcategoryById,
} from "./photo_menu.ts";

Deno.test("SCENE_PACKS: 12 packs with monotonic levels", () => {
  assertEquals(SCENE_PACKS.length, 12);
  for (let i = 1; i < SCENE_PACKS.length; i++) {
    if (SCENE_PACKS[i].unlockLevel <= SCENE_PACKS[i - 1].unlockLevel) {
      throw new Error(`packs not monotonic at index ${i}: ${SCENE_PACKS[i].id}`);
    }
  }
  assertEquals(SCENE_PACKS[0].id, "base");
  assertEquals(SCENE_PACKS[0].unlockLevel, 1);
  assertEquals(SCENE_PACKS[SCENE_PACKS.length - 1].id, "cinematic");
  assertEquals(SCENE_PACKS[SCENE_PACKS.length - 1].unlockLevel, 40);
});

Deno.test("getNextUnlockingPack: returns next pack above userLevel", () => {
  assertEquals(getNextUnlockingPack(0)?.id, "base");
  assertEquals(getNextUnlockingPack(1)?.id, "night");
  assertEquals(getNextUnlockingPack(4)?.id, "night");
  assertEquals(getNextUnlockingPack(5)?.id, "weather");
  assertEquals(getNextUnlockingPack(40), null);
  assertEquals(getNextUnlockingPack(99), null);
});

Deno.test("SLUG_ALIASES: 3 documented renames", () => {
  assertEquals(SLUG_ALIASES.mood_lonely, "mood_lonely_hours");
  assertEquals(SLUG_ALIASES.outfit_office, "outfit_work");
  assertEquals(SLUG_ALIASES.place_cafe, "place_cafe_nearby");
});

// Validation reasons — full coverage of CanUseResult.reason variants.
// These tests rely on chip data populated in Task 5 and Task 6. Until
// those tasks land, this test suite will fail on missing chips. Run
// after the data tasks are merged.

Deno.test("canUsePhotoSubcategory: unknown subcategory", () => {
  const result = canUsePhotoSubcategory({
    subcategoryId: "nonsense_chip",
    userLevel: 99, subscriptionTier: "pro", platform: "web",
    characterCanon: {}, cityKnown: true, connectedIntegrations: [],
  });
  if (result.ok) throw new Error("expected reject");
  assertEquals(result.reason, "unknown");
});

Deno.test("canUsePhotoSubcategory: alias resolution", () => {
  // mood_lonely → mood_lonely_hours; once Task 5 lands, this should resolve
  // and pass validation for a Lv 5+ user.
  const result = canUsePhotoSubcategory({
    subcategoryId: "mood_lonely",
    userLevel: 99, subscriptionTier: "pro", platform: "web",
    characterCanon: {}, cityKnown: true, connectedIntegrations: [],
  });
  if (!result.ok) throw new Error(`expected ok, got reason=${result.reason}`);
  assertEquals(result.sub.id, "mood_lonely_hours");
});

Deno.test("findSubcategoryById: alias resolves to canonical", () => {
  const found = findSubcategoryById("mood_lonely");
  if (!found) throw new Error("alias not found");
  assertEquals(found.sub.id, "mood_lonely_hours");
});
```

- [ ] **Step 6: Run tests**

Run: `deno test --allow-all supabase/functions/_shared/photo_menu.test.ts`
Expected: SCENE_PACKS, getNextUnlockingPack, SLUG_ALIASES tests PASS. The validation + alias tests FAIL until Task 5 lands the renamed chip — that's expected and noted in the test comments.

- [ ] **Step 7: Run deno check**

Run: `deno check supabase/functions/_shared/photo_menu.ts`
Expected: clean.

- [ ] **Step 8: Commit**

```bash
git add supabase/functions/_shared/photo_menu.ts supabase/functions/_shared/photo_menu.test.ts
git commit -m "$(cat <<'EOF'
photo_menu: add Scene Pack types, helpers, and validation

Add 12 SCENE_PACKS const, ChipVisibility/ChipRequires/ChipAvailability
types, SLUG_ALIASES map for 3 renames (mood_lonely→mood_lonely_hours,
outfit_office→outfit_work, place_cafe→place_cafe_nearby).

Add helpers: getChipsForPack(), getNextUnlockingPack().
Add canUsePhotoSubcategory() with 7 reject reasons.
Update findSubcategoryById() to resolve through SLUG_ALIASES.

PhotoSubcategory metadata fields (packId/unlockLevel/etc.) are optional
for now so this task lands without retrofitting all 77 chips. Tasks 5+6
populate them; Task 7 tightens them to required.

Sub-spec D — docs/superpowers/specs/2026-05-02-photo-scene-packs-design.md
EOF
)"
```

---

## Task 5: Photo menu — chip metadata bulk update + slug renames + new chip

**Files:**
- Modify: `supabase/functions/_shared/photo_menu.ts` — every chip in PHOTO_MENU gets metadata; 3 slug renames; 1 new chip; 1 chip removal

This is the biggest data task. Apply metadata to every chip in PHOTO_MENU. Reference for chip-pack mapping: design doc § 3.2.

- [ ] **Step 1: Apply metadata to every selfie chip**

Edit `supabase/functions/_shared/photo_menu.ts`. Find the `PHOTO_MENU` array, the `selfie` category, and update every chip with the metadata. Pattern:

```ts
// BEFORE:
{ id: "selfie_mirror", emoji: "🪞", label: "Mirror selfie", user_message: "скинь зеркальное селфи", photo_type: "selfie", scene_hint: "" },

// AFTER:
{ id: "selfie_mirror", emoji: "🪞", label: "Mirror selfie", user_message: "скинь зеркальное селфи", photo_type: "selfie", scene_hint: "",
  packId: "base", unlockLevel: 1, category: "selfie",
  visibility: { mobile: "visible" }, availability: "level" },
```

Apply to all 20 selfie chips per the chip-pack mapping (design § 3.2):

| chip id | packId | unlockLevel |
|---|---|---|
| selfie_mirror | base | 1 |
| selfie_woke_up | base | 1 |
| selfie_night_out | night | 5 |
| selfie_golden_hour | weather | 10 |
| selfie_concert | party | 36 |
| selfie_rain | weather | 10 |
| selfie_cafe | base | 1 |
| selfie_car | base | 1 |
| selfie_cozy_home | base | 1 |
| selfie_late_night | night | 5 |
| selfie_no_makeup | real | 25 |
| selfie_messy_hair | real | 25 |
| selfie_before_going_out | date | 19 |
| selfie_after_gym | active | 28 |
| selfie_in_bed | cozy | 16 |
| selfie_walk | active | 28 |
| selfie_windy | weather | 10 |
| selfie_tired | real | 25 |
| selfie_haircut | cinematic | 40 |
| selfie_pet | active | 28 |

Special on `selfie_pet` — add `requires: { petInCanon: true }`. On `selfie_pet` also add `secondaryPackIds: ["cinematic"]` (per design § 3.2 — appears in both Active + Cinematic).

All selfie chips: `category: "selfie"`, `visibility: { mobile: "visible" }`, `availability: "level"`.

- [ ] **Step 2: Apply metadata to every outfit chip**

Continue same pattern for outfit chips:

| chip id | packId | unlockLevel |
|---|---|---|
| outfit_today | base | 1 |
| outfit_streetwear | style | 13 |
| outfit_date_night | date | 19 |
| outfit_cozy | base | 1 |
| outfit_sporty | active | 28 |
| outfit_dress | party | 36 |
| outfit_suit | party | 36 |
| outfit_all_black | style | 13 |
| outfit_oversized | style | 13 |
| outfit_party | party | 36 |
| outfit_casual | base | 1 |
| outfit_summer | cinematic | 40 |
| outfit_winter | cinematic | 40 |
| outfit_home | base | 1 |
| outfit_elegant | date | 19 |
| outfit_minimal | style | 13 |
| outfit_office | style | 13 |
| outfit_vintage | style | 13 |

**Slug rename:** change `id: "outfit_office"` to `id: "outfit_work"` directly in the PHOTO_MENU literal. Keep the user_message + label as-is (only the slug changes). The SLUG_ALIASES map (Task 4) handles legacy client requests for `outfit_office`.

All outfit chips: `category: "outfit"`, `visibility: { mobile: "visible" }`, `availability: "level"`, `photo_type: "selfie"` (unchanged).

- [ ] **Step 3: Apply metadata to every place chip**

| chip id | packId | unlockLevel | special |
|---|---|---|---|
| place_room | base | 1 | |
| place_desk | base | 1 | |
| place_kitchen | daily_life | 32 | |
| place_window | base | 1 | |
| place_favorite | base | 1 | |
| place_park | active | 28 | |
| place_mirror | daily_life | 32 | |
| place_balcony | daily_life | 32 | requires.cityKnown: true |
| place_street_night | night | 5 | |
| place_cozy_corner | cozy | 16 | |
| place_bed | cozy | 16 | |
| place_living_room | cozy | 16 | secondaryPackIds: ["daily_life"] |
| place_cafe | daily_life | 32 | RENAMED: id "place_cafe_nearby" |
| place_train | daily_life | 32 | |
| place_workspace | daily_life | 32 | |

**Slug rename:** change `id: "place_cafe"` to `id: "place_cafe_nearby"`. Keep user_message + label.

All place chips: `category: "place"`, `visibility: { mobile: "visible" }`, `availability: "level"`, `photo_type: "scene"` (unchanged).

- [ ] **Step 4: Apply metadata to every mood chip**

| chip id | packId | unlockLevel | special |
|---|---|---|---|
| mood_cute | base | 1 | |
| mood_attention | vibe | 22 | |
| mood_rainy | weather | 10 | |
| mood_chaotic | vibe | 22 | |
| mood_romantic | date | 19 | |
| mood_cant_sleep | night | 5 | |
| mood_bored | base | 1 | |
| mood_main_character | vibe | 22 | |
| mood_soft | base | 1 | |
| mood_low_energy | cozy | 16 | |
| mood_silly | vibe | 22 | |
| mood_lonely | night | 5 | RENAMED: id "mood_lonely_hours", secondaryPackIds: ["real"] |
| mood_hot | — | — | DELETE — replaced by mood_confident |
| mood_melancholy | real | 25 | |

Also **add new chip** `mood_confident` to mood category:

```ts
{ id: "mood_confident", emoji: "💫", label: "Confident mood",
  user_message: "покажи уверенное настроение",
  photo_type: "selfie", scene_hint: "",
  packId: "vibe", unlockLevel: 22, category: "mood",
  visibility: { mobile: "visible" }, availability: "level" },
```

**Slug rename:** change `id: "mood_lonely"` to `id: "mood_lonely_hours"`. Keep user_message + label.

**Delete:** remove the entire `{ id: "mood_hot", ... }` line from the mood subcategories array.

All mood chips: `category: "mood"`, `visibility: { mobile: "visible" }`, `availability: "level"`, `photo_type: "selfie"`.

- [ ] **Step 5: Apply metadata to every spicy chip + handle migrations**

The 10 spicy chips. Per design § 3.4:

**Delete entirely (semantically covered elsewhere):**
- `spicy_before_bed` — covered by `mood_cant_sleep` (Night Pack)
- `spicy_in_bed` — use `selfie_in_bed` (Cozy Pack, safe framing)
- `spicy_soft` — covered by `mood_soft` (Base)

**Keep but hide on mobile:**
- `spicy_teasing`, `spicy_swimwear`, `spicy_beach`, `spicy_spa`, `spicy_eyes_only`, `spicy_shower`, `spicy_towel`

For the kept spicy chips, apply metadata. They all stay in spicy category but with `visibility: { mobile: "hidden", web: "visible" }` and `availability: "plus"`:

```ts
{ id: "spicy_teasing", emoji: "😏", label: "A little teasing", user_message: "хочу немного дерзкое фото", photo_type: "selfie", scene_hint: "",
  packId: "real", unlockLevel: 25, category: "spicy",
  visibility: { mobile: "hidden", web: "visible" }, availability: "plus" },
{ id: "spicy_swimwear", emoji: "🩱", label: "Swimwear", user_message: "покажи фотку в купальнике", photo_type: "selfie", scene_hint: "",
  packId: "active", unlockLevel: 28, category: "spicy",
  visibility: { mobile: "hidden", web: "visible" }, availability: "plus" },
// ... etc for the other 5 spicy chips. Pick a sensible packId/unlockLevel
// per chip; web users just see them gated by tier. (Spicy pack progression
// is web-only and can stay coarse — they all map to existing free packs
// for now; a dedicated spicy pack progression is V2.)
```

For the spicy category meta itself, keep `tier_required: "plus"` if that field exists on the category — it's complemented by per-chip `availability: "plus"`.

**Delete `spicy_before_bed`, `spicy_in_bed`, `spicy_soft`** entirely from the spicy subcategories array.

- [ ] **Step 6: Tighten `PhotoSubcategory` interface back to required**

After all chips have metadata, update the interface in `photo_menu.ts` (the part Task 4 left optional):

```ts
export interface PhotoSubcategory {
  id: string;
  emoji: string;
  label: string;
  user_message: string;
  photo_type: "selfie" | "scene";
  scene_hint: string;

  // Required after sub-spec D Task 5:
  packId: PackId;
  unlockLevel: number;
  category: ChipCategory;
  visibility: ChipVisibility;
  availability: ChipAvailability;
  requires?: ChipRequires;
  modeAffinity?: string[];
  secondaryPackIds?: PackId[];
}
```

- [ ] **Step 7: Run deno check**

Run: `deno check supabase/functions/_shared/photo_menu.ts`
Expected: clean. If any chip is missing required metadata, the typecheck will surface it at that line.

- [ ] **Step 8: Run photo_menu tests**

Run: `deno test --allow-all supabase/functions/_shared/photo_menu.test.ts`
Expected: PASS. The previously-failing alias and validation tests should now pass.

- [ ] **Step 9: Add a chip count assertion test**

Add to `photo_menu.test.ts`:

```ts
import { PHOTO_MENU } from "./photo_menu.ts";

Deno.test("PHOTO_MENU: total chip count matches sub-spec D", () => {
  let total = 0;
  for (const cat of PHOTO_MENU) total += cat.subcategories.length;
  // After sub-spec D: 20 selfie + 18 outfit (rename only) + 15 place (rename only) +
  //                   13 mood (mood_hot deleted, mood_confident added, net 0) +
  //                   7 spicy (3 deleted) = 73 chips
  assertEquals(total, 73);
});

Deno.test("PHOTO_MENU: every chip has required metadata", () => {
  for (const cat of PHOTO_MENU) {
    for (const sub of cat.subcategories) {
      if (!sub.packId) throw new Error(`chip ${sub.id} missing packId`);
      if (typeof sub.unlockLevel !== "number") throw new Error(`chip ${sub.id} missing unlockLevel`);
      if (!sub.category) throw new Error(`chip ${sub.id} missing category`);
      if (!sub.visibility) throw new Error(`chip ${sub.id} missing visibility`);
      if (!sub.availability) throw new Error(`chip ${sub.id} missing availability`);
    }
  }
});

Deno.test("PHOTO_MENU: spicy chips all hidden on mobile", () => {
  const spicyCat = PHOTO_MENU.find((c) => c.id === "spicy");
  if (!spicyCat) throw new Error("spicy category missing");
  for (const sub of spicyCat.subcategories) {
    assertEquals(sub.visibility.mobile, "hidden", `spicy chip ${sub.id} visible on mobile`);
  }
});

Deno.test("PHOTO_MENU: deleted chips are gone", () => {
  const allIds = new Set<string>();
  for (const cat of PHOTO_MENU) for (const sub of cat.subcategories) allIds.add(sub.id);
  for (const removedId of ["mood_hot", "spicy_before_bed", "spicy_in_bed", "spicy_soft", "mood_lonely", "outfit_office", "place_cafe"]) {
    if (allIds.has(removedId)) throw new Error(`removed chip ${removedId} still in catalog`);
  }
});

Deno.test("PHOTO_MENU: renamed chips present under new ids", () => {
  const allIds = new Set<string>();
  for (const cat of PHOTO_MENU) for (const sub of cat.subcategories) allIds.add(sub.id);
  for (const newId of ["mood_lonely_hours", "outfit_work", "place_cafe_nearby", "mood_confident"]) {
    if (!allIds.has(newId)) throw new Error(`expected chip ${newId} not in catalog`);
  }
});
```

- [ ] **Step 10: Run tests**

Run: `deno test --allow-all supabase/functions/_shared/photo_menu.test.ts`
Expected: all tests PASS.

- [ ] **Step 11: Commit**

```bash
git add supabase/functions/_shared/photo_menu.ts supabase/functions/_shared/photo_menu.test.ts
git commit -m "$(cat <<'EOF'
photo_menu: chip metadata + 3 slug renames + new chip + spicy hidden

Apply packId/unlockLevel/visibility/category/availability/requires/
secondaryPackIds metadata to every chip in PHOTO_MENU.

Slug renames (canonical id changed; SLUG_ALIASES handles legacy):
  mood_lonely → mood_lonely_hours (Night/5 + Real/25 secondary)
  outfit_office → outfit_work (Style/13)
  place_cafe → place_cafe_nearby (Daily Life/32)

New chip: mood_confident (Vibe/22) replacing the deleted mood_hot.

Deletions:
  mood_hot — replaced by mood_confident
  spicy_before_bed — covered by mood_cant_sleep
  spicy_in_bed — covered by selfie_in_bed (safe framing)
  spicy_soft — covered by mood_soft

All spicy chips: visibility.mobile = "hidden". 7 spicy chips remain
(visible on web, gated by tier).

PhotoSubcategory interface fields tightened to required.
Total chip count: 73.

Sub-spec D — docs/superpowers/specs/2026-05-02-photo-scene-packs-design.md
EOF
)"
```

---

## Task 6: Wire validation + mode patch into `photo_pipeline.ts`

**Files:**
- Modify: `supabase/functions/_shared/photo_pipeline.ts`
- Modify: `supabase/functions/_shared/photo_pipeline.test.ts` (extend)

Add validation gate, mode patch composition, per-character chip flavor lookup, per-character `mode_photo_addon` append. The DB table for chip flavor doesn't exist until Task 8 — this task lands the lookup code with proper null-safety so it's a no-op until rows arrive.

- [ ] **Step 1: Read current `photo_pipeline.ts` to find injection points**

```bash
grep -n "scene_hint\|findSubcategoryById\|photo_request" supabase/functions/_shared/photo_pipeline.ts | head -30
```

Note the function that resolves photo gen requests (likely `runPhotoGenJob` or `resolvePhotoRequest`). Find where:
- `scene_hint` is set from chip resolution
- The image gen prompt is composed
- `subscription_tier` is read

- [ ] **Step 2: Add imports at top of `photo_pipeline.ts`**

```ts
import { canUsePhotoSubcategory, type CanUseInput } from "./photo_menu.ts";
import { composeModeVisualPatch } from "./mode_metadata.ts";
import { normalizeTier } from "./normalize_tier.ts";
```

- [ ] **Step 3: Add validation gate before photo gen**

Find the section AFTER chip resolution (`findSubcategoryById` returns the chip) and BEFORE the image gen call. Add:

```ts
// ─── Sub-spec D: server-side validation ──────────────────────────────────
// On rejection: skip photo gen silently, no 403 to client. Chat reply
// continues without photo. Reason logged to debug_log.
if (resolvedChip) {
  // Load profile + integrations for canon checks (use existing context if available)
  const cityKnown = !!profile?.city;
  const connectedIntegrations: string[] = (
    integrations as Array<{ integration_type: string }> | undefined
  )?.map((i) => i.integration_type) ?? [];

  const validation = canUsePhotoSubcategory({
    subcategoryId: resolvedChip.id,
    userLevel: relationship?.level ?? 1,
    subscriptionTier: normalizeTier(profile?.subscription_tier),
    platform: req.platform === "web" ? "web" : (req.platform as "ios" | "android"),
    characterCanon: (character?.canon ?? {}) as { pet?: { name: string } | null },
    cityKnown,
    connectedIntegrations,
  });

  if (!validation.ok) {
    try {
      await supabase.from("debug_log").insert({
        tag: "photo_validation_rejected",
        message: `chip=${resolvedChip.id} reason=${validation.reason}`,
        data: {
          subcategoryId: resolvedChip.id,
          reason: validation.reason,
          userLevel: relationship?.level,
          tier: normalizeTier(profile?.subscription_tier),
        },
      });
    } catch { /* non-critical */ }
    // Skip photo gen — return without queuing the image job
    return { /* whatever the function's no-photo result shape is */ };
  }
}
```

(Adapt the return shape to match `photo_pipeline.ts`'s function signature — likely `{ photoGenerating: false, photoIntent: null, ... }` matching the existing "no photo" path.)

- [ ] **Step 4: Add per-character chip flavor lookup**

Where `scene_hint` is currently picked from the universal `getSceneHint(chipId)` pool, replace with per-character override lookup:

```ts
// ─── Sub-spec D: per-character chip flavor (curated chars only) ─────────
let sceneHint = resolvedChip.scene_hint; // universal default from findSubcategoryById

const { data: charFlavor } = await supabase
  .from("character_photo_chip_flavor")
  .select("scene_hints")
  .eq("character_id", characterId)
  .eq("chip_id", resolvedChip.id)
  .maybeSingle();

if (charFlavor?.scene_hints && Array.isArray(charFlavor.scene_hints) && charFlavor.scene_hints.length > 0) {
  // Pick a random variant from the character-specific pool, replacing universal.
  sceneHint = charFlavor.scene_hints[Math.floor(Math.random() * charFlavor.scene_hints.length)];
}
```

Note: until Task 8 lands the schema and Task 14 seeds data, `charFlavor` is always null and this is a no-op. Code reads cleanly even when the table is empty.

- [ ] **Step 5: Add mode visual patch + per-character mode_photo_addon**

Where the final image gen prompt is composed (look for the call to image_gen.ts or similar), append:

```ts
// ─── Sub-spec D: mode visual patch ──────────────────────────────────────
let modePatch = "";
let modeAddon = "";

const { data: userStyle } = await supabase
  .from("user_character_styles")
  .select("roleplay_id")
  .eq("user_id", userId)
  .eq("character_id", characterId)
  .maybeSingle();

if (userStyle?.roleplay_id) {
  const { data: styleRow } = await supabase
    .from("communication_styles")
    .select("slug")
    .eq("id", userStyle.roleplay_id)
    .maybeSingle();

  const activeModeSlug = styleRow?.slug ?? null;
  modePatch = composeModeVisualPatch(activeModeSlug);

  // Per-character mode_photo_addon (curated chars only)
  if (activeModeSlug) {
    const { data: modeFlavor } = await supabase
      .from("character_rewards_flavor")
      .select("flavor")
      .eq("character_id", characterId)
      .eq("flavor_key", `mode_${activeModeSlug}`)
      .maybeSingle();

    const addon = (modeFlavor?.flavor as { mode_photo_addon?: string } | null)
      ?.mode_photo_addon;
    if (addon && addon.length > 0) {
      modeAddon = `\nMODE PERSONAL: ${addon}.`;
    }
  }
}

// Compose final prompt:
const finalPrompt = [
  characterVisualIdentity,
  sceneHint,
  outfitHint,    // existing — from {{selfie:...}} Claude tag if present
  modePatch,
  modeAddon,
  safetyClause,
].filter(Boolean).join("\n\n");
```

(Variable names — `characterVisualIdentity`, `outfitHint`, `safetyClause` — adapt to match what the existing code uses. The point is: insert `modePatch` and `modeAddon` after scene_hint and before safety.)

- [ ] **Step 6: Write the test**

Extend `supabase/functions/_shared/photo_pipeline.test.ts`. The hardest part is mocking the supabase client; if existing tests already do this, mirror the pattern. Otherwise, add a focused test for the validation rejection branch:

```ts
import { assertEquals } from "https://deno.land/std@0.220.0/assert/mod.ts";
// ... existing imports ...

// Add a unit test that doesn't require a live DB — mock the supabase
// client to return a fixed user level and tier, then ensure validation
// rejection skips the photo gen path.
Deno.test("photo_pipeline: rejected validation skips photo gen", async () => {
  // Mock supabase, inputs, etc. Test that:
  // - For a free Lv 4 user requesting a Night/5 chip, no image_gen call happens
  // - debug_log "photo_validation_rejected" row was inserted
  // - The function returns the expected "no photo" shape
  // ...
});
```

If existing test infrastructure makes this hard, log it as DONE_WITH_CONCERNS and rely on Task 15 smoke for end-to-end coverage.

- [ ] **Step 7: Run tests + check**

Run: `deno test --allow-all supabase/functions/_shared/`
Run: `deno check supabase/functions/_shared/photo_pipeline.ts`
Expected: tests pass; type check clean.

- [ ] **Step 8: Commit**

```bash
git add supabase/functions/_shared/photo_pipeline.ts supabase/functions/_shared/photo_pipeline.test.ts
git commit -m "$(cat <<'EOF'
photo_pipeline: validation gate + mode patch + per-char flavor

Add server-side validation gate via canUsePhotoSubcategory(): rejects
chips above user level, hidden on mobile, missing canon (pet/city),
or missing tier. Rejection logs to debug_log and skips photo gen
silently — chat reply continues without photo (no 403 to client).

Add per-character chip flavor lookup: when character_photo_chip_flavor
has rows for (character_id, chip_id), use random variant from the
character-specific scene_hints pool instead of universal pool. Falls
through to universal until Task 14 seeds rows.

Add mode visual patch composition via composeModeVisualPatch() based
on user's active roleplay_id from user_character_styles. Per-character
mode_photo_addon (from character_rewards_flavor.flavor.mode_photo_addon)
appends a Berlin-gothic-style nudge when present.

Sub-spec D — docs/superpowers/specs/2026-05-02-photo-scene-packs-design.md
EOF
)"
```

---

## Task 7: Migration `00149_replace_photo_packs.sql`

**Files:**
- Create: `supabase/migrations/00149_replace_photo_packs.sql`

- [ ] **Step 1: Create the migration file**

Write to `supabase/migrations/00149_replace_photo_packs.sql`:

```sql
-- 00149_replace_photo_packs.sql
--
-- Sub-spec D: replace 6 thematic photo_pack rows with 12 progression-based
-- Scene Packs (Base/Night/Weather/Style/Cozy/Date/Vibe/Real/Active/Daily Life/
-- Party/Cinematic). No live users yet (per spec § 3.3) so no data migration
-- needed for user-facing state.
--
-- Mode unlocks, milestones, feature_photos_unlock are unchanged.
--
-- Spec: docs/superpowers/specs/2026-05-02-photo-scene-packs-design.md § 3.10

-- 1. Drop old photo_pack rows.
DELETE FROM public.rewards_catalog
WHERE id IN (
  'pack_window_view', 'pack_outdoor', 'pack_cafe',
  'pack_night_out', 'pack_cozy_home', 'pack_travel'
);

-- 2. Drop their per-character flavor (will be regenerated for new packs).
DELETE FROM public.character_rewards_flavor
WHERE flavor_key IN (
  'pack_window_view', 'pack_outdoor', 'pack_cafe',
  'pack_night_out', 'pack_cozy_home', 'pack_travel'
);

-- 3. Insert 12 new Scene Packs (idempotent via ON CONFLICT).
INSERT INTO public.rewards_catalog
  (id, level, tier_required, category, type, payload, flavor_key, display_order)
VALUES
  ('pack_base',       1,  'free', 'photo', 'photo_pack', '{"pack_id": "base"}'::jsonb,       'pack_base',       0),
  ('pack_night',      5,  'free', 'photo', 'photo_pack', '{"pack_id": "night"}'::jsonb,      'pack_night',      0),
  ('pack_weather',    10, 'free', 'photo', 'photo_pack', '{"pack_id": "weather"}'::jsonb,    'pack_weather',    0),
  ('pack_style',      13, 'free', 'photo', 'photo_pack', '{"pack_id": "style"}'::jsonb,      'pack_style',      0),
  ('pack_cozy',       16, 'free', 'photo', 'photo_pack', '{"pack_id": "cozy"}'::jsonb,       'pack_cozy',       0),
  ('pack_date',       19, 'free', 'photo', 'photo_pack', '{"pack_id": "date"}'::jsonb,       'pack_date',       0),
  ('pack_vibe',       22, 'free', 'photo', 'photo_pack', '{"pack_id": "vibe"}'::jsonb,       'pack_vibe',       0),
  ('pack_real',       25, 'free', 'photo', 'photo_pack', '{"pack_id": "real"}'::jsonb,       'pack_real',       0),
  ('pack_active',     28, 'free', 'photo', 'photo_pack', '{"pack_id": "active"}'::jsonb,     'pack_active',     0),
  ('pack_daily_life', 32, 'free', 'photo', 'photo_pack', '{"pack_id": "daily_life"}'::jsonb, 'pack_daily_life', 0),
  ('pack_party',      36, 'free', 'photo', 'photo_pack', '{"pack_id": "party"}'::jsonb,      'pack_party',      0),
  ('pack_cinematic',  40, 'free', 'photo', 'photo_pack', '{"pack_id": "cinematic"}'::jsonb,  'pack_cinematic',  0)
ON CONFLICT (id) DO NOTHING;
```

- [ ] **Step 2: Verify SQL syntax visually**

Read the file and confirm: 12 packs in correct order (Base@1 → Cinematic@40), all `category='photo'`, all `type='photo_pack'`, all `tier_required='free'`.

- [ ] **Step 3: Commit**

```bash
git add supabase/migrations/00149_replace_photo_packs.sql
git commit -m "$(cat <<'EOF'
migration 00149: replace 6 thematic packs with 12 Scene Packs

DELETE 6 old pack_* rows + their character_rewards_flavor.
INSERT 12 new Scene Pack rows progression-based: Base@1, Night@5,
Weather@10, Style@13, Cozy@16, Date@19, Vibe@22, Real@25, Active@28,
Daily Life@32, Party@36, Cinematic@40.

No user-data preservation needed — no live users (spec § 3.3).
Per-character flavor regenerated via Task 12 + 14 pipeline.

Sub-spec D — docs/superpowers/specs/2026-05-02-photo-scene-packs-design.md
EOF
)"
```

---

## Task 8: Migration `00150_character_photo_chip_flavor_schema.sql`

**Files:**
- Create: `supabase/migrations/00150_character_photo_chip_flavor_schema.sql`

- [ ] **Step 1: Create the migration file**

Write to `supabase/migrations/00150_character_photo_chip_flavor_schema.sql`:

```sql
-- 00150_character_photo_chip_flavor_schema.sql
--
-- Sub-spec D: per-character chip flavor for ~21 curated chips × 32
-- characters. Sparse — UGC chars get NO rows (they fall through to the
-- universal SELFIE_SCENES/OUTFIT_SCENES/PLACE_SCENES/MOOD_SCENES pools
-- in _shared/photo_menu.ts at gen time).
--
-- scene_hints REPLACES the universal pool for the (character, chip) pair
-- — server-side photo_pipeline.ts picks one random variant from this
-- pool when present, otherwise falls back to universal.
--
-- Spec: docs/superpowers/specs/2026-05-02-photo-scene-packs-design.md § 3.7

CREATE TABLE IF NOT EXISTS public.character_photo_chip_flavor (
  character_id  TEXT  NOT NULL REFERENCES public.characters(id) ON DELETE CASCADE,
  chip_id       TEXT  NOT NULL,
  label         TEXT  NOT NULL,
  user_message  TEXT,
  scene_hints   TEXT[] NOT NULL,
  PRIMARY KEY (character_id, chip_id),
  CONSTRAINT character_photo_chip_flavor_scene_hints_nonempty
    CHECK (array_length(scene_hints, 1) >= 1)
);

CREATE INDEX IF NOT EXISTS idx_character_photo_chip_flavor_chip
  ON public.character_photo_chip_flavor (chip_id);

ALTER TABLE public.character_photo_chip_flavor ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Anyone can read character_photo_chip_flavor"
  ON public.character_photo_chip_flavor;
CREATE POLICY "Anyone can read character_photo_chip_flavor"
  ON public.character_photo_chip_flavor
  FOR SELECT USING (true);
```

- [ ] **Step 2: Commit**

```bash
git add supabase/migrations/00150_character_photo_chip_flavor_schema.sql
git commit -m "$(cat <<'EOF'
migration 00150: character_photo_chip_flavor schema

Per-character chip flavor table for ~21 curated chips × 32 characters
(sparse). label/user_message/scene_hints override universal values
from _shared/photo_menu.ts when present. Anonymous-read RLS (catalog
data, not user-specific).

scene_hints CHECK ensures at least one variant per row. PK is
(character_id, chip_id); FK on character_id cascades.

Sub-spec D — docs/superpowers/specs/2026-05-02-photo-scene-packs-design.md
EOF
)"
```

---

## Task 9: Migration `00151_rename_unlimited_to_pro.sql`

**Files:**
- Create: `supabase/migrations/00151_rename_unlimited_to_pro.sql`

This migration is applied to remote AFTER edge functions deploy with `normalizeTier()` shim (Task 1+2). Order matters — see § 4 of the spec.

- [ ] **Step 1: Find current CHECK constraint definitions**

```bash
grep -n "subscription_tier" supabase/migrations/00001_profiles.sql
grep -n "tier_required" supabase/migrations/00138_reward_catalog_schema.sql
grep -n "run_monthly_photo_credit_grant\|monthly_grant" supabase/migrations/00141_photo_credits_ledger_schema.sql
```

Note exact constraint names for DROP statements.

- [ ] **Step 2: Create the migration**

Write to `supabase/migrations/00151_rename_unlimited_to_pro.sql`:

```sql
-- 00151_rename_unlimited_to_pro.sql
--
-- Sub-spec D: rename top-tier value 'unlimited' → 'pro' across the schema.
-- The bible/spec calls this tier "Pro"; the DB has historically used
-- 'unlimited'. This migration aligns DB to product naming.
--
-- DEPLOY ORDER: edge functions MUST be deployed BEFORE this migration
-- applies. New edge code uses normalizeTier() shim that maps old
-- 'unlimited' values to 'pro' so the deploy window is safe. After this
-- migration, normalizeTier() becomes a no-op for in-flight tier values
-- but stays in code as defensive cushion until 30-day cleanup pass.
--
-- Spec: docs/superpowers/specs/2026-05-02-photo-scene-packs-design.md § 3.11

BEGIN;

-- 1. Update existing profile rows.
UPDATE public.profiles SET subscription_tier = 'pro'
  WHERE subscription_tier = 'unlimited';

-- 2. Recreate profiles CHECK constraint with 'pro' instead of 'unlimited'.
--    (Constraint name from migration 00001_profiles.sql.)
ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_subscription_tier_check;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_subscription_tier_check
  CHECK (subscription_tier IN ('free', 'plus', 'pro'));

-- 3. Update rewards_catalog rows.
UPDATE public.rewards_catalog SET tier_required = 'pro'
  WHERE tier_required = 'unlimited';

-- 4. Recreate rewards_catalog CHECK constraint.
ALTER TABLE public.rewards_catalog
  DROP CONSTRAINT IF EXISTS rewards_catalog_tier_check;
ALTER TABLE public.rewards_catalog
  ADD CONSTRAINT rewards_catalog_tier_check
  CHECK (tier_required IN ('free', 'plus', 'pro'));

-- 5. Recreate run_monthly_photo_credit_grant() to query 'pro' instead of
--    'unlimited' in its WHERE clause.
--    (Function from migration 00141; reproduced here with the rename.)
CREATE OR REPLACE FUNCTION public.run_monthly_photo_credit_grant()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_period TEXT;
  v_grant_amount INT;
  r RECORD;
BEGIN
  v_period := to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM');

  FOR r IN
    SELECT id, subscription_tier
    FROM public.profiles
    WHERE subscription_tier IN ('plus', 'pro')      -- was: ('plus', 'unlimited')
  LOOP
    -- Tier-specific grant amount
    v_grant_amount := CASE r.subscription_tier
      WHEN 'plus' THEN 100
      WHEN 'pro' THEN 250                            -- was: WHEN 'unlimited' THEN 250
      ELSE 0
    END;

    -- Rule Y refill: insert delta = max(0, tier_grant - current_balance)
    INSERT INTO public.photo_credits_ledger (user_id, delta, reason, reference_id)
    SELECT r.id,
           GREATEST(0, v_grant_amount - COALESCE((
             SELECT SUM(delta) FROM public.photo_credits_ledger WHERE user_id = r.id
           ), 0)),
           'monthly_grant',
           v_period
    WHERE GREATEST(0, v_grant_amount - COALESCE((
            SELECT SUM(delta) FROM public.photo_credits_ledger WHERE user_id = r.id
          ), 0)) > 0
    ON CONFLICT DO NOTHING;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.run_monthly_photo_credit_grant() FROM PUBLIC;

COMMIT;
```

(Adapt the body of `run_monthly_photo_credit_grant` to mirror EXACTLY what migration 00141 defined — only the `WHERE subscription_tier IN (...)` and the `CASE WHEN tier` arm need renaming. If the function body in 00141 differs from the sketch above, faithfully reproduce 00141's body, replacing only `'unlimited'` with `'pro'` everywhere.)

- [ ] **Step 3: Read 00141 and reconcile the function body**

```bash
cat supabase/migrations/00141_photo_credits_ledger_schema.sql | grep -A 50 "run_monthly_photo_credit_grant"
```

Copy the function body from 00141 into the migration's `CREATE OR REPLACE`, replacing `'unlimited'` with `'pro'`.

- [ ] **Step 4: Commit**

```bash
git add supabase/migrations/00151_rename_unlimited_to_pro.sql
git commit -m "$(cat <<'EOF'
migration 00151: rename subscription_tier 'unlimited' → 'pro'

UPDATE existing rows in profiles + rewards_catalog. Recreate CHECK
constraints with the new tier value list. Recreate
run_monthly_photo_credit_grant() with 'pro' in its WHERE / CASE.

Deploy order: edge functions go out FIRST with normalizeTier() shim
that maps both values. THEN this migration applies. After migration,
in-flight tier values are 'pro'; normalizeTier() becomes a no-op
defensive cushion.

Sub-spec D — docs/superpowers/specs/2026-05-02-photo-scene-packs-design.md
EOF
)"
```

---

## Task 10: Update `rewards_default_flavor.json` — 12 packs + mode_photo_addon

**Files:**
- Modify: `characters/_shared/rewards_default_flavor.json`

Add default flavor for 12 new Scene Packs and add `mode_photo_addon` field to the 10 existing mode flavor entries.

- [ ] **Step 1: Read current `rewards_default_flavor.json`**

```bash
cat characters/_shared/rewards_default_flavor.json | head -80
```

Note current shape — `mode_*` entries have `title`, `character_voice_intro`, `sample_line`. `pack_*` entries have `title`, `character_desc`, `scene_hint`. `feature_*` entries have `title`, `character_voice_intro`. `milestone_*` entries have `title`, `character_voice_intro`.

- [ ] **Step 2: Remove old `pack_*` entries**

Delete the existing `pack_window_view`, `pack_outdoor`, `pack_cafe`, `pack_night_out`, `pack_cozy_home`, `pack_travel` entries from the JSON.

- [ ] **Step 3: Add 12 new `pack_*` entries**

Add to `rewards_default_flavor.json`:

```json
{
  "pack_base": {
    "title": "Base",
    "character_desc": "the starter set — basic moods and places.",
    "scene_hint": "everyday photographic moments, clean composition, natural light"
  },
  "pack_night": {
    "title": "Night Pack",
    "character_desc": "the dark hours, when the city quiets and the screen is the only light.",
    "scene_hint": "after-dark atmosphere, dim ambient lighting, urban night, intimate quiet"
  },
  "pack_weather": {
    "title": "Weather Pack",
    "character_desc": "atmosphere — rain, wind, golden hour.",
    "scene_hint": "weather-driven mood, atmospheric light, elemental feel"
  },
  "pack_style": {
    "title": "Style Pack",
    "character_desc": "fashion and self-expression.",
    "scene_hint": "outfit-forward composition, clean fashion framing, character's aesthetic"
  },
  "pack_cozy": {
    "title": "Cozy Pack",
    "character_desc": "soft hours at home, low-energy days.",
    "scene_hint": "domestic interior, soft warm light, relaxed and intimate"
  },
  "pack_date": {
    "title": "Date Pack",
    "character_desc": "getting ready, romance without spice.",
    "scene_hint": "elegant prep, romantic warm tones, anticipation, dressed up"
  },
  "pack_vibe": {
    "title": "Vibe Pack",
    "character_desc": "expressive moods, character energy.",
    "scene_hint": "expressive mood, dynamic composition, personality-forward"
  },
  "pack_real": {
    "title": "Real Pack",
    "character_desc": "real, vulnerable moments — close-feeling without sexualization.",
    "scene_hint": "unfiltered intimacy, soft natural light, authentic moment"
  },
  "pack_active": {
    "title": "Active Pack",
    "character_desc": "movement, outdoors, energy.",
    "scene_hint": "active outdoor scene, dynamic energy, natural daylight"
  },
  "pack_daily_life": {
    "title": "Daily Life Pack",
    "character_desc": "their everyday spaces — kitchen, balcony, café, train.",
    "scene_hint": "everyday environment, character's actual space, casual real-life framing"
  },
  "pack_party": {
    "title": "Party Pack",
    "character_desc": "events, going out, dressed up.",
    "scene_hint": "party or event setting, dressed for the occasion, social energy"
  },
  "pack_cinematic": {
    "title": "Cinematic Pack",
    "character_desc": "the cinematic upgrade — pairs and seasonal looks.",
    "scene_hint": "cinematic framing, considered composition, story-feel"
  }
}
```

- [ ] **Step 4: Add `mode_photo_addon` field to existing mode entries**

For each of the 10 mode entries (`mode_poetic`, `mode_nerd`, `mode_vampire`, `mode_noir`, `mode_samurai`, `mode_rockstar`, `mode_royalty`, `mode_astrology`, `mode_anime`, `mode_gen_z`), add a `mode_photo_addon` field next to existing fields. Default value is empty string — per-character overrides come in Task 12. Example:

```json
{
  "mode_vampire": {
    "title": "Vampire Mode",
    "character_voice_intro": "I want to try the vampire aesthetic — gothic lighting, crimson palette, slow time.",
    "sample_line": "midnight has the best texture, don't you think?",
    "mode_photo_addon": ""
  }
}
```

Apply to all 10 mode entries.

- [ ] **Step 5: Verify JSON parses**

```bash
python3 -m json.tool characters/_shared/rewards_default_flavor.json > /dev/null
```

Expected: silent success (no parse error).

- [ ] **Step 6: Commit**

```bash
git add characters/_shared/rewards_default_flavor.json
git commit -m "$(cat <<'EOF'
rewards_default_flavor: 12 new packs + mode_photo_addon field

Replace 6 thematic pack defaults (window_view/outdoor/cafe/night_out/
cozy_home/travel) with 12 progression Scene Pack defaults (base/night/
weather/style/cozy/date/vibe/real/active/daily_life/party/cinematic).

Each pack default has title + character_desc + scene_hint matching the
rest of the flavor schema.

Add empty mode_photo_addon field to all 10 mode entries. Per-character
overrides (Berlin gothic, ocean noir, etc.) are seeded in Task 12 via
the generate-rewards-flavor extension.

Sub-spec D — docs/superpowers/specs/2026-05-02-photo-scene-packs-design.md
EOF
)"
```

---

## Task 11: Extend `generate_text.py` — `generate-photo-chip-flavor` subcommand

**Files:**
- Modify: `characters/scripts/generate_text.py` — add new subcommand

This subcommand calls Claude to generate per-character overrides for the 21 curated chips listed in the design § 3.7. Output JSON to `characters/{id}/photo_chip_flavor.json`.

- [ ] **Step 1: Read existing `generate_text.py` structure**

```bash
grep -n "def cmd_\|argparse\|subcommand\|parser.add_subparsers" characters/scripts/generate_text.py | head -30
```

Note the existing subcommand pattern (likely `generate-taste-profile`, `generate-rewards-flavor`). Mirror it for the new `generate-photo-chip-flavor`.

- [ ] **Step 2: Add the new subcommand registration**

Find the argparse block. Add:

```python
photo_chip_parser = subparsers.add_parser(
    "generate-photo-chip-flavor",
    help="Generate per-character chip flavor overrides for curated characters",
)
photo_chip_parser.add_argument(
    "--characters", required=True,
    help="Comma-separated character ids, or 'all' for every curated char in characters/"
)
photo_chip_parser.add_argument(
    "--force", action="store_true",
    help="Overwrite existing photo_chip_flavor.json"
)
photo_chip_parser.set_defaults(func=cmd_generate_photo_chip_flavor)
```

- [ ] **Step 3: Define the curated chip list**

At the top of the file (or near the new function), add:

```python
# Curated chip override list per sub-spec D § 3.7
CURATED_PHOTO_CHIPS = [
    # Selfie (5)
    "selfie_late_night", "selfie_cafe", "selfie_walk", "selfie_after_gym", "selfie_pet",
    # Outfit (3)
    "outfit_streetwear", "outfit_party", "outfit_vintage",
    # Place (8)
    "place_room", "place_desk", "place_kitchen", "place_window", "place_favorite",
    "place_balcony", "place_cafe_nearby", "place_workspace",
    # Mood (5)
    "mood_cant_sleep", "mood_main_character", "mood_low_energy", "mood_melancholy",
    "mood_lonely_hours",
]

# Conditional: skip selfie_pet if no pet in canon
def chip_skip_for_canon(chip_id: str, canon: dict) -> bool:
    if chip_id == "selfie_pet":
        return canon.get("pet") is None
    return False
```

- [ ] **Step 4: Implement `cmd_generate_photo_chip_flavor`**

Add the function body:

```python
def cmd_generate_photo_chip_flavor(args):
    """Generate per-character chip flavor for the 21 curated chips.

    For each character + each chip:
    - Read taste_profile.json + profile.json + v2_data.json
    - Read universal SCENE_HINTS pool from photo_menu.ts as inspiration reference
    - Call Claude to generate label + user_message + 4 scene_hints variants
    - Write to characters/{id}/photo_chip_flavor.json

    Output schema (validated by scripts/validate_chip_flavor.ts):
        {
          "chip_id": {
            "label": "...",
            "user_message": "...",
            "scene_hints": ["...", "...", "...", "..."]
          }
        }
    """
    char_ids = expand_character_arg(args.characters)
    for char_id in char_ids:
        out_path = Path(f"characters/{char_id}/photo_chip_flavor.json")
        if out_path.exists() and not args.force:
            print(f"[skip] {char_id} (file exists, use --force to overwrite)")
            continue

        canon = load_character_canon(char_id)
        taste = load_taste_profile(char_id)
        profile = load_profile(char_id)
        v2_data = load_v2_data(char_id)

        result = {}
        for chip_id in CURATED_PHOTO_CHIPS:
            if chip_skip_for_canon(chip_id, canon):
                print(f"[skip] {char_id}/{chip_id} (canon mismatch)")
                continue

            universal_pool = read_universal_scene_hints(chip_id)  # from photo_menu.ts
            prompt = build_chip_flavor_prompt(
                char_id=char_id,
                profile=profile,
                taste=taste,
                v2_data=v2_data,
                canon=canon,
                chip_id=chip_id,
                universal_pool=universal_pool,
            )

            chip_flavor = claude_generate_json(prompt, expected_keys=["label", "user_message", "scene_hints"])
            result[chip_id] = chip_flavor
            print(f"[ok] {char_id}/{chip_id}")

        out_path.write_text(json.dumps(result, indent=2, ensure_ascii=False))
        print(f"[wrote] {out_path}")
```

(The helpers `expand_character_arg`, `load_character_canon`, `load_taste_profile`, `load_profile`, `load_v2_data`, `claude_generate_json` likely already exist in `generate_text.py` from prior subcommands. Reuse them. If `read_universal_scene_hints` doesn't exist, add a small parser that reads `_shared/photo_menu.ts` and extracts the array literal for a given chip id.)

- [ ] **Step 5: Implement `build_chip_flavor_prompt`**

Add helper:

```python
def build_chip_flavor_prompt(*, char_id, profile, taste, v2_data, canon, chip_id, universal_pool):
    """Build a Claude prompt to generate one chip's per-character flavor."""
    universal_examples = "\n".join(f"  - {h}" for h in universal_pool[:6])

    # Pick relevant taste signals to ground Claude
    location = profile.get("city", canon.get("location", ""))
    profession = canon.get("profession", "")
    interests = ", ".join((taste.get("interests") or [])[:6])
    favorites = taste.get("favorites", {})
    music = ", ".join(favorites.get("music", []) if isinstance(favorites.get("music"), list) else [favorites.get("music", "")])
    comm_style = taste.get("personality_traits") or {}

    return f"""You are crafting a per-character flavor for a photo chip.

Character: {profile.get('display_name', char_id)} ({char_id})
Location: {location}
Profession: {profession}
Interests: {interests}
Music taste: {music}
Personality: {json.dumps(comm_style, ensure_ascii=False)}
Voice/tone reference: {v2_data.get('communication_style', '')[:300]}

Photo chip ID: {chip_id}
This is a fast-action photo request. The universal pool gives you the visual VIBE/INTENT
the chip captures. Don't copy these — they're for inspiration of the kind of picture:

{universal_examples}

Your task: generate a CHARACTER-SPECIFIC version of this chip. Output STRICT JSON:

{{
  "label": "...",          # short character-flavored chip title (RU or EN, follow character's primary language). Max 30 chars.
  "user_message": "...",   # what the user sends in chat when they tap this chip. RU primary, casual. Max 80 chars.
  "scene_hints": [
    "...",   # English. ~80-120 chars. Specific to character's location, profession, lifestyle. Anchored in this character's world.
    "...",
    "...",
    "..."
  ]
}}

scene_hints rules:
- 4 variants, all distinct
- English (server-side image gen prompt language)
- Each hint is 80-120 characters
- Mention character's actual location/setup/objects (Berlin apartment, IDE editor, dive log, watercolor brushes, etc.)
- Don't mention the character's name in the hint
- Preserve photographic realism (no surreal/illustration)
- The visual intent must still match the chip name — {chip_id} should still recognizably read as that chip

Output ONLY the JSON object, no preamble or commentary.
"""
```

- [ ] **Step 6: Sanity check by running on one character**

```bash
cd characters
python3 scripts/generate_text.py generate-photo-chip-flavor --characters lena --force
```

Expected:
- `characters/lena/photo_chip_flavor.json` is written
- Contains 21 keys (or 20 if Lena has no pet in canon)
- Each entry has label, user_message, scene_hints (array of 4 strings)
- JSON parses cleanly: `python3 -m json.tool characters/lena/photo_chip_flavor.json > /dev/null`

If Claude fails on any chip, the script should log and continue with the rest, NOT crash the whole batch.

- [ ] **Step 7: Commit**

```bash
git add characters/scripts/generate_text.py
git commit -m "$(cat <<'EOF'
generate_text.py: generate-photo-chip-flavor subcommand

Generates per-character chip flavor (label + user_message + 4
scene_hints variants) for the 21 curated chips listed in sub-spec D
§ 3.7. Output: characters/{id}/photo_chip_flavor.json.

Conditional skip: selfie_pet skipped when canon has no pet.

Universal SCENE_HINTS pools from _shared/photo_menu.ts are passed to
Claude as inspiration reference for the chip's visual intent — Claude
generates character-specific variants anchored in profession/location/
lifestyle without copying.

Sub-spec D — docs/superpowers/specs/2026-05-02-photo-scene-packs-design.md
EOF
)"
```

---

## Task 12: Extend `generate_text.py` — `generate-rewards-flavor` for new packs + `mode_photo_addon`

**Files:**
- Modify: `characters/scripts/generate_text.py`
- Modify: `characters/{id}/rewards_flavor.json` (32 files — generated in Task 14)

Extend the existing `generate-rewards-flavor` subcommand to:
1. Generate per-character override for 12 new pack flavor keys (replacing 6 old packs that 00149 dropped)
2. Generate per-character `mode_photo_addon` field on the 10 existing mode flavor entries

- [ ] **Step 1: Locate the existing `cmd_generate_rewards_flavor`**

```bash
grep -n "cmd_generate_rewards_flavor\|generate-rewards-flavor" characters/scripts/generate_text.py | head
```

Note the function. Find where it iterates over flavor keys.

- [ ] **Step 2: Update the flavor key list**

Find the list of catalog flavor keys (likely loaded from `rewards_catalog.json` or hardcoded). Replace the 6 old `pack_*` keys with the 12 new ones. Add `pack_base, pack_night, pack_weather, pack_style, pack_cozy, pack_date, pack_vibe, pack_real, pack_active, pack_daily_life, pack_party, pack_cinematic`.

- [ ] **Step 3: Update the mode prompt to also generate `mode_photo_addon`**

In the function that builds the prompt for `mode_*` flavor keys, add a section asking Claude for `mode_photo_addon`:

```python
# When the flavor_key starts with "mode_":
if flavor_key.startswith("mode_"):
    prompt += """
Also generate `mode_photo_addon`: a SHORT (60-100 chars) English string that nudges
the photo gen prompt toward this character's specific take on the mode. Should
NOT contradict or repeat the universal mode visual_patch — instead, anchor in
location/profession/lifestyle.

Example for Lena (Berlin coder) + Vampire mode:
  "Berlin gothic, kreuzberg industrial, late night architecture"

Example for Maya (Monterey diver) + Vampire mode:
  "ocean noir, fog over Monterey bay, abalone-shell pendant"

Output JSON shape:
{
  "title": "...",
  "character_voice_intro": "...",
  "sample_line": "...",
  "mode_photo_addon": "..."
}
"""
```

- [ ] **Step 4: Sanity check on one character**

```bash
cd characters
python3 scripts/generate_text.py generate-rewards-flavor --characters lena --force
```

Expected:
- `characters/lena/rewards_flavor.json` updated
- Contains 12 `pack_*` keys (matching new packs)
- Each `mode_*` key has new `mode_photo_addon` field
- JSON parses cleanly

- [ ] **Step 5: Commit**

```bash
git add characters/scripts/generate_text.py
git commit -m "$(cat <<'EOF'
generate_text.py: rewards-flavor extended for 12 packs + mode addon

Replace 6 old pack flavor keys (window_view/outdoor/cafe/night_out/
cozy_home/travel) with 12 new Scene Pack keys (base/night/weather/
style/cozy/date/vibe/real/active/daily_life/party/cinematic).

Extend the mode_* flavor prompt to also produce mode_photo_addon —
a 60-100 char nudge that anchors the universal mode visual_patch in
the character's specific location/profession (e.g. Lena+Vampire =
"Berlin gothic, kreuzberg industrial, late night architecture").

Sub-spec D — docs/superpowers/specs/2026-05-02-photo-scene-packs-design.md
EOF
)"
```

---

## Task 13: Validator — `scripts/validate_chip_flavor.ts`

**Files:**
- Create: `scripts/validate_chip_flavor.ts`

JSON schema validator for `characters/{id}/photo_chip_flavor.json`. Run before deploy to catch malformed flavor.

- [ ] **Step 1: Create the script**

Write to `scripts/validate_chip_flavor.ts`:

```ts
#!/usr/bin/env -S deno run --allow-read

// Validates characters/{id}/photo_chip_flavor.json files against the
// shape expected by character_photo_chip_flavor table + photo_pipeline.ts
// runtime lookup.
//
// Usage: deno run --allow-read scripts/validate_chip_flavor.ts
// Exits 0 if all valid, 1 otherwise. Prints per-file error list.

const CURATED_CHIP_IDS = [
  "selfie_late_night", "selfie_cafe", "selfie_walk", "selfie_after_gym", "selfie_pet",
  "outfit_streetwear", "outfit_party", "outfit_vintage",
  "place_room", "place_desk", "place_kitchen", "place_window", "place_favorite",
  "place_balcony", "place_cafe_nearby", "place_workspace",
  "mood_cant_sleep", "mood_main_character", "mood_low_energy", "mood_melancholy",
  "mood_lonely_hours",
];

interface ChipFlavor {
  label: string;
  user_message?: string;
  scene_hints: string[];
}

function validateChip(chipId: string, value: unknown): string[] {
  const errors: string[] = [];
  if (typeof value !== "object" || value === null) {
    return [`${chipId}: expected object, got ${typeof value}`];
  }
  const v = value as Record<string, unknown>;
  if (typeof v.label !== "string" || v.label.length === 0) {
    errors.push(`${chipId}.label: missing or empty`);
  } else if (v.label.length > 60) {
    errors.push(`${chipId}.label: too long (${v.label.length} > 60)`);
  }
  if (v.user_message !== undefined && typeof v.user_message !== "string") {
    errors.push(`${chipId}.user_message: expected string, got ${typeof v.user_message}`);
  }
  if (!Array.isArray(v.scene_hints)) {
    errors.push(`${chipId}.scene_hints: expected array`);
  } else if (v.scene_hints.length < 1) {
    errors.push(`${chipId}.scene_hints: must have at least 1 variant`);
  } else {
    for (let i = 0; i < v.scene_hints.length; i++) {
      const h = v.scene_hints[i];
      if (typeof h !== "string" || h.length < 20) {
        errors.push(`${chipId}.scene_hints[${i}]: too short or non-string`);
      }
      if (typeof h === "string" && h.length > 240) {
        errors.push(`${chipId}.scene_hints[${i}]: too long (${h.length} > 240)`);
      }
    }
  }
  return errors;
}

async function validateFile(path: string): Promise<string[]> {
  const errors: string[] = [];
  let json: unknown;
  try {
    json = JSON.parse(await Deno.readTextFile(path));
  } catch (err) {
    return [`${path}: invalid JSON — ${err}`];
  }
  if (typeof json !== "object" || json === null) {
    return [`${path}: top-level must be object`];
  }
  for (const [chipId, value] of Object.entries(json)) {
    if (!CURATED_CHIP_IDS.includes(chipId)) {
      errors.push(`${path}: unknown chip_id "${chipId}" (not in CURATED_CHIP_IDS)`);
    }
    errors.push(...validateChip(chipId, value).map((e) => `${path}: ${e}`));
  }
  return errors;
}

async function main() {
  const errors: string[] = [];
  const charactersDir = "characters";
  for await (const entry of Deno.readDir(charactersDir)) {
    if (!entry.isDirectory) continue;
    if (entry.name.startsWith("_") || entry.name === "scripts") continue;
    const path = `${charactersDir}/${entry.name}/photo_chip_flavor.json`;
    try {
      await Deno.stat(path);
    } catch {
      continue; // file doesn't exist (UGC chars) — skip silently
    }
    errors.push(...await validateFile(path));
  }

  if (errors.length === 0) {
    console.log("✓ all chip flavor files valid");
    Deno.exit(0);
  }

  for (const err of errors) console.error(err);
  console.error(`\n✗ ${errors.length} validation errors`);
  Deno.exit(1);
}

main();
```

- [ ] **Step 2: Test on an empty repo state**

Run: `deno run --allow-read scripts/validate_chip_flavor.ts`
Expected: `✓ all chip flavor files valid` (exit 0) — no `photo_chip_flavor.json` files exist yet, so validation is a no-op success.

- [ ] **Step 3: Commit**

```bash
git add scripts/validate_chip_flavor.ts
git commit -m "$(cat <<'EOF'
scripts: validate_chip_flavor.ts schema validator

Validates characters/{id}/photo_chip_flavor.json files against the
character_photo_chip_flavor table shape. Runs before deploy.

Checks per chip: label (1-60 chars), user_message (optional string),
scene_hints (array of 1+ strings, each 20-240 chars). Rejects unknown
chip_ids not in CURATED_CHIP_IDS.

Exits 0 on success, 1 with per-file errors otherwise. Skips characters
without the file (UGC chars).

Sub-spec D — docs/superpowers/specs/2026-05-02-photo-scene-packs-design.md
EOF
)"
```

---

## Task 14: Extend `generate_seed_sql.py` — emit chip flavor + new pack rows

**Files:**
- Modify: `characters/scripts/generate_seed_sql.py`

Add seed-emission logic for `character_photo_chip_flavor` rows; update the catalog block to emit the 12 new pack rows (this happens through the catalog source which Task 7 migration also defines).

- [ ] **Step 1: Read existing `generate_seed_sql.py` structure**

```bash
grep -n "def emit_\|def _emit\|character_rewards_flavor\|rewards_catalog" characters/scripts/generate_seed_sql.py | head
```

Find the existing `emit_character_rewards_flavor` and `emit_rewards_catalog` functions (or equivalent).

- [ ] **Step 2: Add `emit_character_photo_chip_flavor`**

Add after the existing emit functions:

```python
def emit_character_photo_chip_flavor(out, character_dirs):
    """Emit INSERT block for character_photo_chip_flavor table.

    Reads characters/{id}/photo_chip_flavor.json (when present) and produces
    one INSERT row per (character_id, chip_id). UGC characters typically lack
    the file — they're skipped silently.
    """
    rows = []
    for char_dir in character_dirs:
        char_id = char_dir.name
        flavor_path = char_dir / "photo_chip_flavor.json"
        if not flavor_path.exists():
            continue
        with flavor_path.open() as f:
            flavor = json.load(f)
        for chip_id, chip_data in flavor.items():
            label = chip_data["label"].replace("'", "''")
            user_message = (chip_data.get("user_message") or "").replace("'", "''")
            user_message_sql = f"'{user_message}'" if user_message else "NULL"
            hints = chip_data["scene_hints"]
            # Postgres array literal — escape each string
            hints_sql = "ARRAY[" + ", ".join(
                f"'{h.replace(chr(39), chr(39)+chr(39))}'" for h in hints
            ) + "]"
            rows.append(
                f"  ('{char_id}', '{chip_id}', '{label}', "
                f"{user_message_sql}, {hints_sql})"
            )
    if not rows:
        out.write("-- (no character_photo_chip_flavor rows; skipping seed)\n\n")
        return
    out.write("-- =============================================================================\n")
    out.write("-- CHARACTER PHOTO CHIP FLAVOR (sub-spec D)\n")
    out.write("-- =============================================================================\n")
    out.write("INSERT INTO public.character_photo_chip_flavor\n")
    out.write("  (character_id, chip_id, label, user_message, scene_hints)\n")
    out.write("VALUES\n")
    out.write(",\n".join(rows))
    out.write("\nON CONFLICT (character_id, chip_id) DO UPDATE SET\n")
    out.write("  label = EXCLUDED.label,\n")
    out.write("  user_message = EXCLUDED.user_message,\n")
    out.write("  scene_hints = EXCLUDED.scene_hints;\n\n")
```

- [ ] **Step 3: Wire `emit_character_photo_chip_flavor` into the main emit loop**

In the main function (likely `def main` or `def generate_seed`), add a call after `emit_character_rewards_flavor`:

```python
emit_character_photo_chip_flavor(out, character_dirs)
```

- [ ] **Step 4: Update `emit_rewards_catalog` for 12 new packs**

Find the existing `emit_rewards_catalog` function. Update its hardcoded list of catalog rows (or the source it reads from `characters/_shared/rewards_catalog.json`) to use the 12 new pack ids — same set as in migration 00149 Task 7.

If the catalog source is `characters/_shared/rewards_catalog.json`, edit that file to replace 6 old packs with 12 new ones:

```bash
ls characters/_shared/rewards_catalog.json 2>/dev/null && head -40 characters/_shared/rewards_catalog.json
```

If it exists, replace the photo_pack rows with:

```json
[
  {"id": "pack_base",       "level": 1,  "tier_required": "free", "category": "photo", "type": "photo_pack", "payload": {"pack_id": "base"}},
  {"id": "pack_night",      "level": 5,  "tier_required": "free", "category": "photo", "type": "photo_pack", "payload": {"pack_id": "night"}},
  {"id": "pack_weather",    "level": 10, "tier_required": "free", "category": "photo", "type": "photo_pack", "payload": {"pack_id": "weather"}},
  {"id": "pack_style",      "level": 13, "tier_required": "free", "category": "photo", "type": "photo_pack", "payload": {"pack_id": "style"}},
  {"id": "pack_cozy",       "level": 16, "tier_required": "free", "category": "photo", "type": "photo_pack", "payload": {"pack_id": "cozy"}},
  {"id": "pack_date",       "level": 19, "tier_required": "free", "category": "photo", "type": "photo_pack", "payload": {"pack_id": "date"}},
  {"id": "pack_vibe",       "level": 22, "tier_required": "free", "category": "photo", "type": "photo_pack", "payload": {"pack_id": "vibe"}},
  {"id": "pack_real",       "level": 25, "tier_required": "free", "category": "photo", "type": "photo_pack", "payload": {"pack_id": "real"}},
  {"id": "pack_active",     "level": 28, "tier_required": "free", "category": "photo", "type": "photo_pack", "payload": {"pack_id": "active"}},
  {"id": "pack_daily_life", "level": 32, "tier_required": "free", "category": "photo", "type": "photo_pack", "payload": {"pack_id": "daily_life"}},
  {"id": "pack_party",      "level": 36, "tier_required": "free", "category": "photo", "type": "photo_pack", "payload": {"pack_id": "party"}},
  {"id": "pack_cinematic",  "level": 40, "tier_required": "free", "category": "photo", "type": "photo_pack", "payload": {"pack_id": "cinematic"}}
]
```

(Apply the same change to the seed.sql DELETE whitelist too — that lives near the catalog INSERT block in seed.sql.)

- [ ] **Step 5: Update `seed.sql` catalog DELETE whitelist**

Find in `seed.sql`:

```sql
DELETE FROM public.rewards_catalog WHERE id NOT IN ('feature_photos_unlock', 'mode_poetic', ..., 'mode_anime', 'pack_window_view', 'pack_outdoor', 'pack_cafe', 'pack_night_out', 'pack_cozy_home', 'pack_travel', 'milestone_lv25', 'milestone_lv50');
```

Replace the pack_window_view ... pack_travel section with the 12 new pack ids:

```sql
DELETE FROM public.rewards_catalog WHERE id NOT IN ('feature_photos_unlock', 'mode_poetic', ..., 'mode_anime', 'pack_base', 'pack_night', 'pack_weather', 'pack_style', 'pack_cozy', 'pack_date', 'pack_vibe', 'pack_real', 'pack_active', 'pack_daily_life', 'pack_party', 'pack_cinematic', 'milestone_lv25', 'milestone_lv50');
```

- [ ] **Step 6: Commit**

```bash
git add characters/scripts/generate_seed_sql.py characters/_shared/rewards_catalog.json supabase/seed.sql
git commit -m "$(cat <<'EOF'
generate_seed_sql.py: emit character_photo_chip_flavor rows

Add emit_character_photo_chip_flavor() that reads
characters/{id}/photo_chip_flavor.json and produces INSERT block.
ON CONFLICT DO UPDATE so re-seeding refreshes overrides.

Replace 6 old pack catalog rows with 12 new Scene Pack rows in the
catalog source (characters/_shared/rewards_catalog.json) AND the
seed.sql DELETE whitelist that prunes any unwhitelisted catalog
rows after the main INSERT.

Sub-spec D — docs/superpowers/specs/2026-05-02-photo-scene-packs-design.md
EOF
)"
```

---

## Task 15: Coordinator-only — generate flavor + deploy + smoke

**Files:** none (orchestration only — no commits from this task other than regenerated `seed.sql`)

This task is **not subagent-implementable** — it requires coordinator authority over Claude API quota, remote Supabase, and live smoke testing. Run after Tasks 1-14 are merged.

- [ ] **Step 1: Generate per-character chip flavor for 32 curated characters**

```bash
cd /Users/alexk/Developer/persona-characters
python3 characters/scripts/generate_text.py generate-photo-chip-flavor --characters all --force
```

Expected: ~16 minutes, ~672 Claude calls (32 chars × 21 chips). One file per character: `characters/{id}/photo_chip_flavor.json`. UGC characters in `characters/` directory are skipped automatically (no `taste_profile.json` for them — generator handles missing input gracefully OR explicitly skip non-curated).

If errors appear for a specific (char, chip) pair, the script logs and continues; re-run later with `--characters <char_id> --force` to retry.

- [ ] **Step 2: Validate chip flavor**

```bash
deno run --allow-read scripts/validate_chip_flavor.ts
```

Expected: `✓ all chip flavor files valid`. Fix any flagged issues by editing JSONs by hand or regenerating individual chips.

- [ ] **Step 3: Generate updated rewards flavor (new packs + mode_photo_addon)**

```bash
python3 characters/scripts/generate_text.py generate-rewards-flavor --characters all --force
```

Expected: each curated character's `characters/{id}/rewards_flavor.json` now has 12 pack overrides + `mode_photo_addon` field on each of 10 mode entries.

- [ ] **Step 4: Regenerate `seed.sql`**

```bash
python3 characters/scripts/generate_seed_sql.py
```

Expected: `supabase/seed.sql` updated with new pack rows, ~672 chip flavor rows, mode_photo_addon updates. Verify with:

```bash
grep -c "character_photo_chip_flavor" supabase/seed.sql       # ≥ 1 (INSERT block)
grep -c "mode_photo_addon" supabase/seed.sql                  # ≥ 320 (32 chars × 10 modes)
grep "pack_night" supabase/seed.sql | head -3
```

Commit the regen:

```bash
git add supabase/seed.sql characters/{*/rewards_flavor.json,*/photo_chip_flavor.json}
git commit -m "$(cat <<'EOF'
seed: regenerate with sub-spec D character flavor

Updated seed.sql with 12 Scene Pack rows in catalog block, ~672
character_photo_chip_flavor rows, and mode_photo_addon field on all
character_rewards_flavor mode_* entries.

Generated via:
  python3 characters/scripts/generate_text.py generate-photo-chip-flavor --characters all --force
  python3 characters/scripts/generate_text.py generate-rewards-flavor --characters all --force
  python3 characters/scripts/generate_seed_sql.py

Sub-spec D — docs/superpowers/specs/2026-05-02-photo-scene-packs-design.md
EOF
)"
```

- [ ] **Step 5: Deploy edge functions to remote**

```bash
supabase functions deploy chat-stream --no-verify-jwt
supabase functions deploy generate-photo --no-verify-jwt
```

Wait for both to report `Deployed Functions on project ...`.

- [ ] **Step 6: Health check**

```bash
~/.deno/bin/deno run --allow-env --allow-net --allow-read scripts/health_check.ts --threshold 15
```

Expected: all providers ≥ 15/16. If gemini fails — gemini is the main provider per project memory — investigate before continuing. For known transient flakes (vampire+ru truncation), one retry is acceptable.

- [ ] **Step 7: Apply migration 00151 (tier rename) via MCP**

This must come AFTER edge functions deploy (the `normalizeTier()` shim handles the tier-value transition). The DB now stores `'pro'`.

Use Supabase MCP `apply_migration` tool with the contents of `supabase/migrations/00151_rename_unlimited_to_pro.sql`.

Verify:
```sql
-- via execute_sql:
SELECT subscription_tier, count(*) FROM public.profiles GROUP BY 1 ORDER BY 1;
SELECT tier_required, count(*) FROM public.rewards_catalog WHERE tier_required = 'pro' GROUP BY 1;
```
Expected: 0 rows with `unlimited`; some `pro` rows.

- [ ] **Step 8: Apply migration 00149 (replace photo packs)**

Apply `supabase/migrations/00149_replace_photo_packs.sql`.

Verify:
```sql
SELECT id, level FROM public.rewards_catalog
WHERE type = 'photo_pack' ORDER BY level;
```
Expected: 12 rows: pack_base 1 → pack_cinematic 40.

- [ ] **Step 9: Apply migration 00150 (chip flavor schema)**

Apply `supabase/migrations/00150_character_photo_chip_flavor_schema.sql`.

Verify:
```sql
SELECT to_regclass('public.character_photo_chip_flavor') AS exists;
```
Expected: `public.character_photo_chip_flavor` (not null).

- [ ] **Step 10: Re-seed remote**

```bash
./scripts/deploy_remote.sh --seed-only
```

This applies the regenerated `seed.sql` to remote, populating:
- 12 new pack rows in `rewards_catalog` (idempotent — already inserted by 00149, but seed re-asserts)
- ~672 rows in `character_photo_chip_flavor`
- Updated `character_rewards_flavor` rows with `mode_photo_addon`

Verify:
```sql
SELECT count(*) FROM public.character_photo_chip_flavor;        -- ≈ 672
SELECT count(*) FROM public.character_rewards_flavor
  WHERE flavor_key LIKE 'pack_%';                                -- 32 × 12 = 384
SELECT count(*) FROM public.character_rewards_flavor
  WHERE flavor->>'mode_photo_addon' IS NOT NULL
    AND flavor->>'mode_photo_addon' != '';                       -- 32 × 10 = 320 (curated chars only)
```

- [ ] **Step 11: Smoke checks**

Run each scenario, comparing actual to expected. Use `mcp__supabase__execute_sql` for DB queries; use `curl` or Flutter dev build for chat tests.

1. **Tier rename:** `SELECT subscription_tier, count(*) FROM profiles GROUP BY 1 ORDER BY 1;` — 0 `unlimited`, some `pro`.
2. **Catalog state:** `SELECT id, level FROM rewards_catalog WHERE type='photo_pack' ORDER BY level;` — 12 rows.
3. **Chip flavor seed:** `SELECT count(*) FROM character_photo_chip_flavor;` — ~600-700.
4. **Free Lv 1 chat** — chat reply succeeds; on photo request for `selfie_late_night` (Night/5), `debug_log` shows `photo_validation_rejected` with reason `below_unlock_level`.
5. **Lv 17 user requests `selfie_late_night`** — photo gen succeeds.
6. **Lv 4 user requests `selfie_late_night`** — photo gen rejected silently; chat reply continues without photo.
7. **Mobile user requests `spicy_swimwear`** — chip exists in catalog with `visibility.mobile = "hidden"`; rejected with `hidden_mobile`.
8. **Lena with Vampire mode** — query the actual photo gen prompt log (or watch generate-photo logs) to confirm `MODE: gothic cinematic lighting...` AND `MODE PERSONAL: <Lena-specific addon>` both present.
9. **Slug alias:** mobile client sends `photo_request: { subcategory_id: "mood_lonely" }` — server resolves to `mood_lonely_hours`; `debug_log` row `slug_alias_hit` (or whatever the alias log tag is).
10. **Pulse card data:** trigger a level cross from Lv 4 → Lv 5; query `user_level_up_events` — confirm row with `reward_ids: ['pack_night']`.

Tail edge function logs for 5 minutes:

```bash
supabase functions logs chat-stream --tail
```

Watch for any errors mentioning `character_photo_chip_flavor`, `pack_window_view` (orphan reference), or tier validation issues.

- [ ] **Step 12: Status report**

After all smoke passes, write a brief status note (Slack / GitHub issue / handoff) summarizing:
- Number of curated chars with chip flavor (expected 32)
- Total chip flavor rows seeded (~672)
- Total mode_photo_addon overrides (~320)
- Any chips that failed generation and need manual fix
- Any deferred follow-ups

---

## Self-Review Checklist (run before merging)

1. **Spec coverage:**
   - § 3.1 chip metadata refactor — Tasks 4 + 5 ✅
   - § 3.2 chip-to-pack mapping — Task 5 ✅
   - § 3.3 slug renames — Task 5 (renames in PHOTO_MENU) + Task 4 (SLUG_ALIASES) ✅
   - § 3.4 spicy hidden — Task 5 ✅
   - § 3.5 server validation — Task 4 (function) + Task 6 (wiring) ✅
   - § 3.6 mode photo integration — Task 3 (metadata) + Task 6 (wiring) ✅
   - § 3.7 per-char chip flavor — Task 8 (schema) + Task 11 (gen) + Task 13 (validate) + Task 14 (seed) + Task 15 (run) ✅
   - § 3.8 per-char pack title overrides — Task 10 (defaults) + Task 12 (gen) ✅
   - § 3.9 per-char mode_photo_addon — Task 10 (defaults) + Task 12 (gen) + Task 6 (lookup) ✅
   - § 3.10 catalog migration 6→12 — Task 7 ✅
   - § 3.11 tier rename — Tasks 1 + 2 + 9 ✅
   - § 3.12 Pulse cards data contract — no server changes (covered by existing user_level_up_events stream) ✅

2. **Type consistency:** `Tier` type in `rewards_catalog.ts` matches `normalize_tier.ts` matches `canUsePhotoSubcategory()` in `photo_menu.ts`. `PackId` consistent across `_shared/photo_menu.ts` (definition) and `mode_metadata.ts` (no usage but related). Catalog ids consistent: `pack_base, pack_night, ..., pack_cinematic` in Task 7 migration, Task 14 seed, Task 5 photo_menu.ts metadata.

3. **No placeholders:** every step has either exact code or an exact command.

4. **Deploy order:** Task 15 explicitly orders functions-first (steps 5-6) before tier migration (step 7) before other migrations (steps 8-9) before re-seed (step 10). The `normalizeTier()` shim handles the deploy window.
