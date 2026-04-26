// Run with: deno test supabase/functions/_shared/chat_helpers.test.ts
//
// Regression tests for chat_helpers.ts. Each test is named after a real bug
// shape that shipped — if the test fails, that bug is back. Pure functions,
// no I/O, no mocks needed.

import { assertEquals } from "jsr:@std/assert@1";
import {
  parseSuggestionLine,
  filterSuggestions,
  extractSuggestionsBlock,
  extractCityTag,
  isPoeticStyle,
  collapseNewlinesForBubbles,
} from "./chat_helpers.ts";

// ─────────────────────────────────────────────────────────────────────────
// parseSuggestionLine — strip numbering + action prefixes
// ─────────────────────────────────────────────────────────────────────────

Deno.test("parseSuggestionLine: strips '1. ' numbered prefix", () => {
  assertEquals(parseSuggestionLine("1. что в плейлисте?"), "что в плейлисте?");
});

Deno.test("parseSuggestionLine: strips '2) ' parenthesised prefix", () => {
  assertEquals(parseSuggestionLine("2) send another"), "send another");
});

Deno.test("parseSuggestionLine: strips [photo] action-type prefix", () => {
  // BUG: when Claude prepended `[photo] selfie request` the chip rendered
  // as literal `[photo] selfie request` because we forgot to strip it.
  assertEquals(parseSuggestionLine("[photo] send a selfie"), "send a selfie");
});

Deno.test("parseSuggestionLine: strips [music] prefix case-insensitive", () => {
  assertEquals(parseSuggestionLine("[Music] play something"), "play something");
});

Deno.test("parseSuggestionLine: leaves clean text unchanged", () => {
  assertEquals(parseSuggestionLine("just a normal suggestion"), "just a normal suggestion");
});

Deno.test("parseSuggestionLine: idempotent — doesn't re-strip on second call", () => {
  const once = parseSuggestionLine("1. [photo] send pic");
  assertEquals(once, "send pic");
  assertEquals(parseSuggestionLine(once), "send pic");
});

// ─────────────────────────────────────────────────────────────────────────
// filterSuggestions — drop truncation artifacts
// ─────────────────────────────────────────────────────────────────────────

Deno.test("filterSuggestions: drops 'я т' fragment from max_tokens truncation", () => {
  // BUG: Claude's pass-1 hit max_tokens=150 mid-suggestion, the last line
  // arrived as "я т" (literally 3 chars). Old filter `s.length > 0` let it
  // through and the user saw a tiny lonely chip with "я т" on it.
  const raw = [
    "что в плейлисте?",
    "когда ты поняла",
    "я т", // truncated artifact
  ];
  assertEquals(filterSuggestions(raw), ["что в плейлисте?", "когда ты поняла"]);
});

Deno.test("filterSuggestions: keeps legit terse 4-char replies (4 is the boundary)", () => {
  // 4 = SUGGESTION_MIN_LEN. Anything shorter is almost certainly a stub.
  // 4-char Russian words like "круто", "ого!", "не-а" must survive.
  assertEquals(filterSuggestions(["ого!", "круто", "не-а"]).length, 3);
});

Deno.test("filterSuggestions: drops 3-char fragment", () => {
  assertEquals(filterSuggestions(["abc"]), []);
});

Deno.test("filterSuggestions: drops Claude rambling >80 chars", () => {
  const long = "a".repeat(81);
  assertEquals(filterSuggestions([long]), []);
});

Deno.test("filterSuggestions: caps at 6 entries", () => {
  const eight = ["one one", "two two", "three three", "four four",
    "five five", "six six", "seven seven", "eight eight"];
  assertEquals(filterSuggestions(eight).length, 6);
});

// ─────────────────────────────────────────────────────────────────────────
// extractSuggestionsBlock — pull <<SUGGESTIONS>> out of the bubble
// ─────────────────────────────────────────────────────────────────────────

Deno.test("extractSuggestionsBlock: returns hadBlock=false when marker absent", () => {
  const r = extractSuggestionsBlock("just a normal reply");
  assertEquals(r.hadBlock, false);
  assertEquals(r.cleanedMessage, "just a normal reply");
  assertEquals(r.suggestions, []);
});

Deno.test("extractSuggestionsBlock: cleanedMessage never contains the marker", () => {
  // BUG: a bare `text.split("<<SUGGESTIONS>>")` left the marker dangling in
  // some edge cases. The cleanedMessage is what gets saved to the chat
  // bubble — it MUST NOT contain "<<SUGGESTIONS>>" or the user sees the
  // raw marker.
  const input =
    "вот мой ответ\n<<SUGGESTIONS>>\nкак дела?\nчто делаешь?\nпривет!\n";
  const r = extractSuggestionsBlock(input);
  assertEquals(r.cleanedMessage, "вот мой ответ");
  assertEquals(r.cleanedMessage.includes("<<SUGGESTIONS>>"), false);
});

Deno.test("extractSuggestionsBlock: parses 6 suggestions, strips numbering", () => {
  const input = `сообщение
<<SUGGESTIONS>>
1. что нового?
2. расскажи ещё
3. как ты сегодня?
4. это интересно
5. да, точно
6. хочу больше`;
  const r = extractSuggestionsBlock(input);
  assertEquals(r.suggestions.length, 6);
  assertEquals(r.suggestions[0], "что нового?");
  assertEquals(r.suggestions[5], "хочу больше");
});

