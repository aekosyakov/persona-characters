// Run with: deno test --allow-env supabase/functions/_shared/ambient_context.test.ts
//
// Pins the user-time context block. The bug it pins (alexdepijp+nikki,
// 27 Apr 05:08 device): Claude wrote "it's almost 3am" while user was at
// 05:08 Amsterdam — the character's canon timezone (or its absence,
// silently treated as UTC by Claude) was the only time signal in the
// prompt. buildUserTimeContext injects the user's actual local time so
// Claude reacts to where THE USER is, not where the character is.

import { assertEquals, assertNotEquals } from "jsr:@std/assert@1";
import { buildUserTimeContext } from "./ambient_context.ts";

Deno.test("buildUserTimeContext: returns empty string when timezone is null", () => {
  assertEquals(buildUserTimeContext(null), "");
  assertEquals(buildUserTimeContext(undefined), "");
  assertEquals(buildUserTimeContext(""), "");
});

Deno.test("buildUserTimeContext: returns empty string for invalid timezone", () => {
  assertEquals(buildUserTimeContext("Not/A/Timezone"), "");
});

Deno.test("buildUserTimeContext: includes IANA timezone name in output", () => {
  const out = buildUserTimeContext("Europe/Amsterdam");
  assertNotEquals(out, "");
  assertEquals(out.includes("Europe/Amsterdam"), true,
    "block must name the user's timezone so Claude doesn't speculate");
});

Deno.test("buildUserTimeContext: hint mentions late-night when hour is 1-4 in user tz", () => {
  // Pacific/Auckland is +13/+12 — at most UTC times of day, NZ local hour
  // sits in different windows. We can't fix the host clock; instead pick
  // both a "definitely middle of day" and "definitely middle of night" tz
  // pair and assert ONE of them surfaces a late-night hint, so the period
  // helper is exercised regardless of when CI runs.
  // Need full 24h coverage. Original 3-tz set (Auckland/Honolulu/UTC) had
  // gaps (UTC ~19-23 with NZ on standard time) where none had local 0-7
  // hour, so the test failed deterministically in that ~5h window every
  // day. Adding Asia/Kolkata (+5:30) and Asia/Tokyo (+9) closes the gap.
  const tzA = buildUserTimeContext("Pacific/Auckland");
  const tzB = buildUserTimeContext("Pacific/Honolulu");
  const tzC = buildUserTimeContext("UTC");
  const tzD = buildUserTimeContext("Asia/Kolkata");
  const tzE = buildUserTimeContext("Asia/Tokyo");
  const anyHasLateHint = [tzA, tzB, tzC, tzD, tzE].some((s) =>
    s.includes("late night") || s.includes("very late night") ||
    s.includes("very early morning")
  );
  // At any wall-clock moment, *some* timezone on Earth is at 0-7 AM. The
  // helper has to surface that hint for at least one of the five above.
  assertEquals(anyHasLateHint, true,
    "at least one tz should produce a late/early hint at any UTC instant");
});

Deno.test("buildUserTimeContext: opening token is [User local time: so the prompt search is grep-friendly", () => {
  const out = buildUserTimeContext("Europe/Amsterdam");
  assertEquals(out.startsWith("[User local time:"), true);
});

Deno.test("buildUserTimeContext: closes the bracket — never leaks an unclosed [", () => {
  // Defensive — an unclosed bracket would corrupt downstream regex
  // splitters that look for [ ... ] blocks.
  const out = buildUserTimeContext("Europe/Amsterdam");
  assertEquals(out.endsWith("]"), true);
});

Deno.test("buildUserTimeContext: minute is always two-digit padded", () => {
  // Pinned bug (2026-05-09): a lone `Intl.DateTimeFormat({minute:"2-digit"})`
  // without a `hour` field falls back to numeric width. So 00:01 came out as
  // "12:1 AM" and Claude read the prompt as "12:10". The fix pads with
  // formatToParts + padStart(2). This test rejects single-digit minutes in
  // the rendered string for a tz that exists.
  // We can't pin a specific minute (CI runs at arbitrary instants), but
  // every output must match HH:MM where MM is 2 digits.
  for (const tz of [
    "Europe/Amsterdam",
    "America/New_York",
    "Asia/Tokyo",
    "UTC",
  ]) {
    const out = buildUserTimeContext(tz);
    // Match the "H:MM AM" / "HH:MM PM" portion.
    const match = out.match(/(\d{1,2}):(\d+)\s+(?:AM|PM)/);
    assertNotEquals(match, null, `expected HH:MM in ${tz} output: ${out}`);
    assertEquals(
      match![2].length,
      2,
      `minute must be 2-digit padded — got "${match![2]}" in ${tz}: ${out}`,
    );
  }
});
