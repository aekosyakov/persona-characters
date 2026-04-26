// Run with: deno test supabase/functions/_shared/chat_history.test.ts

import { assertEquals } from "jsr:@std/assert@1";
import {
  decideHistoryLimit,
  transformHistoryMessage,
  buildConversationHistory,
} from "./chat_history.ts";

// ─────────────────────────────────────────────────────────────────────────
// decideHistoryLimit — style-change cutover
// ─────────────────────────────────────────────────────────────────────────

Deno.test("decideHistoryLimit: no active style → full history (50)", () => {
  // No style override active — load full history regardless of timestamps.
  assertEquals(
    decideHistoryLimit({
      hasActiveStyle: false,
      styleUpdatedAt: "2026-04-26T10:00:00Z",
      lastAssistantMessageAt: "2026-04-26T11:00:00Z",
    }),
    50,
  );
});

Deno.test("decideHistoryLimit: STYLE CHANGE CUTOVER — style updated AFTER last reply → 0", () => {
  // BUG: when user switched from Sarcastic to Vampire mid-conversation,
  // Claude kept reading old sarcastic replies in history and produced
  // sarcastic Vampire output for several turns. Fresh start fixes it.
  assertEquals(
    decideHistoryLimit({
      hasActiveStyle: true,
      styleUpdatedAt: "2026-04-26T12:00:00Z", // later
      lastAssistantMessageAt: "2026-04-26T11:00:00Z",
    }),
    0,
  );
});

Deno.test("decideHistoryLimit: style updated BEFORE last reply → keep history (50)", () => {
  // The cutover only fires when the style change is RECENT (after the
  // last reply). If the style was set before the last assistant message,
  // those messages were already in the new voice — keep them.
  assertEquals(
    decideHistoryLimit({
      hasActiveStyle: true,
      styleUpdatedAt: "2026-04-26T10:00:00Z",
      lastAssistantMessageAt: "2026-04-26T11:00:00Z", // later
    }),
    50,
  );
});

Deno.test("decideHistoryLimit: active style but no last assistant message → 50 (new conversation)", () => {
  // First message in a brand-new conversation. No "last reply" to
  // compare against. Don't accidentally clear an empty history.
  assertEquals(
    decideHistoryLimit({
      hasActiveStyle: true,
      styleUpdatedAt: "2026-04-26T10:00:00Z",
      lastAssistantMessageAt: null,
    }),
    50,
  );
});

Deno.test("decideHistoryLimit: missing style updated_at → 50 (defensive)", () => {
  assertEquals(
    decideHistoryLimit({
      hasActiveStyle: true,
      styleUpdatedAt: null,
      lastAssistantMessageAt: "2026-04-26T11:00:00Z",
    }),
    50,
  );
});

Deno.test("decideHistoryLimit: malformed timestamp → 50 (don't clear on parse failure)", () => {
  // Defensive: if something corrupts a timestamp string, falling back to
  // full history is safer than silently clearing.
  assertEquals(
    decideHistoryLimit({
      hasActiveStyle: true,
      styleUpdatedAt: "not-a-date",
      lastAssistantMessageAt: "2026-04-26T11:00:00Z",
    }),
    50,
  );
});

Deno.test("decideHistoryLimit: equal timestamps → 50 (style change NOT after, just at)", () => {
  // The cutover is strict-greater. If the timestamps are exactly equal
  // (same instant), assume the style was set when the reply was — keep history.
  assertEquals(
    decideHistoryLimit({
      hasActiveStyle: true,
      styleUpdatedAt: "2026-04-26T11:00:00Z",
      lastAssistantMessageAt: "2026-04-26T11:00:00Z",
    }),
    50,
  );
});

// ─────────────────────────────────────────────────────────────────────────
// transformHistoryMessage — metadata-type wrapping
// ─────────────────────────────────────────────────────────────────────────

Deno.test("transformHistoryMessage: regular user message passes through unchanged", () => {
  const r = transformHistoryMessage({ role: "user", content: "привет" });
  assertEquals(r, { role: "user", content: "привет" });
});

Deno.test("transformHistoryMessage: regular assistant message passes through unchanged", () => {
  const r = transformHistoryMessage({ role: "assistant", content: "ну привет" });
  assertEquals(r, { role: "assistant", content: "ну привет" });
});

Deno.test("transformHistoryMessage: assistant photo wrapped so Claude knows it sent one", () => {
  // BUG: without this wrap, Claude saw "ловлю закат с крыши" and didn't
  // realise it had already sent a photo — re-offered next turn.
  const r = transformHistoryMessage({
    role: "assistant",
    content: "ловлю закат с крыши",
    metadata: { type: "photo" },
  });
  assertEquals(r.role, "assistant");
  assertEquals(r.content, '[You sent a photo with caption: "ловлю закат с крыши"]');
});

