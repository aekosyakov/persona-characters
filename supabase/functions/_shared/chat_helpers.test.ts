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
// parseSuggestionLine — strip numbering + lift [type] tag into result
// ─────────────────────────────────────────────────────────────────────────

Deno.test("parseSuggestionLine: untagged line defaults to text type", () => {
  assertEquals(parseSuggestionLine("что в плейлисте?"), {
    text: "что в плейлисте?",
    type: "text",
  });
});

Deno.test("parseSuggestionLine: strips '1. ' numbered prefix", () => {
  assertEquals(parseSuggestionLine("1. что в плейлисте?"), {
    text: "что в плейлисте?",
    type: "text",
  });
});

Deno.test("parseSuggestionLine: strips '2) ' parenthesised prefix", () => {
  assertEquals(parseSuggestionLine("2) send another"), {
    text: "send another",
    type: "text",
  });
});

Deno.test("parseSuggestionLine: lifts [photo] (legacy) tag into typed result", () => {
  // BUG: previously [photo] was just stripped; the chip lost its type and
  // rendered without the camera icon even when phrased as a photo request.
  // Now the tag is captured so the client can render the right icon.
  // The wire tag was renamed to [picture] (see test below); [photo] still
  // parses for backward compat with cached responses.
  assertEquals(parseSuggestionLine("[photo] send a selfie"), {
    text: "send a selfie",
    type: "photo",
  });
});

Deno.test("parseSuggestionLine: [picture] is the new wire tag, maps to type 'photo'", () => {
  // BUG (2026-04-26 lena+alexdepijp): Claude prompt used [photo] for both
  // the suggestion-chip tag AND the chat reply's [PHOTO:type] flag.
  // Claude conflated them and started prefixing chat replies with bare
  // [photo], which photo_intent.ts (case-insensitive) treated as a
  // selfie intent and fired generation. Renamed the suggestion tag to
  // [picture] so the two never collide. Internal type stays 'photo' so
  // the client's actionType switch (chat_screen.dart case 'photo') keeps
  // working without a coupled mobile release.
  assertEquals(parseSuggestionLine("[picture] send me a pic"), {
    text: "send me a pic",
    type: "photo",
  });
  // Case-insensitive on the tag word itself.
  assertEquals(parseSuggestionLine("[Picture] покажи квартиру"), {
    text: "покажи квартиру",
    type: "photo",
  });
});

Deno.test("parseSuggestionLine: tag is case-insensitive on extraction", () => {
  assertEquals(parseSuggestionLine("[Music] play something"), {
    text: "play something",
    type: "music",
  });
});

Deno.test("parseSuggestionLine: handles all action types", () => {
  assertEquals(parseSuggestionLine("[youtube] any recs?").type, "youtube");
  assertEquals(parseSuggestionLine("[twitch] who's live?").type, "twitch");
  assertEquals(parseSuggestionLine("[events] concerts?").type, "events");
  assertEquals(parseSuggestionLine("[tv] что посмотреть?").type, "tv");
  assertEquals(parseSuggestionLine("[text] как дела?").type, "text");
});

Deno.test("parseSuggestionLine: unknown tag stays in body, type defaults to text", () => {
  // Defensive: if Claude invents a tag we don't whitelist, don't crash —
  // treat the whole line as plain text. The chip just won't have an icon.
  assertEquals(parseSuggestionLine("[mystery] what now"), {
    text: "[mystery] what now",
    type: "text",
  });
});

Deno.test("parseSuggestionLine: numbering AND tag stack correctly", () => {
  assertEquals(parseSuggestionLine("1. [photo] send pic"), {
    text: "send pic",
    type: "photo",
  });
});

// ─────────────────────────────────────────────────────────────────────────
// filterSuggestions — drop truncation artifacts
// ─────────────────────────────────────────────────────────────────────────

// Helper for the typed filterSuggestions tests below — wrap a plain string
// list into the new TypedSuggestion shape so the bug-shape tests still apply.
const t = (text: string) => ({ text, type: "text" as const });

Deno.test("filterSuggestions: drops 'я т' fragment from max_tokens truncation", () => {
  // BUG: Claude's pass-1 hit max_tokens=150 mid-suggestion, the last line
  // arrived as "я т" (literally 3 chars). Old filter `s.length > 0` let it
  // through and the user saw a tiny lonely chip with "я т" on it.
  const raw = [
    t("что в плейлисте?"),
    t("когда ты поняла"),
    t("я т"), // truncated artifact
  ];
  const filtered = filterSuggestions(raw);
  assertEquals(filtered.length, 2);
  assertEquals(filtered[0].text, "что в плейлисте?");
  assertEquals(filtered[1].text, "когда ты поняла");
});