Deno.test("extractSuggestionsBlock: drops 'я т' truncation in real prod-shape input", () => {
  // The shape we saw in prod (debug_log entry from 2026-04-26 15:14:51).
  const input = `что-то лиричное про апрель 🖤

<<SUGGESTIONS>>
а может, встретимся раньше?
когда ты в последний раз был в Амстердаме?
я т`;
  const r = extractSuggestionsBlock(input);
  assertEquals(r.suggestions.length, 2);
  assertEquals(r.suggestions.includes("я т"), false);
});

// ─────────────────────────────────────────────────────────────────────────
// extractCityTag — pull [CITY:Name] out of the bubble
// ─────────────────────────────────────────────────────────────────────────

Deno.test("extractCityTag: returns null when tag absent", () => {
  const r = extractCityTag("обычный ответ");
  assertEquals(r.city, null);
  assertEquals(r.cleanedMessage, "обычный ответ");
});

Deno.test("extractCityTag: pulls Utrecht out, cleaned message has no [CITY:]", () => {
  // BUG: [CITY:Utrecht] used to leak through to the chat bubble when the
  // geocode IIFE rejected (the strip code path was inside the success
  // branch). The strip MUST happen unconditionally, before save.
  const r = extractCityTag("живёшь в Утрехте? [CITY:Utrecht]");
  assertEquals(r.city, "Utrecht");
  assertEquals(r.cleanedMessage, "живёшь в Утрехте?");
  assertEquals(r.cleanedMessage.includes("[CITY"), false);
});

Deno.test("extractCityTag: handles tag with surrounding whitespace", () => {
  const r = extractCityTag("ага  [CITY:New York]  .");
  assertEquals(r.city, "New York");
  assertEquals(r.cleanedMessage.includes("CITY"), false);
});

Deno.test("extractCityTag: chat bubble never contains the tag — invariant", () => {
  // Defence-in-depth: whatever extractCityTag returns must not contain a
  // [CITY:...] substring. This is the user-facing invariant.
  const inputs = [
    "[CITY:Tokyo] hi",
    "hi [CITY:Tokyo]",
    "hi [CITY:Tokyo] there",
    "[CITY:с пробелами в названии]",
  ];
  for (const input of inputs) {
    const r = extractCityTag(input);
    assertEquals(/\[CITY:/.test(r.cleanedMessage), false,
      `cleaned output still contains [CITY: for input: ${JSON.stringify(input)}`);
  }
});

// ─────────────────────────────────────────────────────────────────────────
// isPoeticStyle / collapseNewlinesForBubbles — verse breaks vs single bubble
// ─────────────────────────────────────────────────────────────────────────

Deno.test("isPoeticStyle: haiku/poet/samurai are poetic", () => {
  assertEquals(isPoeticStyle("Haiku"), true);
  assertEquals(isPoeticStyle("Poet"), true);
  assertEquals(isPoeticStyle("Samurai"), true);
});

Deno.test("isPoeticStyle: case-insensitive", () => {
  assertEquals(isPoeticStyle("HAIKU"), true);
  assertEquals(isPoeticStyle("haiku"), true);
});

Deno.test("isPoeticStyle: sarcastic / flirty / vampire are not poetic", () => {
  assertEquals(isPoeticStyle("Sarcastic"), false);
  assertEquals(isPoeticStyle("Flirty"), false);
  assertEquals(isPoeticStyle("Vampire"), false);
});

Deno.test("isPoeticStyle: null/undefined safe", () => {
  assertEquals(isPoeticStyle(null), false);
  assertEquals(isPoeticStyle(undefined), false);
  assertEquals(isPoeticStyle(""), false);
});

Deno.test("collapseNewlinesForBubbles: non-poetic style → single bubble", () => {
  // BUG: casual replies sometimes had double-newlines from prompt artifacts.
  // The client splits on \n into bubbles, so a one-thought reply would
  // fragment into 3 stuttery chunks. Non-poetic = collapse all newlines.
  const text = "первый\n\nвторой\nтретий";
  assertEquals(collapseNewlinesForBubbles(text, "Sarcastic"), "первый второй третий");
});

Deno.test("collapseNewlinesForBubbles: poetic style preserves verse breaks", () => {
  // Inverse bug: haiku/poet replies are MEANT to be multi-line. Collapsing
  // them killed the rhythm and made every poem one ugly run-on line.
  const text = "первая строка\n\nвторая строка\n\nтретья строка";
  // \n\n becomes \n; the three lines stay separated.
  assertEquals(
    collapseNewlinesForBubbles(text, "Poet"),
    "первая строка\nвторая строка\nтретья строка",
  );
});

Deno.test("collapseNewlinesForBubbles: poetic style with single \\n preserves it (verse break)", () => {
  const text = "первая\nвторая";
  assertEquals(collapseNewlinesForBubbles(text, "Haiku"), "первая\nвторая");
});

Deno.test("collapseNewlinesForBubbles: null style defaults to non-poetic (single bubble)", () => {
  // No active style = casual = collapse. This is the production default for
  // characters without a tone/lens override.
  assertEquals(collapseNewlinesForBubbles("a\nb\nc", null), "a b c");
});

Deno.test("collapseNewlinesForBubbles: collapses double spaces created by newline replacement", () => {
  // "hello \n world" → "hello   world" after \n→space; must collapse to one space.
  assertEquals(collapseNewlinesForBubbles("hello \n world", "Sarcastic"), "hello world");
});
