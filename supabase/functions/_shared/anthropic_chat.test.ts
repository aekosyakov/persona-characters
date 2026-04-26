// Run with: deno test --allow-env supabase/functions/_shared/anthropic_chat.test.ts
//
// Regression tests for the Anthropic-call helpers extracted from chat_core.ts.
// Each test pins a real bug shape that shipped at least once.

import { assertEquals, assertRejects } from "jsr:@std/assert@1";
import {
  parseAnthropicResponse,
  callAnthropicNonStreaming,
  refundDailySlotIfPaid,
  AnthropicError,
  type AnthropicCallDeps,
} from "./anthropic_chat.ts";

// ─────────────────────────────────────────────────────────────────────────
// parseAnthropicResponse — pure shape tolerance
// ─────────────────────────────────────────────────────────────────────────

Deno.test("parseAnthropicResponse: extracts text + tokens + stop_reason from a normal body", () => {
  const body = {
    content: [{ type: "text", text: "привет" }],
    usage: { output_tokens: 42 },
    stop_reason: "end_turn",
  };
  const r = parseAnthropicResponse(body);
  assertEquals(r.fullText, "привет");
  assertEquals(r.tokensUsed, 42);
  assertEquals(r.stopReason, "end_turn");
});

Deno.test("parseAnthropicResponse: joins multiple text parts in order", () => {
  // Anthropic can return content as multiple text blocks; we want them
  // concatenated, not just the first.
  const body = {
    content: [
      { type: "text", text: "часть один. " },
      { type: "text", text: "часть два." },
    ],
    usage: { output_tokens: 10 },
    stop_reason: "end_turn",
  };
  assertEquals(parseAnthropicResponse(body).fullText, "часть один. часть два.");
});

Deno.test("parseAnthropicResponse: ignores non-text content blocks (e.g. tool_use)", () => {
  const body = {
    content: [
      { type: "tool_use", id: "x" },
      { type: "text", text: "actual reply" },
    ],
    usage: { output_tokens: 5 },
    stop_reason: "end_turn",
  };
  assertEquals(parseAnthropicResponse(body).fullText, "actual reply");
});

Deno.test("parseAnthropicResponse: max_tokens stop_reason exposed (truncation signal)", () => {
  // BUG: when Claude pass-1 was truncated mid-suggestion, we couldn't
  // tell whether a fragment came from truncation or from the prompt
  // itself. stop_reason: "max_tokens" is the only authoritative signal
  // and it MUST survive parsing.
  const body = {
    content: [{ type: "text", text: "...я т" }],
    usage: { output_tokens: 150 },
    stop_reason: "max_tokens",
  };
  assertEquals(parseAnthropicResponse(body).stopReason, "max_tokens");
});

Deno.test("parseAnthropicResponse: empty content array → empty text, no crash", () => {
  // Defensive: Anthropic sometimes returns content=[] when a moderation
  // filter trips. The chat shouldn't crash — the caller can decide to
  // show an error or fall back.
  const body = { content: [], usage: { output_tokens: 0 }, stop_reason: "end_turn" };
  const r = parseAnthropicResponse(body);
  assertEquals(r.fullText, "");
  assertEquals(r.tokensUsed, 0);
});

Deno.test("parseAnthropicResponse: missing usage block → tokensUsed = 0", () => {
  // Defensive against API shape drift.
  const body = { content: [{ type: "text", text: "hi" }], stop_reason: "end_turn" };
  assertEquals(parseAnthropicResponse(body).tokensUsed, 0);
});

Deno.test("parseAnthropicResponse: null body returns defaults instead of crashing", () => {
  const r = parseAnthropicResponse(null);
  assertEquals(r.fullText, "");
  assertEquals(r.tokensUsed, 0);
  assertEquals(r.stopReason, undefined);
});

Deno.test("parseAnthropicResponse: text part missing 'text' field treated as empty", () => {
  const body = { content: [{ type: "text" }], usage: {}, stop_reason: "end_turn" };
  assertEquals(parseAnthropicResponse(body).fullText, "");
});

// ─────────────────────────────────────────────────────────────────────────
// callAnthropicNonStreaming — fetch + error wrap
// ─────────────────────────────────────────────────────────────────────────

function fakeFetch(response: Response): typeof fetch {
  return ((_url: string | URL, _init?: RequestInit) => Promise.resolve(response)) as typeof fetch;
}

const sampleArgs = {
  apiKey: "test-key",
  model: "claude-sonnet-4-6",
  maxTokens: 500,
  systemPrompt: "You are X.",
  messages: [{ role: "user", content: "hi" }],
};

Deno.test("callAnthropicNonStreaming: 200 response → returns parsed result", async () => {
  const deps: AnthropicCallDeps = {
    fetch: fakeFetch(new Response(JSON.stringify({
      content: [{ type: "text", text: "ответ" }],
      usage: { output_tokens: 17 },
      stop_reason: "end_turn",
    }), { status: 200 })),
  };
  const r = await callAnthropicNonStreaming(deps, sampleArgs);
  assertEquals(r.fullText, "ответ");
  assertEquals(r.tokensUsed, 17);
});

Deno.test("callAnthropicNonStreaming: 502 → throws AnthropicError with status + body", async () => {
  // Caller distinguishes 502 from 401/429 by .status.
  const deps: AnthropicCallDeps = {
    fetch: fakeFetch(new Response("upstream timeout", { status: 502 })),
  };
  const err = await assertRejects(
    () => callAnthropicNonStreaming(deps, sampleArgs),
    AnthropicError,
  );
  assertEquals((err as AnthropicError).status, 502);
  assertEquals((err as AnthropicError).body, "upstream timeout");
});

