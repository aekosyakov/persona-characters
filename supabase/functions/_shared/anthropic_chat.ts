// supabase/functions/_shared/anthropic_chat.ts
//
// Owns the non-streaming Anthropic call + the matching error/refund logic.
// Used by chat_core.ts:processChat AND chat_core.ts:processChatStreaming
// (the menu-photo branch, which still calls Anthropic non-streaming for
// pass-1). Both used to inline a fetch + a 502-handler that drifted apart:
//
//   processChat (line 1338):              ALWAYS refunded the slot
//   processChatStreaming (line 1505):     refunded only when tier !== "free"
//
// processChat's version was wrong — free tier doesn't have a daily slot
// to refund (it uses a lifetime counter), so calling `increment_daily_usage`
// with `p_messages: -1` either no-op'd or, worse, decremented something
// adjacent. That bug shipped because there was no shared helper to keep
// the two call sites in sync; this module is that helper.

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";
const ANTHROPIC_VERSION = "2023-06-01";
const ANTHROPIC_BETA_CACHE = "prompt-caching-2024-07-31";

export interface AnthropicCallArgs {
  apiKey: string;
  model: string;
  maxTokens: number;
  systemPrompt: string;
  /** Conversation messages already cache-broken by addCacheBreakpoint. */
  messages: Array<{ role: string; content: unknown }>;
}

export interface AnthropicCallResult {
  fullText: string;
  tokensUsed: number;
  /** "end_turn" | "max_tokens" | "stop_sequence" | "tool_use" | undefined. */
  stopReason: string | undefined;
}

export interface AnthropicCallDeps {
  /** Override for tests. Production passes the global `fetch`. */
  fetch: typeof fetch;
}

/** Non-OK response from Anthropic. Caller decides whether to refund a
 *  daily-message slot (see [refundDailySlotIfPaid]) before re-throwing
 *  to the user. */
export class AnthropicError extends Error {
  constructor(public readonly status: number, public readonly body: string) {
    super(`Anthropic ${status}: ${body.slice(0, 200)}`);
    this.name = "AnthropicError";
  }
}

/** Pure parser for the Anthropic response body. Tolerates missing fields
 *  (empty content array, no usage block, no stop_reason) and returns
 *  defensible defaults — Anthropic's API has shipped shape changes before
 *  and we'd rather degrade gracefully than crash the chat. */
export function parseAnthropicResponse(body: unknown): AnthropicCallResult {
  const b = body as {
    content?: Array<{ type: string; text?: string }>;
    usage?: { output_tokens?: number };
    stop_reason?: string;
  } | null;
  const fullText = b?.content
    ?.filter((part) => part.type === "text")
    .map((part) => part.text ?? "")
    .join("") ?? "";
  const tokensUsed = b?.usage?.output_tokens ?? 0;
  const stopReason = b?.stop_reason;
  return { fullText, tokensUsed, stopReason };
}

/** Call Anthropic's /v1/messages endpoint without streaming. Throws
 *  [AnthropicError] on non-2xx. Caller decides what to do with the error
 *  (refund the slot for paid tiers, log it, re-throw, etc). */
export async function callAnthropicNonStreaming(
  deps: AnthropicCallDeps,
  args: AnthropicCallArgs,
): Promise<AnthropicCallResult> {
  const response = await deps.fetch(ANTHROPIC_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": args.apiKey,
      "anthropic-version": ANTHROPIC_VERSION,
      "anthropic-beta": ANTHROPIC_BETA_CACHE,
    },
    body: JSON.stringify({
      model: args.model,
      max_tokens: args.maxTokens,
      system: [{ type: "text", text: args.systemPrompt, cache_control: { type: "ephemeral" } }],
      messages: args.messages,
      stream: false,
    }),
  });

  if (!response.ok) {
    const errBody = await response.text();
    throw new AnthropicError(response.status, errBody);
  }

  const body = await response.json();
  return parseAnthropicResponse(body);
}

/** Refund the daily message slot, but ONLY for paid tiers — free tier
 *  uses a lifetime counter that has no per-day slot to refund.
 *
 *  This was the bug: processChat called `increment_daily_usage(p_messages:
 *  -1)` unconditionally on Anthropic 5xx, even for free users, causing
 *  spurious decrements. processChatStreaming had the right check inline.
 *  Now both go through this helper. */
export async function refundDailySlotIfPaid(
  supabase: SupabaseClient,
  tier: string,
  userId: string,
): Promise<void> {
  if (tier === "free") return;
  await supabase.rpc("increment_daily_usage", {
    p_user_id: userId,
    p_messages: -1,
    p_tokens: 0,
  });
}
