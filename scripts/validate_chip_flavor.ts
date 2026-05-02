#!/usr/bin/env -S deno run --allow-read

// Validates characters/{id}/photo_chip_flavor.json files against the
// shape expected by character_photo_chip_flavor table + photo_pipeline.ts
// runtime lookup.
//
// Usage: deno run --allow-read scripts/validate_chip_flavor.ts
// Exits 0 if all valid, 1 otherwise. Prints per-file error list.

// KEEP IN SYNC with characters/scripts/generate_text.py:CURATED_PHOTO_CHIPS.
// If you add/rename a chip, update both lists in the same commit.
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
