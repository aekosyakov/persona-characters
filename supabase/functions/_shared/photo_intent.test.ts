// Run with: deno test supabase/functions/_shared/photo_intent.test.ts
//
// These tests pin the contract of the [PHOTO:type] router so the regression
// chain we walked through in production (caption-as-scene → "selfie_default"
// → Russian-keyword regex → Frank-Ocean false positive) cannot come back
// quietly. Each named test below is one of the historical bug shapes — if
// the test ever fails, we shipped that bug again.

import { assertEquals, assertNotEquals } from "jsr:@std/assert@1";
import { extractPhotoIntent, extractCaptionAfterFlag, stripPhotoFlag, stripHistoryWrapLeaks } from "./photo_intent.ts";

// ─────────────────────────────────────────────────────────────────────────
// extractPhotoIntent — the only path photo intent travels through now
// ─────────────────────────────────────────────────────────────────────────

Deno.test("extractPhotoIntent: [PHOTO:selfie] routes to selfie/selfie", () => {
  const r = extractPhotoIntent("[PHOTO:selfie]\nкаптион");
  assertEquals(r?.rawType, "selfie");
  assertEquals(r?.categoryId, "selfie");
  assertEquals(r?.genType, "selfie");
});

Deno.test("extractPhotoIntent: [PHOTO:place] routes to place/atmosphere — no person", () => {
  const r = extractPhotoIntent("[PHOTO:place]\nвид с балкона");
  assertEquals(r?.rawType, "place");
  assertEquals(r?.categoryId, "place");
  assertEquals(r?.genType, "atmosphere");
});

Deno.test("extractPhotoIntent: [PHOTO:object] routes to place/pov — close-up of a thing", () => {
  const r = extractPhotoIntent("[PHOTO:object]\nстарая Leica");
  assertEquals(r?.rawType, "object");
  assertEquals(r?.categoryId, "place");
  assertEquals(r?.genType, "pov");
});

Deno.test("extractPhotoIntent: [PHOTO:pov] is an alias for object", () => {
  const r = extractPhotoIntent("[PHOTO:pov]\nсо стола");
  assertEquals(r?.genType, "pov");
});

Deno.test("extractPhotoIntent: bare [PHOTO] (legacy) defaults to selfie", () => {
  const r = extractPhotoIntent("[PHOTO]\nкаптион");
  assertEquals(r?.rawType, "");
  assertEquals(r?.categoryId, "selfie");
  assertEquals(r?.genType, "selfie");
});

Deno.test("extractPhotoIntent: unknown type falls through to selfie (sane default)", () => {
  // If the prompt ever drifts and Claude writes [PHOTO:zoom_in] we want a
  // selfie, not a crash or a phantom photo of nothing.
  const r = extractPhotoIntent("[PHOTO:zoom_in]\nch");
  assertEquals(r?.rawType, "zoom_in");
  assertEquals(r?.genType, "selfie");
});

Deno.test("extractPhotoIntent: case-insensitive — [photo:Place] still routes", () => {
  const r = extractPhotoIntent("[photo:Place]\nкаптион");
  assertEquals(r?.genType, "atmosphere");
});

Deno.test("extractPhotoIntent: tag NOT on first line still detected", () => {
  // Restyle pass2 occasionally drops a leading newline. We don't want the
  // photo to silently disappear if the tag ends up on line 2.
  const r = extractPhotoIntent("\n[PHOTO:place]\nкаптион");
  assertEquals(r?.genType, "atmosphere");
});

Deno.test("extractPhotoIntent: returns null for plain text — no phantom photos", () => {
  // The Frank-Ocean regression: Claude writes a normal Russian reply with a
  // music link in it. No [PHOTO] flag → no photo. The old detectLeakedDescription
  // heuristic would have lit up "ocean" here and triggered a selfie.
  const r = extractPhotoIntent(
    "[Pink Noise - Frank Ocean](https://music.apple.com/album/pink-noise/123) " +
    "да, я так к тебе отношусь — это пугает сильнее, чем любой рассвет 🖤",
  );
  assertEquals(r, null);
});

Deno.test("extractPhotoIntent: returns null for empty text", () => {
  assertEquals(extractPhotoIntent(""), null);
});

Deno.test("extractPhotoIntent: typed form wins over bare form when both present", () => {
  // Defensive: if Claude somehow writes both `[PHOTO]` and `[PHOTO:place]`
  // we honour the typed one — it's the more specific signal.
  const r = extractPhotoIntent("[PHOTO]\n[PHOTO:place]\nstuff");
  assertEquals(r?.rawType, "place");
});

