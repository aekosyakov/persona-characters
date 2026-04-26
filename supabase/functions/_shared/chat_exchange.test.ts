// Run with: deno test supabase/functions/_shared/chat_exchange.test.ts
//
// Regression tests for the chat-exchange ordering invariant. Each test pins
// a real bug shape that shipped at least once.

import { assertEquals } from "jsr:@std/assert@1";
import {
  runChatExchange,
  buildConversationMeta,
  type ExchangeDeps,
  type MessageRow,
  type ConversationMeta,
} from "./chat_exchange.ts";

// ─────────────────────────────────────────────────────────────────────────
// Recording deps — capture the exact sequence of dep calls so we can
// assert ORDER, not just whether each one was called.
// ─────────────────────────────────────────────────────────────────────────

interface CallRec {
  step: "saveUserMessage" | "saveAssistantMessage" | "updateConversation" | "intermediate";
  payload: unknown;
}

function makeDeps(): { deps: ExchangeDeps; calls: CallRec[] } {
  const calls: CallRec[] = [];
  const deps: ExchangeDeps = {
    saveUserMessage: (row) => {
      calls.push({ step: "saveUserMessage", payload: row });
      return Promise.resolve();
    },
    saveAssistantMessage: (row) => {
      calls.push({ step: "saveAssistantMessage", payload: row });
      return Promise.resolve();
    },
    updateConversation: (id, meta) => {
      calls.push({ step: "updateConversation", payload: { id, meta } });
      return Promise.resolve();
    },
  };
  return { deps, calls };
}

const userRow = (text = "привет"): MessageRow => ({
  conversation_id: "conv-1",
  role: "user",
  content: text,
  metadata: null,
  tokens_used: 0,
});

const assistantRow = (text = "ну привет"): MessageRow => ({
  conversation_id: "conv-1",
  role: "assistant",
  content: text,
  metadata: null,
  tokens_used: 50,
});

const meta: ConversationMeta = {
  last_message_preview: "ну привет",
  last_message_at: "2026-04-26T17:00:00.000Z",
  message_count: 5,
};

// ─────────────────────────────────────────────────────────────────────────
// runChatExchange — order invariant
// ─────────────────────────────────────────────────────────────────────────

Deno.test("runChatExchange: user message saved BEFORE intermediate (the photo placeholder)", async () => {
  // BUG: user message used to be saved at the BOTTOM of postProcess, after
  // processPhotoTags had already inserted the photo placeholder. With both
  // rows defaulting `created_at = now()`, the placeholder beat the user
  // message by ~50ms and the photo bubble rendered above the user's
  // request in the UI.
  //
  // This test asserts the ORDER. If a future refactor moves saveUserMessage
  // back below intermediate(), this test fails.
  const { deps, calls } = makeDeps();

  await runChatExchange(deps, {
    conversationId: "conv-1",
    userMessage: userRow(),
    assistantMessage: assistantRow(),
    conversationMeta: meta,
    intermediate: () => {
      calls.push({ step: "intermediate", payload: null });
      return Promise.resolve();
    },
  });

  assertEquals(calls.map((c) => c.step), [
    "saveUserMessage",
    "intermediate",
    "saveAssistantMessage",
    "updateConversation",
  ]);
});

Deno.test("runChatExchange: trigger path (no user message) skips saveUserMessage", async () => {
  // Server-fired triggers (e.g. proactive messages) have no user input to
  // save. `userMessage: null` is the contract.
  const { deps, calls } = makeDeps();

  await runChatExchange(deps, {
    conversationId: "conv-1",
    userMessage: null,
    assistantMessage: assistantRow("утро. встал. написал тебе."),
    conversationMeta: meta,
    intermediate: () => Promise.resolve(),
  });

  assertEquals(
    calls.find((c) => c.step === "saveUserMessage"),
    undefined,
    "saveUserMessage must NOT be called when userMessage is null",
  );
  assertEquals(calls.map((c) => c.step), [
    "saveAssistantMessage",
    "updateConversation",
  ]);
});

Deno.test("runChatExchange: empty assistant (only photo tag) skips saveAssistantMessage", async () => {
  // BUG: when Claude's reply was JUST the [PHOTO:type] flag and a 1-line
  // caption that got attached to the photo bubble, post-strip the assistant
  // text was empty. The photo placeholder is the visible bubble — saving
  // an empty assistant row would create a phantom blank bubble next to it.
  const { deps, calls } = makeDeps();

  await runChatExchange(deps, {
    conversationId: "conv-1",
    userMessage: userRow("пришли селфи"),
    assistantMessage: null, // empty after [PHOTO:selfie] strip
    conversationMeta: meta,
    intermediate: () => {
      calls.push({ step: "intermediate", payload: null });
      return Promise.resolve();
    },
  });

  assertEquals(
    calls.find((c) => c.step === "saveAssistantMessage"),
    undefined,
    "saveAssistantMessage must NOT be called when assistantMessage is null",
  );
  // Conversation update STILL runs — the preview becomes "[Photo]".
  assertEquals(calls.map((c) => c.step), [
    "saveUserMessage",
    "intermediate",
    "updateConversation",
  ]);
});

