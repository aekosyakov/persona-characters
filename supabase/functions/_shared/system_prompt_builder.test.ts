// Run with: deno test --allow-env supabase/functions/_shared/system_prompt_builder.test.ts
//
// Pins sanitiseDisplayName. Bug shape (aekosyakov, Aria + Vampire style,
// 27 Apr 18:20): user's profiles.display_name was the raw email
// "aekosyakov@gmail.com" (auth default when no name is set). Gemini 2.5
// Flash echoed it back into a sign-off — "Всегда 🖤 aekosyakov@gmail" —
// because the prompt said `The user's name is aekosyakov@gmail.com`.
// sanitiseDisplayName strips the @domain so the model sees a usable
// handle, or returns null when the local-part isn't human-name-shaped.

import { assertEquals } from "jsr:@std/assert@1";
import { sanitiseDisplayName } from "./system_prompt_builder.ts";

Deno.test("sanitiseDisplayName: email → local-part only", () => {
  assertEquals(sanitiseDisplayName("aekosyakov@gmail.com"), "aekosyakov");
  assertEquals(sanitiseDisplayName("fractalkunst@gmail.com"), "fractalkunst");
  assertEquals(sanitiseDisplayName("user@example.co.uk"), "user");
});

Deno.test("sanitiseDisplayName: real name passes through unchanged", () => {
  assertEquals(sanitiseDisplayName("Alex"), "Alex");
  assertEquals(sanitiseDisplayName("Анна"), "Анна");
  assertEquals(sanitiseDisplayName("Jean-Luc"), "Jean-Luc");
});

Deno.test("sanitiseDisplayName: trims whitespace", () => {
  assertEquals(sanitiseDisplayName("  Alex  "), "Alex");
  assertEquals(sanitiseDisplayName("\tname\n"), "name");
});

Deno.test("sanitiseDisplayName: null/empty/whitespace → null", () => {
  assertEquals(sanitiseDisplayName(null), null);
  assertEquals(sanitiseDisplayName(undefined), null);
  assertEquals(sanitiseDisplayName(""), null);
  assertEquals(sanitiseDisplayName("   "), null);
});

Deno.test("sanitiseDisplayName: long opaque local-part → null (don't fake a name)", () => {
  // Things like "user_abc123def456ghi789@..." aren't human names; better
  // to skip the name-injection entirely than have the model echo gibberish.
  assertEquals(sanitiseDisplayName("user1234567890abcdefghijk@x.com"), null);
});

Deno.test("sanitiseDisplayName: mostly-digits local-part → null", () => {
  // "12345@example.com" or "user12345@" — likely a bot or anon-id.
  assertEquals(sanitiseDisplayName("12345@example.com"), null);
  assertEquals(sanitiseDisplayName("9876543210@x.com"), null);
});

Deno.test("sanitiseDisplayName: digit-mixed name (≤50% digits) survives", () => {
  // "alex42" is fine — 4 letters, 2 digits = 33% digits.
  assertEquals(sanitiseDisplayName("alex42@gmail.com"), "alex42");
});

Deno.test("sanitiseDisplayName: bare local-part (no @) treated as plain name", () => {
  assertEquals(sanitiseDisplayName("aekosyakov"), "aekosyakov");
});