Deno.test("extractPhotoIntent: tag literal preserved verbatim for restyle re-attach", () => {
  // restyle_pipeline strips the flag for pass2 then concatenates it back.
  // If we lose the typed form here, the photo type silently downgrades to
  // selfie after restyle.
  const r = extractPhotoIntent("[PHOTO:place]\nкаптион");
  assertEquals(r?.tag, "[PHOTO:place]");
});

// ─────────────────────────────────────────────────────────────────────────
// stripPhotoFlag — used before saving the chat bubble
// ─────────────────────────────────────────────────────────────────────────

Deno.test("stripPhotoFlag: removes typed flag and trims", () => {
  const cleaned = stripPhotoFlag("[PHOTO:place]\nвид с балкона");
  assertEquals(cleaned, "вид с балкона");
});

Deno.test("stripPhotoFlag: removes bare flag", () => {
  const cleaned = stripPhotoFlag("[PHOTO]\nкаптион");
  assertEquals(cleaned, "каптион");
});

Deno.test("stripPhotoFlag: idempotent — no flag, returns same content", () => {
  const cleaned = stripPhotoFlag("just a normal message");
  assertEquals(cleaned, "just a normal message");
});

Deno.test("stripPhotoFlag: removes flag from anywhere in text", () => {
  const cleaned = stripPhotoFlag("hello [PHOTO:selfie] there");
  assertEquals(cleaned, "hello there");
});

Deno.test("stripPhotoFlag: collapses double spaces created by removal", () => {
  // `hello [PHOTO] world` → `hello   world` after removal — should collapse.
  const cleaned = stripPhotoFlag("hello [PHOTO] world");
  assertEquals(cleaned, "hello world");
});

