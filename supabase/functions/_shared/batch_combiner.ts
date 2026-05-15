// supabase/functions/_shared/batch_combiner.ts
// Extracted from chat_core.ts — handles server-side rapid-fire batching & pickup logic.
//
// 2026-05-15: stopped touching conversationHistory. Caller (chat_core's
// prepareChat) now reads history FRESH after this function returns, so
// the snapshot includes the prior turn's assistant row that may have
// landed during our 3-second wait. Without this, parallel chat-stream
// requests for the same conversation would read a stale history (missing
// the previous turn's reply) and the model would answer the unanswered
// earlier question on the wrong client_message_id. See logs around
// 2026-05-15 20:28 Aria conversation for the trace.
//
// 2026-05-15: pending-query boundary changed from
// `created_at > last_assistant.created_at` to:
//   (a) `created_at > last_assistant.created_at - 10s grace` and
//   (b) exclude user rows whose client_message_id already appears in an
//       assistant row's triggering_client_message_id.
// The strict `>` filter was losing user msgs whose insert landed within
// a millisecond before the prior turn's assistant (causing "цвета" /
// "музыку" rapid pair to split: цвета excluded, музыку treated as a
// lone pending → two independent Claude calls).

import { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { ChatCoreError } from "./chat_core.ts";
import { safeInsertUserMessage } from "./message_insert.ts";

export interface BatchResult {
  /** Either the original req.content or the pipe-joined combination of
   *  all unanswered user rows in the conversation (when burst-batched). */
  finalContent: string;
  userMessageAlreadySaved: boolean;
  /** client_message_id of the latest unanswered user row that this turn
   *  will respond to. Pinned onto the assistant row's
   *  `triggering_client_message_id` for idempotency under /pickup retry. */
  triggeringClientMessageId: string | null;
}

const GRACE_BEFORE_LAST_ASSISTANT_MS = 10_000;
const BATCH_WAIT_MS = 3_000;

/**
 * Handles server-side rapid-fire batching of user messages.
 *
 * Normal mode: save user message to DB, wait 3s for follow-ups, combine if multiple.
 * Pickup mode: skip insert & wait, find all pending messages, combine.
 *
 * Throws ChatCoreError(202, { error: "batched" }) for non-last messages in a burst.
 * Throws ChatCoreError(202, { error: "no_pending" }) for empty pickup.
 */
export async function handleBatching(
  supabase: SupabaseClient,
  conversationId: string,
  req: {
    content: string;
    pickup?: boolean;
    trigger?: string;
    photoRequest?: unknown;
    imageUrl?: string;
    platform: string;
    clientMessageId?: string | null;
    clientCreatedAt?: string | null;
  },
): Promise<BatchResult> {
  let finalContent = req.content;
  let userMessageAlreadySaved = false;
  // Defaults to the request body's own client_message_id; overridden by
  // the latest pending row's value when batching/pickup re-fetches.
  let triggeringClientMessageId: string | null = req.clientMessageId ?? null;

  // Skip batching for trigger / photo-only / image-only requests — those
  // paths don't share the rapid-fire shape, and combining their content
  // would produce nonsense.
  if (req.trigger || req.photoRequest || req.imageUrl || (!req.content && !req.pickup)) {
    return { finalContent, userMessageAlreadySaved, triggeringClientMessageId };
  }

  let myDbTimestamp = "";

  if (req.pickup) {
    // --- PICKUP MODE ---
    // Client saved messages directly to DB during streaming. Now the
    // stream is done. Skip insert + skip wait — just find unanswered and respond.
    userMessageAlreadySaved = true;
    console.log(`[PICKUP] Pickup request received`);
  } else {
    // --- NORMAL MODE ---
    // safeInsertUserMessage handles dedup (client_message_id UNIQUE first,
    // content+10s window as fallback) and logs the call site.
    const result = await safeInsertUserMessage(supabase, {
      conversationId,
      content: req.content,
      platform: req.platform,
      clientMessageId: req.clientMessageId,
      clientCreatedAt: req.clientCreatedAt,
      source: "batch_combiner:normal",
    });
    myDbTimestamp = result.created_at;
    userMessageAlreadySaved = true;

    // Wait for follow-ups. If the user sends N rapid taps, the last one
    // wins (combined into one prompt below); earlier ones bail with 202.
    await new Promise((r) => setTimeout(r, BATCH_WAIT_MS));
  }

  // Find the last assistant — boundary for the "pending" window. We also
  // include a grace period BEFORE that timestamp to catch user rows that
  // landed milliseconds before the prior turn's assistant (which would
  // otherwise be wrongly excluded by a strict `> last_assistant` filter).
  const { data: lastAst } = await supabase
    .from("messages")
    .select("created_at")
    .eq("conversation_id", conversationId)
    .eq("role", "assistant")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const lastAstMs = (lastAst as { created_at?: string } | null)?.created_at
    ? new Date((lastAst as { created_at: string }).created_at).getTime()
    : 0;
  const sinceGrace = new Date(lastAstMs - GRACE_BEFORE_LAST_ASSISTANT_MS).toISOString();

  // Candidates: user rows in the grace window
  const { data: candidates } = await supabase
    .from("messages")
    .select("content, created_at, client_message_id")
    .eq("conversation_id", conversationId)
    .eq("role", "user")
    .gt("created_at", sinceGrace)
    .order("created_at", { ascending: true });

  // Answered set: client_message_ids that ALREADY have a matching assistant
  // row (via triggering_client_message_id). We exclude these from pending —
  // they're done turns, not waiting for a reply.
  const { data: answeredRows } = await supabase
    .from("messages")
    .select("triggering_client_message_id")
    .eq("conversation_id", conversationId)
    .eq("role", "assistant")
    .not("triggering_client_message_id", "is", null)
    .gt("created_at", sinceGrace);

  const answered = new Set(
    ((answeredRows ?? []) as Array<{ triggering_client_message_id: string | null }>)
      .map((r) => r.triggering_client_message_id)
      .filter((v): v is string => !!v),
  );

  // Pending = candidates not in the answered set. Rows without a
  // client_message_id (legacy clients) stay pending — we can't prove
  // they were already answered, so be safe and include them.
  const pendingMsgs = ((candidates ?? []) as Array<{
    content: string;
    created_at: string;
    client_message_id: string | null;
  }>).filter((m) => !m.client_message_id || !answered.has(m.client_message_id));
  const pendingCount = pendingMsgs.length;

  console.log(
    `[BATCH] ${req.pickup ? "PICKUP" : "NORMAL"} pending=${pendingCount} ` +
      `candidates=${candidates?.length ?? 0} answered=${answered.size}`,
  );

  if (req.pickup && pendingCount === 0) {
    throw new ChatCoreError(202, { error: "no_pending" });
  }

  // Pin the triggering id to the LATEST unanswered user row — that's the
  // tap the model's reply will logically address.
  if (pendingMsgs.length > 0) {
    const last = pendingMsgs[pendingMsgs.length - 1];
    if (last.client_message_id) triggeringClientMessageId = last.client_message_id;
  }

  if (pendingCount > 1) {
    if (!req.pickup) {
      // Normal mode: only the LAST message in the burst proceeds; earlier
      // ones bail with 202 batched. Compare on created_at (server time
      // assigned at insert).
      const lastPendingTime = pendingMsgs[pendingCount - 1].created_at;
      const isLast = myDbTimestamp === lastPendingTime;

      if (!isLast) {
        console.log(
          `[BATCH] Skipping — not last in burst (my=${myDbTimestamp}, last=${lastPendingTime})`,
        );
        throw new ChatCoreError(202, { error: "batched" });
      }
    }
    // Pickup always proceeds — it's the sole processor after streaming ends.
    finalContent = pendingMsgs.map((m) => m.content).join("\n");
    console.log(`[BATCH] Combined ${pendingCount} messages: "${finalContent.slice(0, 80)}"`);
  } else if (pendingCount === 1) {
    // Single pending — use its content (covers pickup-with-one-pending and
    // normal mode that ended up with only one row).
    finalContent = pendingMsgs[0].content;
  }

  return { finalContent, userMessageAlreadySaved, triggeringClientMessageId };
}
