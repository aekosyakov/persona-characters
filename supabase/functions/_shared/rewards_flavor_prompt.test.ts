// Deno tests for the rewards-flavor prompt builder + parser/validator.
// Run: deno test --allow-env supabase/functions/_shared/rewards_flavor_prompt.test.ts

import { assertEquals, assertStringIncludes, assertThrows } from "jsr:@std/assert@1";
import {
  buildFlavorPrompt,
  parseFlavorJson,
  relevantFlavorKeys,
  validateFlavorResult,
  type FlavorCharacterContext,
} from "./rewards_flavor_prompt.ts";

const SAMPLE_CHARACTER: FlavorCharacterContext = {
  name: "Mariam",
  bio_short: "Tehran-born painter living in Berlin's old factory district.",
  persona: "Quietly intense; speaks in small images.",
  voice_samples: ["the canvas tells me when it's done.", "i made tea — want some?"],
  personality_type: "supportive",
};

// ---------------------------------------------------------------------------
// buildFlavorPrompt
// ---------------------------------------------------------------------------

Deno.test("buildFlavorPrompt: includes character name + persona + flavor keys", () => {
  const prompt = buildFlavorPrompt(SAMPLE_CHARACTER, ["pack_date", "mode_poetic"]);
  assertStringIncludes(prompt, "Mariam");
  assertStringIncludes(prompt, "Tehran-born");
  assertStringIncludes(prompt, "supportive");
  assertStringIncludes(prompt, "  - pack_date");
  assertStringIncludes(prompt, "  - mode_poetic");
});

Deno.test("buildFlavorPrompt: omits empty optional persona fields", () => {
  const lean: FlavorCharacterContext = {
    name: "X",
    personality_type: "mysterious",
  };
  const prompt = buildFlavorPrompt(lean, ["pack_base"]);
  assertStringIncludes(prompt, "Character name: X");
  // No "Bio:" line when bio_short isn't set.
  assertEquals(prompt.includes("Bio:"), false);
  assertEquals(prompt.includes("Voice samples"), false);
});

Deno.test("buildFlavorPrompt: throws on empty keys", () => {
  assertThrows(
    () => buildFlavorPrompt(SAMPLE_CHARACTER, []),
    Error,
    "empty flavorKeys",
  );
});

// ---------------------------------------------------------------------------
// parseFlavorJson
// ---------------------------------------------------------------------------

Deno.test("parseFlavorJson: parses plain JSON object", () => {
  const out = parseFlavorJson('{"pack_base": {"character_desc": "x"}}');
  assertEquals((out as Record<string, unknown>).pack_base !== undefined, true);
});

Deno.test("parseFlavorJson: strips ```json fences", () => {
  const out = parseFlavorJson('```json\n{"a": 1}\n```');
  assertEquals((out as Record<string, number>).a, 1);
});

Deno.test("parseFlavorJson: tolerates leading prose", () => {
  const out = parseFlavorJson('Here is your JSON:\n{"a": 1}\nThanks!');
  assertEquals((out as Record<string, number>).a, 1);
});

Deno.test("parseFlavorJson: throws on no brace", () => {
  assertThrows(() => parseFlavorJson("nothing here"), Error, "no JSON object");
});

Deno.test("parseFlavorJson: throws on empty input", () => {
  assertThrows(() => parseFlavorJson(""), Error, "empty input");
});

// ---------------------------------------------------------------------------
// validateFlavorResult
// ---------------------------------------------------------------------------

Deno.test("validateFlavorResult: keeps a valid pack entry", () => {
  const { result, warnings } = validateFlavorResult(
    {
      pack_date: {
        character_desc: "I love getting ready slowly.",
        scene_hint: "warm dusk light, mirror, dressed up",
      },
    },
    ["pack_date"],
  );
  assertEquals(Object.keys(result), ["pack_date"]);
  assertEquals(warnings.length, 0);
});

Deno.test("validateFlavorResult: keeps a valid mode entry", () => {
  const { result, warnings } = validateFlavorResult(
    {
      mode_poetic: {
        character_voice_intro: "Some nights demand longer sentences.",
        sample_line: "the olive trees are still waiting.",
        mode_photo_addon: "soft window light, leather notebook open",
      },
    },
    ["mode_poetic"],
  );
  assertEquals(Object.keys(result), ["mode_poetic"]);
  assertEquals(warnings.length, 0);
});

Deno.test("validateFlavorResult: drops pack entry missing character_desc, warns", () => {
  const { result, warnings } = validateFlavorResult(
    {
      pack_date: { scene_hint: "warm light" },
    },
    ["pack_date"],
  );
  assertEquals(Object.keys(result).length, 0);
  // Two warnings: missing field + missing in response.
  assertEquals(warnings.some((w) => w.includes("missing character_desc")), true);
  assertEquals(warnings.some((w) => w.includes("missing in response")), true);
});

Deno.test("validateFlavorResult: drops mode entry missing sample_line, warns", () => {
  const { result, warnings } = validateFlavorResult(
    {
      mode_poetic: {
        character_voice_intro: "x",
        mode_photo_addon: "y",
      },
    },
    ["mode_poetic"],
  );
  assertEquals(Object.keys(result).length, 0);
  assertEquals(warnings.some((w) => w.includes("missing sample_line")), true);
});

Deno.test("validateFlavorResult: drops unexpected keys, keeps valid ones", () => {
  const { result, warnings } = validateFlavorResult(
    {
      pack_base: { character_desc: "a", scene_hint: "b" },
      pack_unknown: { character_desc: "c", scene_hint: "d" },
    },
    ["pack_base"],
  );
  assertEquals(Object.keys(result), ["pack_base"]);
  assertEquals(warnings.some((w) => w.includes("unexpected key dropped: pack_unknown")), true);
});

Deno.test("validateFlavorResult: rejects array root", () => {
  const { result, warnings } = validateFlavorResult([], ["pack_base"]);
  assertEquals(Object.keys(result).length, 0);
  assertEquals(warnings[0], "response is not a JSON object — discarded");
});

Deno.test("validateFlavorResult: keeps optional title field", () => {
  const { result } = validateFlavorResult(
    {
      pack_date: {
        title: "Date Night Pack",
        character_desc: "x",
        scene_hint: "y",
      },
    },
    ["pack_date"],
  );
  const entry = result.pack_date as { title?: string };
  assertEquals(entry.title, "Date Night Pack");
});

// ---------------------------------------------------------------------------
// relevantFlavorKeys
// ---------------------------------------------------------------------------

Deno.test("relevantFlavorKeys: keeps pack_/mode_, drops the rest", () => {
  const out = relevantFlavorKeys([
    "pack_base",
    "pack_date",
    "mode_poetic",
    "milestone_lv25",
    "ritual_daily_look",
    "feature_photos_unlock",
  ]);
  assertEquals(out, ["pack_base", "pack_date", "mode_poetic"]);
});
