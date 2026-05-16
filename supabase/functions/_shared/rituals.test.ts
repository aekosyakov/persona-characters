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

Deno.test("RITUAL_DEFINITIONS: all rituals resolve to fallback levels (no JSON ritual_unlock rows expected)", () => {
  // Only daily_look ships today; weekly_playlist / friday_watchlist /
  // city_radar are paused (shipped:false). Their `ritual_unlock` rows
  // were stripped from progression JSONs, so every ritual now sources
  // its unlock_level from RITUAL_LEVEL_FALLBACK in rituals.ts.
  const expectedFallback: Record<RitualId, number> = {
    daily_look: 3,
    weekly_playlist: 8,
    friday_watchlist: 15,
    city_radar: 21,
  };
  for (const id of Object.keys(expectedFallback) as RitualId[]) {
    assertEquals(
      RITUAL_DEFINITIONS[id].unlock_level,
      expectedFallback[id],
      `RITUAL_DEFINITIONS.${id}.unlock_level should equal hardcoded fallback`,
    );
    // Sanity: JSON catalogs really don't carry the ritual anymore.
    assertEquals(
      getRitualUnlockLevel("supportive", id),
      null,
      `${id} should not appear in supportive JSON ritual_unlock rows`,
    );
  }
  // Sanity guard: the personality JSON shouldn't carry any ritual_unlock
  // rows at all today.
  const supportive = getProgressionCatalog("supportive");
  const ritualRows = supportive.rewards.filter((r) => r.type === "ritual_unlock");
  assertEquals(
    ritualRows.length,
    0,
    "supportive JSON should have zero ritual_unlock rewards while rituals are paused",
  );
});

Deno.test("RITUAL_DEFINITIONS: only daily_look ships today", () => {
  assertEquals(RITUAL_DEFINITIONS.daily_look.shipped, true);
  assertEquals(RITUAL_DEFINITIONS.weekly_playlist.shipped, false);
  assertEquals(RITUAL_DEFINITIONS.friday_watchlist.shipped, false);
  assertEquals(RITUAL_DEFINITIONS.city_radar.shipped, false);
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
