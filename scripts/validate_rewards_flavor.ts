#!/usr/bin/env -S deno run --allow-read
// Validates that every characters/<id>/rewards_flavor.json file
// (and the _shared/rewards_default_flavor.json fallback) matches
// the per-type schema implied by characters/_shared/rewards_catalog.json.
//
// Usage:
//   deno run --allow-read scripts/validate_rewards_flavor.ts

import { join } from "jsr:@std/path@1";

const ROOT = new URL("../", import.meta.url).pathname.replace(/\/$/, "");
const CATALOG_PATH = join(ROOT, "characters/_shared/rewards_catalog.json");
const DEFAULT_FLAVOR_PATH = join(ROOT, "characters/_shared/rewards_default_flavor.json");
const CHARACTERS_DIR = join(ROOT, "characters");

interface CatalogRow {
  id: string;
  type: string;
  flavor_key: string;
}

const REQUIRED_FIELDS: Record<string, string[]> = {
  mode_unlock: ["title", "character_voice_intro", "sample_line"],
  photo_pack: ["title", "character_desc", "scene_hint"],
  milestone_credits: ["title", "character_voice_intro"],
  feature_unlock: ["title", "character_voice_intro"],
};

function loadJson(path: string): unknown {
  const text = Deno.readTextFileSync(path);
  return JSON.parse(text);
}

function validateFlavorFile(
  path: string,
  flavor: Record<string, Record<string, string>>,
  catalog: CatalogRow[],
  isDefault: boolean,
): string[] {
  const errors: string[] = [];
  const catalogByKey = new Map(catalog.map(r => [r.flavor_key, r]));

  for (const [flavor_key, fields] of Object.entries(flavor)) {
    const row = catalogByKey.get(flavor_key);
    if (!row) {
      errors.push(`${path}: flavor_key '${flavor_key}' not in catalog`);
      continue;
    }
    const required = REQUIRED_FIELDS[row.type] ?? [];
    for (const f of required) {
      if (typeof fields[f] !== "string" || fields[f].length === 0) {
        errors.push(`${path}: '${flavor_key}' missing required field '${f}' (type: ${row.type})`);
      }
    }
  }

  if (isDefault) {
    // Default must cover every catalog flavor_key.
    for (const row of catalog) {
      if (!flavor[row.flavor_key]) {
        errors.push(`${path}: default missing flavor_key '${row.flavor_key}'`);
      }
    }
  }

  return errors;
}

function listCharacterDirs(): string[] {
  const ids: string[] = [];
  for (const entry of Deno.readDirSync(CHARACTERS_DIR)) {
    if (!entry.isDirectory) continue;
    if (entry.name.startsWith("_") || entry.name === "scripts") continue;
    const flavorPath = join(CHARACTERS_DIR, entry.name, "rewards_flavor.json");
    try {
      Deno.statSync(flavorPath);
      ids.push(entry.name);
    } catch {
      // No flavor file yet — that's OK, default fallback covers it.
    }
  }
  return ids;
}

const catalog = loadJson(CATALOG_PATH) as CatalogRow[];
const allErrors: string[] = [];

// Default flavor must cover everything.
const defaultFlavor = loadJson(DEFAULT_FLAVOR_PATH) as Record<string, Record<string, string>>;
allErrors.push(...validateFlavorFile(DEFAULT_FLAVOR_PATH, defaultFlavor, catalog, true));

// Per-character flavor (where present) must match schema.
for (const id of listCharacterDirs()) {
  const path = join(CHARACTERS_DIR, id, "rewards_flavor.json");
  const flavor = loadJson(path) as Record<string, Record<string, string>>;
  allErrors.push(...validateFlavorFile(path, flavor, catalog, false));
}

if (allErrors.length > 0) {
  console.error(`Found ${allErrors.length} validation errors:`);
  for (const err of allErrors) console.error(`  - ${err}`);
  Deno.exit(1);
}

console.log(`OK: validated ${1 + listCharacterDirs().length} flavor files against ${catalog.length}-row catalog.`);