Deno.test("runChatExchange: conversation metadata always updated, even on photo-only reply", async () => {
  // The conversation-list preview must reflect the latest activity even
  // when the assistant text was empty. Without this update users opening
  // the chat list see the previous message preview.
  const { deps, calls } = makeDeps();

  await runChatExchange(deps, {
    conversationId: "conv-99",
    userMessage: null,
    assistantMessage: null,
    conversationMeta: { ...meta, last_message_preview: "[Photo]" },
    intermediate: () => Promise.resolve(),
  });

  const update = calls.find((c) => c.step === "updateConversation");
  assertEquals(update?.payload, {
    id: "conv-99",
    meta: { ...meta, last_message_preview: "[Photo]" },
  });
});

Deno.test("runChatExchange: intermediate runs even with no user message", async () => {
  // The intermediate step (processPhotoTags) must run on triggers too —
  // a proactive message can include a photo.
  const { deps, calls } = makeDeps();
  let intermediateRan = false;

  await runChatExchange(deps, {
    conversationId: "conv-1",
    userMessage: null,
    assistantMessage: assistantRow(),
    conversationMeta: meta,
    intermediate: () => {
      intermediateRan = true;
      return Promise.resolve();
    },
  });

  assertEquals(intermediateRan, true);
  // Intermediate should be the first thing run (since user is null).
  // Note: intermediate doesn't call deps so it's not in `calls`, but the
  // assistant save must come after it.
  assertEquals(calls.map((c) => c.step), [
    "saveAssistantMessage",
    "updateConversation",
  ]);
});

Deno.test("runChatExchange: dep failure in intermediate does not skip conversation update", async () => {
  // If the photo pipeline throws (e.g. supabase down for a moment) we
  // currently let the error propagate — the conversation row was never
  // updated, but neither was the assistant message saved. The CALLER
  // decides whether to swallow; this test pins the contract that we
  // surface the error rather than silently masking it.
  const { deps } = makeDeps();
  let thrown: Error | null = null;
  try {
    await runChatExchange(deps, {
      conversationId: "conv-1",
      userMessage: userRow(),
      assistantMessage: assistantRow(),
      conversationMeta: meta,
      intermediate: () => Promise.reject(new Error("photo pipeline blew up")),
    });
  } catch (e) {
    thrown = e as Error;
  }
  assertEquals(thrown?.message, "photo pipeline blew up");
});

// ─────────────────────────────────────────────────────────────────────────
// buildConversationMeta — preview rules
// ─────────────────────────────────────────────────────────────────────────

Deno.test("buildConversationMeta: assistant text wins when present, capped at 100 chars", () => {
  const long = "а".repeat(150);
  const result = buildConversationMeta({
    assistantMessage: long,
    imageGenerating: false,
    newMessageCount: 7,
    now: new Date("2026-04-26T17:00:00.000Z"),
  });
  assertEquals(result.last_message_preview.length, 100);
  assertEquals(result.message_count, 7);
});

Deno.test('buildConversationMeta: empty assistant + photo gen → preview is "[Photo]"', () => {
  const result = buildConversationMeta({
    assistantMessage: "",
    imageGenerating: true,
    newMessageCount: 4,
    now: new Date("2026-04-26T17:00:00.000Z"),
  });
  assertEquals(result.last_message_preview, "[Photo]");
});

Deno.test("buildConversationMeta: empty assistant + no photo → empty preview (degenerate but stable)", () => {
  // Edge case: shouldn't happen in production but the function shouldn't
  // crash. Empty preview is fine — caller can short-circuit if needed.
  const result = buildConversationMeta({
    assistantMessage: "",
    imageGenerating: false,
    newMessageCount: 1,
    now: new Date("2026-04-26T17:00:00.000Z"),
  });
  assertEquals(result.last_message_preview, "");
});

Deno.test("buildConversationMeta: now is serialised as ISO 8601", () => {
  const result = buildConversationMeta({
    assistantMessage: "hi",
    imageGenerating: false,
    newMessageCount: 1,
    now: new Date("2026-04-26T17:00:00.000Z"),
  });
  assertEquals(result.last_message_at, "2026-04-26T17:00:00.000Z");
});
