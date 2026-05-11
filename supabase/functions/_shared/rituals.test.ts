// Deno tests for rituals.ts unlock_level resolution.
// Run: deno test --no-check --allow-read supabase/functions/_shared/rituals.test.ts
//
// These tests pin the contract that ritual unlock levels live in the
// progression JSONs (single source of truth) and that `rituals.ts`
// merely projects them into the RITUAL_DEFINITIONS table consumed by
// the cron and the rituals edge function.
//
// If anyone moves a ritual to a new level by editing JSON, these
// assertions should keep passing — that's the whole point of the
// refactor. If anyone re-adds a hardcoded number to rituals.ts that
// disagrees with JSON, these would fail.

import { assertEquals } from "jsr:@std/assert@1";
import { RITUAL_DEFINITIONS, type RitualId } from "./rituals.ts";
import {
  getProgressionCatalog,
  getRitualUnlockLevel,
} from "./progression/index.ts";

Deno.test("RITUAL_DEFINITIONS: JSON-backed rituals derive unlock_level from progression catalog", () => {
  const jsonBacked: RitualId[] = [
    "weekly_playlist",
    "friday_watchlist",
    "city_radar",
  ];
  for (const id of jsonBacked) {
    const fromJson = getRitualUnlockLevel("supportive", id);
    assertEquals(
      RITUAL_DEFINITIONS[id].unlock_level,
      fromJson,
      `RITUAL_DEFINITIONS.${id}.unlock_level should equal supportive JSON value`,
    );
  }
});

Deno.test("RITUAL_DEFINITIONS: daily_look keeps fallback level (no JSON entry expected)", () => {
  // daily_look is default-enabled at level 3 and has no celebratory
  // ritual_unlock reward — it lives only in the fallback table.
  assertEquals(RITUAL_DEFINITIONS.daily_look.unlock_level, 3);
  // Sanity: the JSON really does NOT carry a daily_look reward.
  const supportive = getProgressionCatalog("supportive");
  const exists = supportive.rewards.some(
    (r) =>
      r.type === "ritual_unlock" &&
      (r.payload as { ritual_id?: string }).ritual_id === "daily_look",
  );
  assertEquals(exists, false, "daily_look should not appear in supportive JSON");
});

Deno.test("RITUAL_DEFINITIONS: every entry has unlock_level as a finite positive int", () => {
  for (const id of Object.keys(RITUAL_DEFINITIONS) as RitualId[]) {
    const lvl = RITUAL_DEFINITIONS[id].unlock_level;
    assertEquals(
      Number.isInteger(lvl) && lvl > 0,
      true,
      `RITUAL_DEFINITIONS.${id}.unlock_level should be a positive integer (got ${lvl})`,
    );
  }
});
