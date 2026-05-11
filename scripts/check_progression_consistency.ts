#!/usr/bin/env -S deno run --allow-read
// Pre-commit / CI guard for the progression JSONs.
//
// Asserts:
//   1. Every `packs[].id` has a backing `rewards[type=photo_pack,
//      payload.pack_id=id]` row.
//   2. Every `modes[].id` has a backing `rewards[type=mode_unlock,
//      payload.mode_id=id]` row.
//   3. Every `rewards[type=ritual_unlock]` payload.ritual_id is one of
//      the known RitualId values (kept inline to avoid runtime imports
//      from the edge function tree).
//   4. The same ritual_id has the same level across all 4 personalities.
//   5. `packs[]` and `modes[]` entries do NOT carry a denormalised
//      `level` field — level is derived from rewards at runtime.
//
// Exits 1 on any violation with a human-readable diff, 0 when clean.
//
// Usage:
//   deno run --allow-read scripts/check_progression_consistency.ts
//
// Wire as a git pre-commit hook to catch JSON drift before it lands:
//
//   cat > .git/hooks/pre-commit <<'SH'
//   #!/usr/bin/env bash
//   set -e
//   if git diff --cached --name-only | grep -q '^supabase/functions/_shared/progression/'; then
//     deno run --allow-read scripts/check_progression_consistency.ts
//   fi
//   SH
//   chmod +x .git/hooks/pre-commit

import { join } from "jsr:@std/path@1";

const ROOT = new URL("../", import.meta.url).pathname.replace(/\/$/, "");
const DIR = join(ROOT, "supabase/functions/_shared/progression");
const PERSONALITIES = ["supportive", "mysterious", "intellectual", "provocative"] as const;

// Mirror of RitualId in `_shared/rituals.ts`. Kept inline because this
// script runs outside the edge function bundle.
const KNOWN_RITUAL_IDS = new Set([
  "daily_look",
  "weekly_playlist",
  "friday_watchlist",
  "city_radar",
]);

interface Reward {
  id: string;
  type: string;
  level: number;
  payload: Record<string, unknown>;
}

interface Catalog {
  personality_type: string;
  rewards: Reward[];
  packs: Array<Record<string, unknown> & { id: string }>;
  modes: Array<Record<string, unknown> & { id: string }>;
}

function loadCatalog(name: string): Catalog {
  const path = join(DIR, `${name}.json`);
  return JSON.parse(Deno.readTextFileSync(path)) as Catalog;
}

const errors: string[] = [];

function check(condition: boolean, msg: string): void {
  if (!condition) errors.push(msg);
}

// ─── per-personality checks ────────────────────────────────────────────────

const catalogs = PERSONALITIES.map((p) => loadCatalog(p));

for (const cat of catalogs) {
  const personality = cat.personality_type;

  const packLevels = new Map<string, number>();
  const modeLevels = new Map<string, number>();
  for (const r of cat.rewards) {
    if (r.type === "photo_pack") {
      const id = (r.payload as { pack_id?: string }).pack_id;
      if (id) packLevels.set(id, r.level);
    } else if (r.type === "mode_unlock") {
      const id = (r.payload as { mode_id?: string }).mode_id;
      if (id) modeLevels.set(id, r.level);
    } else if (r.type === "ritual_unlock") {
      const id = (r.payload as { ritual_id?: string }).ritual_id;
      check(
        id !== undefined && KNOWN_RITUAL_IDS.has(id),
        `[${personality}] reward ${r.id}: ritual_unlock payload.ritual_id "${id}" is not a known RitualId`,
      );
    }
  }

  for (const p of cat.packs) {
    check(
      packLevels.has(p.id),
      `[${personality}] packs[].id "${p.id}" has no photo_pack reward`,
    );
    check(
      !("level" in p),
      `[${personality}] packs[].id "${p.id}" carries a redundant "level" field — level should live only on rewards[]`,
    );
  }

  for (const m of cat.modes) {
    check(
      modeLevels.has(m.id),
      `[${personality}] modes[].id "${m.id}" has no mode_unlock reward`,
    );
    check(
      !("level" in m),
      `[${personality}] modes[].id "${m.id}" carries a redundant "level" field — level should live only on rewards[]`,
    );
  }
}

// ─── cross-personality ritual consistency ──────────────────────────────────

const ritualLevels = new Map<string, Map<string, number>>();
for (const cat of catalogs) {
  for (const r of cat.rewards) {
    if (r.type !== "ritual_unlock") continue;
    const id = (r.payload as { ritual_id?: string }).ritual_id;
    if (!id) continue;
    const inner = ritualLevels.get(id) ?? new Map<string, number>();
    inner.set(cat.personality_type, r.level);
    ritualLevels.set(id, inner);
  }
}

for (const [ritualId, byPersonality] of ritualLevels) {
  const distinct = new Set(byPersonality.values());
  check(
    distinct.size === 1,
    `ritual "${ritualId}" has different unlock levels across personalities: ${
      JSON.stringify([...byPersonality])
    }`,
  );
  check(
    byPersonality.size === PERSONALITIES.length,
    `ritual "${ritualId}" missing in some personalities: ${
      JSON.stringify([...byPersonality.keys()])
    }`,
  );
}

// ─── reporting ─────────────────────────────────────────────────────────────

if (errors.length > 0) {
  console.error("Progression catalog consistency check FAILED:");
  for (const e of errors) console.error(`  • ${e}`);
  console.error(`\n${errors.length} issue(s).`);
  Deno.exit(1);
}

console.log("Progression catalog consistency check: OK");
console.log(`  ${PERSONALITIES.length} personalities`);
console.log(
  `  ${catalogs.reduce((n, c) => n + c.rewards.length, 0)} rewards`,
);
console.log(
  `  ${catalogs.reduce((n, c) => n + c.packs.length, 0)} packs, ${
    catalogs.reduce((n, c) => n + c.modes.length, 0)
  } modes`,
);
console.log(`  ${ritualLevels.size} ritual_unlock ids`);