Deno.test("transformHistoryMessage: assistant photo with type='ai_generated' (chat path) ALSO wrapped", () => {
  // BUG (2026-04-26, lena+alexdepijp): photo_pipeline saves chat-photo
  // placeholders with metadata.type="ai_generated" (not "photo"), so this
  // wrap path didn't fire. Claude saw raw "[photo]" as the assistant's
  // previous turn, pattern-matched, and started prefixing every reply
  // with "[photo]" — bare-form fallback in photo_intent then forced
  // selfie gen. Result: selfie on every chat turn, self-reinforcing.
  // The wrap MUST cover both metadata.type values.
  const r = transformHistoryMessage({
    role: "assistant",
    content: "[photo]",
    metadata: { type: "ai_generated", photo_type: "selfie", image_url: "..." },
  });
  assertEquals(r.role, "assistant");
  assertEquals(
    r.content,
    '[You sent a photo with caption: "[photo]"]',
    "chat-stream placeholder must be wrapped — otherwise Claude pattern-matches '[photo]' and prefixes future replies",
  );
});

Deno.test("transformHistoryMessage: assistant secret wrapped", () => {
  const r = transformHistoryMessage({
    role: "assistant",
    content: "у меня была странная мечта",
    metadata: { type: "secret" },
  });
  assertEquals(r.content, '[You shared a personal secret: "у меня была странная мечта"]');
});

Deno.test("transformHistoryMessage: assistant spontaneous wrapped", () => {
  const r = transformHistoryMessage({
    role: "assistant",
    content: "просто захотела написать",
    metadata: { type: "spontaneous" },
  });
  assertEquals(r.content, '[You sent a spontaneous message: "просто захотела написать"]');
});

Deno.test("transformHistoryMessage: user photo with caption wrapped", () => {
  const r = transformHistoryMessage({
    role: "user",
    content: "посмотри что я приготовил",
    metadata: { type: "user_photo" },
  });
  assertEquals(r.role, "user");
  assertEquals(r.content, '[User sent a photo with caption: "посмотри что я приготовил"]');
});

Deno.test("transformHistoryMessage: user photo without caption (content='[Photo]') → captionless wrap", () => {
  // When the user sends a photo with no caption, content defaults to
  // "[Photo]". Claude shouldn't see "[User sent a photo with caption:
  // [Photo]]" — that's noise. Strip to "[User sent a photo]".
  const r = transformHistoryMessage({
    role: "user",
    content: "[Photo]",
    metadata: { type: "user_photo" },
  });
  assertEquals(r.content, "[User sent a photo]");
});

Deno.test("transformHistoryMessage: empty content + user_photo metadata → captionless wrap", () => {
  const r = transformHistoryMessage({
    role: "user",
    content: "",
    metadata: { type: "user_photo" },
  });
  assertEquals(r.content, "[User sent a photo]");
});

Deno.test("transformHistoryMessage: unknown metadata type passes through unchanged", () => {
  // Forward-compat: a future metadata type we don't recognise yet
  // shouldn't crash the transform — fall back to the raw content.
  const r = transformHistoryMessage({
    role: "assistant",
    content: "hello",
    metadata: { type: "future_tag_we_dont_know" },
  });
  assertEquals(r.content, "hello");
});

// ─────────────────────────────────────────────────────────────────────────
// buildConversationHistory — DB rows → Claude turns
// ─────────────────────────────────────────────────────────────────────────

Deno.test("buildConversationHistory: reverses newest-first DB rows to oldest-first", () => {
  // The DB query uses `order created_at DESC limit 50` so the newest
  // message is at index 0. Claude expects oldest first. .reverse() in
  // the function pins this contract — if a future refactor drops the
  // reverse, the test fails.
  const rows = [
    { role: "assistant", content: "newest", metadata: {} },
    { role: "user", content: "middle", metadata: {} },
    { role: "assistant", content: "oldest", metadata: {} },
  ];
  const turns = buildConversationHistory(rows);
  assertEquals(turns.map((t) => t.content), ["oldest", "middle", "newest"]);
});

Deno.test("buildConversationHistory: null/undefined input → empty array", () => {
  assertEquals(buildConversationHistory(null), []);
  assertEquals(buildConversationHistory(undefined), []);
});

Deno.test("buildConversationHistory: drops empty-content turns after transform", () => {
  // Defensive: a malformed row with empty content shouldn't show up as a
  // blank turn in Claude's history.
  const rows = [
    { role: "user", content: "real message", metadata: {} },
    { role: "assistant", content: "", metadata: {} },
    { role: "assistant", content: "another real one", metadata: {} },
  ];
  const turns = buildConversationHistory(rows);
  assertEquals(turns.length, 2);
  assertEquals(turns.every((t) => t.content.length > 0), true);
});

Deno.test("buildConversationHistory: preserves transform output (metadata wrapping)", () => {
  // End-to-end: input has photo metadata, output should be wrapped.
  const rows = [
    { role: "assistant", content: "вот закат", metadata: { type: "photo" } },
  ];
  const turns = buildConversationHistory(rows);
  assertEquals(turns[0].content, '[You sent a photo with caption: "вот закат"]');
});

Deno.test("buildConversationHistory: does NOT mutate caller's array", () => {
  // Pure function contract — caller's array order must be unchanged
  // after the call.
  const rows = [
    { role: "assistant", content: "a", metadata: {} },
    { role: "user", content: "b", metadata: {} },
  ];
  const before = rows.map((r) => r.content);
  buildConversationHistory(rows);
  const after = rows.map((r) => r.content);
  assertEquals(before, after);
});