Deno.test("filterSuggestions: keeps legit terse 4-char replies (4 is the boundary)", () => {
  // 4 = SUGGESTION_MIN_LEN. Anything shorter is almost certainly a stub.
  // 4-char Russian words like "круто", "ого!", "не-а" must survive.
  assertEquals(filterSuggestions([t("ого!"), t("круто"), t("не-а")]).length, 3);
});

Deno.test("filterSuggestions: drops 3-char fragment", () => {
  assertEquals(filterSuggestions([t("abc")]), []);
});

Deno.test("filterSuggestions: drops Claude rambling >80 chars", () => {
  const long = "a".repeat(81);
  assertEquals(filterSuggestions([t(long)]), []);
});

Deno.test("filterSuggestions: caps at 8 entries", () => {
  const ten = [
    t("one one"), t("two two"), t("three three"), t("four four"),
    t("five five"), t("six six"), t("seven seven"), t("eight eight"),
    t("nine nine"), t("ten ten"),
  ];
  assertEquals(filterSuggestions(ten).length, 8);
});

Deno.test("filterSuggestions: preserves type tag through filtering", () => {
  const mixed = [
    { text: "send a selfie", type: "photo" as const },
    { text: "any recs?", type: "youtube" as const },
    { text: "abc", type: "text" as const }, // dropped
  ];
  const out = filterSuggestions(mixed);
  assertEquals(out.length, 2);
  assertEquals(out[0].type, "photo");
  assertEquals(out[1].type, "youtube");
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
  assertEquals(r.suggestions[0].text, "что нового?");
  assertEquals(r.suggestions[5].text, "хочу больше");
  // Untagged → all default to text type.
  assertEquals(r.suggestions.every((s) => s.type === "text"), true);
});

Deno.test("extractSuggestionsBlock: parses tagged production-shape block", () => {
  // The shape Claude is now instructed to emit: each line `[type] body`.
  const input = `вот ответ
<<SUGGESTIONS>>
[text] что нового?
[photo] скинь селфи
[music] что слушаешь?
[tv] что посмотреть?
[youtube] есть видосы хорошие?
[events] концерты в городе?`;
  const r = extractSuggestionsBlock(input);
  assertEquals(r.suggestions.length, 6);
  assertEquals(r.suggestions.map((s) => s.type), [
    "text", "photo", "music", "tv", "youtube", "events",
  ]);
  assertEquals(r.suggestions[1].text, "скинь селфи");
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
  assertEquals(r.suggestions.some((s) => s.text === "я т"), false);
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

Deno.test("collapseNewlinesForBubbles: non-poetic style preserves \\n\\n bubble splits, collapses single \\n", () => {
  // POLICY (changed 27 Apr 2026): casual replies are now allowed multi-
  // bubble — `\n\n` between thoughts becomes a real bubble split on the
  // client, like real texting where you fire 2-3 short messages back to
  // back. Single `\n` mid-sentence (soft wrap from Claude) still
  // collapses into a space. Earlier policy collapsed everything to one
  // bubble and produced wall-of-text replies.
  const text = "первый\n\nвторой\nтретий";
  assertEquals(
    collapseNewlinesForBubbles(text, "Sarcastic"),
    "первый\n\nвторой третий",
    "\\n\\n splits bubbles, lone \\n inside a bubble is just a soft wrap → space",
  );
});

Deno.test("collapseNewlinesForBubbles: 3 short bubbles preserved as-is", () => {
  // Real-text-style multi-fire: "jetlag's brutal\n\ni stopped fighting\n\nyou flying?"
  // — three quick texts. Each \n\n becomes a bubble boundary downstream.
  const text = "jetlag's brutal\n\ni stopped fighting\n\nyou flying?";
  assertEquals(
    collapseNewlinesForBubbles(text, "Sarcastic"),
    "jetlag's brutal\n\ni stopped fighting\n\nyou flying?",
  );
});

Deno.test("collapseNewlinesForBubbles: empty bubbles dropped (\\n\\n\\n\\n collapses to one boundary)", () => {
  // Defensive against Claude over-spacing with \n\n\n. Tripled or
  // quadrupled \n's still mean ONE bubble boundary, not two.
  const text = "a\n\n\n\nb";
  assertEquals(collapseNewlinesForBubbles(text, "Sarcastic"), "a\n\nb");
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