Deno.test("callAnthropicNonStreaming: 429 (rate limit) propagates with status", async () => {
  const deps: AnthropicCallDeps = {
    fetch: fakeFetch(new Response("rate limited", { status: 429 })),
  };
  const err = await assertRejects(
    () => callAnthropicNonStreaming(deps, sampleArgs),
    AnthropicError,
  );
  assertEquals((err as AnthropicError).status, 429);
});

Deno.test("callAnthropicNonStreaming: sends API key + version + cache-beta headers", async () => {
  // Headers were the source of a silent prod bug once: dropping the
  // anthropic-beta header turned off prompt caching, doubling cost.
  let captured: Request | null = null;
  const deps: AnthropicCallDeps = {
    fetch: ((url: string | URL, init?: RequestInit) => {
      captured = new Request(url, init);
      return Promise.resolve(new Response(JSON.stringify({
        content: [{ type: "text", text: "ok" }],
        usage: { output_tokens: 1 },
        stop_reason: "end_turn",
      }), { status: 200 }));
    }) as typeof fetch,
  };
  await callAnthropicNonStreaming(deps, sampleArgs);
  // deno-lint-ignore no-explicit-any
  const req = captured as any as Request;
  assertEquals(req.headers.get("x-api-key"), "test-key");
  assertEquals(req.headers.get("anthropic-version"), "2023-06-01");
  assertEquals(req.headers.get("anthropic-beta"), "prompt-caching-2024-07-31");
});

Deno.test("callAnthropicNonStreaming: body contains system prompt with ephemeral cache_control", async () => {
  // Cache control on the system block is what makes prompt caching
  // actually save tokens. Removing the cache_control block silently
  // breaks the cost model.
  let capturedBody: unknown = null;
  const deps: AnthropicCallDeps = {
    fetch: ((_url: string | URL, init?: RequestInit) => {
      capturedBody = JSON.parse(init?.body as string);
      return Promise.resolve(new Response(JSON.stringify({
        content: [{ type: "text", text: "ok" }],
        usage: { output_tokens: 1 },
        stop_reason: "end_turn",
      }), { status: 200 }));
    }) as typeof fetch,
  };
  await callAnthropicNonStreaming(deps, sampleArgs);
  const body = capturedBody as { system: Array<{ cache_control?: { type: string } }> };
  assertEquals(body.system[0].cache_control?.type, "ephemeral");
});

// ─────────────────────────────────────────────────────────────────────────
// refundDailySlotIfPaid — the actual production bug
// ─────────────────────────────────────────────────────────────────────────

interface RpcCall {
  fn: string;
  args: Record<string, unknown>;
}

function fakeSupabase(): { client: ReturnType<typeof makeClient>; rpcCalls: RpcCall[] } {
  const rpcCalls: RpcCall[] = [];
  function makeClient() {
    return {
      rpc: (fn: string, args: Record<string, unknown>) => {
        rpcCalls.push({ fn, args });
        return Promise.resolve({ data: null, error: null });
      },
    };
  }
  return { client: makeClient(), rpcCalls };
}

Deno.test("refundDailySlotIfPaid: tier=free → NO rpc call (no slot to refund)", async () => {
  // BUG: processChat used to call increment_daily_usage(-1) for ALL tiers
  // on Anthropic 5xx, including free. Free tier uses a lifetime counter,
  // not a daily slot, so this was either a no-op or worse a decrement of
  // an adjacent counter. The fix is the `tier !== "free"` guard.
  const { client, rpcCalls } = fakeSupabase();
  // deno-lint-ignore no-explicit-any
  await refundDailySlotIfPaid(client as any, "free", "user-1");
  assertEquals(rpcCalls.length, 0);
});

Deno.test("refundDailySlotIfPaid: tier=plus → calls increment_daily_usage(-1)", async () => {
  const { client, rpcCalls } = fakeSupabase();
  // deno-lint-ignore no-explicit-any
  await refundDailySlotIfPaid(client as any, "plus", "user-2");
  assertEquals(rpcCalls.length, 1);
  assertEquals(rpcCalls[0].fn, "increment_daily_usage");
  assertEquals(rpcCalls[0].args, {
    p_user_id: "user-2",
    p_messages: -1,
    p_tokens: 0,
  });
});

Deno.test("refundDailySlotIfPaid: tier=unlimited → calls increment_daily_usage(-1)", async () => {
  const { client, rpcCalls } = fakeSupabase();
  // deno-lint-ignore no-explicit-any
  await refundDailySlotIfPaid(client as any, "unlimited", "user-3");
  assertEquals(rpcCalls.length, 1);
  assertEquals(rpcCalls[0].args.p_user_id, "user-3");
});

Deno.test("refundDailySlotIfPaid: case-sensitive — 'Free' (capitalised) WOULD refund (documented invariant)", async () => {
  // Tier strings come from DB (lowercase: free|plus|unlimited). If
  // something upstream feeds in a capitalised "Free", the guard misses
  // and a refund fires — wrong but recoverable. Document the invariant
  // here: tier MUST be lowercase by the time it reaches this function.
  // If this assertion ever fails (i.e. we add a tolower at the boundary),
  // come back and tighten the helper to do its own normalisation.
  const { client, rpcCalls } = fakeSupabase();
  // deno-lint-ignore no-explicit-any
  await refundDailySlotIfPaid(client as any, "Free", "user-x");
  assertEquals(rpcCalls.length, 1, "tier='Free' currently leaks past the guard — invariant: callers must lowercase");
});