Deno.test("stripPhotoFlag: chat bubble never contains the marker", () => {
  // End-to-end invariant: whatever stripPhotoFlag returns must not contain
  // any form of the flag. This is what the user actually sees in the chat.
  const inputs = [
    "[PHOTO:selfie]\nyo",
    "[PHOTO]\nyo",
    "yo [PHOTO:place] yo",
    "yo\n[PHOTO]\nyo",
    "[photo:Object]\nyo",
  ];
  for (const input of inputs) {
    const cleaned = stripPhotoFlag(input);
    assertNotEquals(/\[PHOTO/i.test(cleaned), true,
      `stripped output still contains a [PHOTO marker for input: ${JSON.stringify(input)}`);
  }
});

// ─────────────────────────────────────────────────────────────────────────
// stripPhotoFlag also strips [picture] — leaked suggestion-chip tag
// ─────────────────────────────────────────────────────────────────────────
//
// BUG (2026-04-27): after renaming the suggestion-chip wire tag from
// [photo] to [picture] (to break the collision with [PHOTO:type]), Claude
// occasionally still prefixes photo captions with [picture] from training
// inertia — e.g. "[picture] getting ready, half-dressed up, mirror check…"
// ended up in the visible bubble (Nikki / show-me-your-setup, 03:00 UTC).
// stripPhotoFlag now removes [picture] too so the literal tag never leaks.

Deno.test("stripPhotoFlag: strips [picture] (leaked suggestion tag)", () => {
  const cleaned = stripPhotoFlag("[picture] getting ready, half-dressed");
  assertEquals(cleaned, "getting ready, half-dressed");
});

Deno.test("stripPhotoFlag: strips [Picture] case-insensitively", () => {
  const cleaned = stripPhotoFlag("[Picture] caption text");
  assertEquals(cleaned, "caption text");
});

Deno.test("stripPhotoFlag: strips [picture] anywhere in text", () => {
  const cleaned = stripPhotoFlag("yo [picture] cool view");
  assertEquals(cleaned, "yo cool view");
});

Deno.test("stripPhotoFlag: leaves OTHER suggestion tags alone (only photo-family stripped)", () => {
  // [music] / [tv] etc are legit suggestion-block tags — they live inside
  // <<SUGGESTIONS>> and are extracted by chat_helpers.extractSuggestionsBlock,
  // not by stripPhotoFlag. Don't accidentally remove them from the main
  // body — that would corrupt extraction.
  const cleaned = stripPhotoFlag("[music] track rec [tv] show pick");
  assertEquals(cleaned, "[music] track rec [tv] show pick");
});

// ─────────────────────────────────────────────────────────────────────────
// History-wrap leak — Claude copies its own context format into the reply
// ─────────────────────────────────────────────────────────────────────────

Deno.test("stripHistoryWrapLeaks: strips [You sent a photo with caption: \"...\"]", () => {
  // BUG (suki+alexdepijp 27 Apr 03:45): Claude saw prior assistant turns
  // wrapped as `[You sent a photo with caption: "..."]` (the chat_history
  // transformer's format) and pattern-matched, copying the wrap into its
  // NEW reply text. Bubble showed: "5:45 в Амстердаме, ... держи 🍵 [You
  // sent a photo with caption: \"full body, knit sweater, leggings...\"]"
  // The wrap was supposed to be context-only, never user-visible.
  const cleaned = stripHistoryWrapLeaks(
    'держи 🍵 [You sent a photo with caption: "full body, knit sweater, leggings, curled up in an armchair"]',
  );
  assertEquals(cleaned, "держи 🍵");
});

Deno.test("stripHistoryWrapLeaks: handles caption with embedded escaped chars", () => {
  // Captions sometimes contain quoted strings or escaped sequences. The
  // strip must use a regex that handles them but doesn't eat the rest of
  // the text after the closing bracket.
  const cleaned = stripHistoryWrapLeaks(
    'just chilling [You sent a photo with caption: "view from balcony"] more text',
  );
  assertEquals(cleaned, "just chilling more text");
});

Deno.test("stripHistoryWrapLeaks: strips secret/spontaneous wrap variants too", () => {
  // chat_history.ts wraps three metadata types — photo, secret, spontaneous.
  // All three can leak the same way. Pin all three so we don't fix one
  // and forget the others.
  assertEquals(
    stripHistoryWrapLeaks('hey [You shared a personal secret: "i hate cilantro"]'),
    "hey",
  );
  assertEquals(
    stripHistoryWrapLeaks('[You sent a spontaneous message: "thinking about you"] anyway'),
    "anyway",
  );
});

Deno.test("stripHistoryWrapLeaks: leaves a legit user-quoted [You sent a ...] alone", () => {
  // Defensive: don't strip a fragment if it doesn't actually look like
  // the wrap format. The wrap is always `[You <verb-phrase>: "..."]` —
  // a free-standing "[You did X]" shouldn't match.
  const cleaned = stripHistoryWrapLeaks('"[You sent a fax]" - that\'s what they said');
  // Our regex requires `sent a photo|shared a personal secret|sent a
  // spontaneous message`, so "sent a fax" should NOT match and survive.
  assertEquals(cleaned.includes("sent a fax"), true);
});

Deno.test("stripHistoryWrapLeaks: does NOT touch [PHOTO:type] flag — that path is for stripPhotoFlag", () => {
  // Critical separation: history-wrap strip runs BEFORE extractPhotoIntent
  // in photo_pipeline. If it ate `[PHOTO:type]` too, intent detection
  // would never fire and the photo gen path would silently skip.
  const cleaned = stripHistoryWrapLeaks("[PHOTO:selfie]\nкаптион");
  assertEquals(cleaned.includes("[PHOTO:selfie]"), true);
});

// ─────────────────────────────────────────────────────────────────────────
// Language-agnostic wrap detection — strip by SHAPE, not by language
// ─────────────────────────────────────────────────────────────────────────
//
// BUG (lena+macstudiotester 27 Apr 18:30, DeepSeek V3.2 path): the v1
// strip required English literal "You sent a photo / shared a personal
// secret / sent a spontaneous message". DeepSeek translated the wrap
// from prior history into Russian ("Отправила фото с подписью: \"...\"")
// and the regex didn't fire — the literal Russian wrap leaked into the
// chat bubble verbatim. v2 matches the SHAPE: any [bracket content with
// `:` AND a quoted string]. Language-independent.

Deno.test("stripHistoryWrapLeaks: Russian wrap variant stripped", () => {
  const cleaned = stripHistoryWrapLeaks(
    'damn it 🖤 [Отправила фото с подписью: "вот моя уличная версия — худи, кроссовки"]',
  );
  assertEquals(cleaned, "damn it 🖤");
});

Deno.test("stripHistoryWrapLeaks: hypothetical Spanish wrap also stripped", () => {
  // Pinning the language-agnostic property: any colon+quoted-string
  // inside brackets is a wrap candidate, regardless of language.
  const cleaned = stripHistoryWrapLeaks(
    'mira [Te has enviado una foto con leyenda: "playa al atardecer"] qué tal',
  );
  assertEquals(cleaned, "mira qué tal");
});

Deno.test("stripHistoryWrapLeaks: markdown link [Title - Artist](url) survives", () => {
  // Critical: music recommendations use markdown links. They have NO
  // colon-quote pair inside the brackets, so the wrap regex must skip them.
  const md = "listening to [Skinny Love - Bon Iver](https://music.apple.com/album/x) tonight";
  assertEquals(stripHistoryWrapLeaks(md), md);
});

Deno.test("stripHistoryWrapLeaks: plain bracketed asides survive", () => {
  // Things like "[whispers]" or "[note to self]" don't have the
  // colon-quote signature. They should pass through unchanged.
  assertEquals(
    stripHistoryWrapLeaks("hey [whispers] what was that"),
    "hey [whispers] what was that",
  );
  assertEquals(
    stripHistoryWrapLeaks("the price is [50 рублей]"),
    "the price is [50 рублей]",
  );
});

Deno.test("stripHistoryWrapLeaks: bracketed text with colon but no quote survives", () => {
  // "[Note: this matters]" has a colon but no quoted string — not a wrap.
  assertEquals(
    stripHistoryWrapLeaks("see [Note: a small thing] later"),
    "see [Note: a small thing] later",
  );
});

Deno.test("stripHistoryWrapLeaks: handles Russian guillemets (« »)", () => {
  // Russian native quote marks. The wrap regex must accept these too.
  const cleaned = stripHistoryWrapLeaks(
    'привет [Сказала ей: «как дела»] вот так',
  );
  assertEquals(cleaned, "привет вот так");
});

Deno.test("stripHistoryWrapLeaks: multiple wraps in one message all stripped", () => {
  // Defensive: if Claude pattern-matches and emits two wraps back-to-back,
  // both must go.
  const cleaned = stripHistoryWrapLeaks(
    'hi [You sent a photo with caption: "first"] and [Отправила фото с подписью: "second"] yo',
  );
  assertEquals(cleaned, "hi and yo");
});

// ─────────────────────────────────────────────────────────────────────────
// extractCaptionAfterFlag — Claude's description of the photo, used as
// the Gemini prompt so image and caption stay aligned
// ─────────────────────────────────────────────────────────────────────────

Deno.test("extractCaptionAfterFlag: captures the line after [PHOTO:type]", () => {
  // The exact bug shape from suki+alexdepijp 27 Apr 04:15: Claude wrote
  // "наушники, телефон, ночной город..." as the caption but Gemini
  // received the generic subcategory template instead, drawing an empty
  // daytime room. Now the caption travels through to Gemini.
  const caption = extractCaptionAfterFlag(
    "[PHOTO:object]\nнаушники, телефон, ночной город за окном — that's literally it, no cap 🎧",
  );
  assertEquals(
    caption,
    "наушники, телефон, ночной город за окном — that's literally it, no cap 🎧",
  );
});

Deno.test("extractCaptionAfterFlag: returns null when flag is alone (nothing after)", () => {
  // Just the flag — caller falls back to template scene_hint.
  assertEquals(extractCaptionAfterFlag("[PHOTO:selfie]"), null);
  assertEquals(extractCaptionAfterFlag("[PHOTO:selfie]\n"), null);
  assertEquals(extractCaptionAfterFlag("[PHOTO:selfie]\n   \n"), null);
});

Deno.test("extractCaptionAfterFlag: returns null when no flag at all", () => {
  assertEquals(extractCaptionAfterFlag("just a normal reply"), null);
  assertEquals(extractCaptionAfterFlag(""), null);
});

Deno.test("extractCaptionAfterFlag: stops at blank line (paragraph break)", () => {
  // Claude sometimes writes caption + a separate paragraph. Caption is
  // only the first paragraph after the flag.
  const caption = extractCaptionAfterFlag(
    "[PHOTO:selfie]\nfirst paragraph caption\n\nsecond unrelated paragraph",
  );
  assertEquals(caption, "first paragraph caption");
});

Deno.test("extractCaptionAfterFlag: stops at <<SUGGESTIONS>> marker", () => {
  // Suggestion block follows the caption. Don't pull it into the image
  // prompt — it would confuse Gemini with chip-text content.
  const caption = extractCaptionAfterFlag(
    "[PHOTO:selfie]\nthe actual caption\n<<SUGGESTIONS>>\n[text] cool",
  );
  assertEquals(caption, "the actual caption");
});

Deno.test("extractCaptionAfterFlag: bare [PHOTO] (no :type) also works", () => {
  // Legacy bare form. Should still capture caption after.
  const caption = extractCaptionAfterFlag("[PHOTO]\nbare-form caption");
  assertEquals(caption, "bare-form caption");
});

Deno.test("extractCaptionAfterFlag: case-insensitive on flag word", () => {
  const caption = extractCaptionAfterFlag("[Photo:selfie]\nlowercase flag");
  assertEquals(caption, "lowercase flag");
});

Deno.test("extractCaptionAfterFlag: trims caption whitespace", () => {
  const caption = extractCaptionAfterFlag("[PHOTO:selfie]\n   spaces around   ");
  assertEquals(caption, "spaces around");
});
