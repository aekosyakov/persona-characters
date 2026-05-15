// supabase/functions/_shared/batch_combiner.ts
// Extracted from chat_core.ts — handles server-side rapid-fire batching & pickup logic.

import { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { ChatCoreError } from "./chat_core.ts";
import { safeInsertUserMessage } from "./message_insert.ts";

export interface BatchResult {
  finalContent: string;
  userMessageAlreadySaved: boolean;
  conversationHistory: Array<{ role: "user" | "assistant"; content: string | unknown[] }>;
  /** client_message_id of the latest pending user row that this turn will
   *  respond to. Used as `triggering_client_message_id` on the assistant
   *  row for idempotency. `null` when no pending row carried a value
   *  (older clients) or when the path doesn't insert a user row at all
   *  (trigger / photo-only). */
  triggeringClientMessageId: string | null;
}

/**
 * Handles server-side rapid-fire batching of user messages.
 *
 * Normal mode: save user message to DB, wait 3s for follow-ups, combine if multiple.
 * Pickup mode: skip insert & wait, find all pending messages since last assistant, combine.
 *
 * Throws ChatCoreError(202, { error: "batched" }) for non-last messages in a burst.
 * Throws ChatCoreError(202, { error: "no_pending" }) for empty pickup.
 */
export async function handleBatching(
  supabase: SupabaseClient,
  conversationId: string,
  conversationHistory: Array<{ role: "user" | "assistant"; content: string | unknown[] }>,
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

  // --- Server-side rapid-fire batching ---
  // Normal: save message, wait 5s for follow-ups, combine into one Claude call.
  // Pickup: messages already saved by client during streaming — skip insert & wait, just combine and respond.
  if (!req.trigger && !req.photoRequest && !req.imageUrl && (req.content || req.pickup)) {
    let myDbTimestamp = "";

    if (req.pickup) {
      // --- PICKUP MODE ---
      // Client saved messages directly to DB during streaming. Now stream is done.
      // Skip insert, skip batch wait — just find all pending and respond.
      userMessageAlreadySaved = true;
      console.log(`[PICKUP] Pickup request received`);
    } else {
      // --- NORMAL MODE ---
      // safeInsertUserMessage handles dedup (10s window, same content) and
      // logs both MSG_DEDUP_HIT and MSG_INSERT_NEW with `source=batch_combiner:normal`.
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

      // Wait for follow-ups (pickup handles during-streaming messages, so this only catches pre-stream bursts)
      await new Promise(r => setTimeout(r, 3000));
    }

    // Find all user messages since last assistant message
    const { data: lastAst } = await supabase
      .from("messages")
      .select("created_at")
      .eq("conversation_id", conversationId)
      .eq("role", "assistant")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    const since = lastAst?.created_at ?? "1970-01-01T00:00:00Z";
    const { data: pendingMsgs } = await supabase
      .from("messages")
      .select("content, created_at, client_message_id")
      .eq("conversation_id", conversationId)
      .eq("role", "user")
      .gt("created_at", since)
      .order("created_at", { ascending: true });

    const pendingCount = pendingMsgs?.length ?? 0;
    console.log(`[BATCH] ${req.pickup ? "PICKUP" : "NORMAL"} pending=${pendingCount}`);

    if (req.pickup && pendingCount === 0) {
      // Pickup but nothing pending — nothing to do
      throw new ChatCoreError(202, { error: "no_pending" });
    }

    // Override: pin the assistant row to the LATEST pending user
    // client_message_id. This is the user-tap the model's reply addresses
    // and the one a /pickup retry would re-fire against.
    if (pendingMsgs && pendingMsgs.length > 0) {
      const last = pendingMsgs[pendingMsgs.length - 1] as { client_message_id?: string | null };
      if (last.client_message_id) triggeringClientMessageId = last.client_message_id;
    }

    if (pendingMsgs && pendingCount > 1) {
      if (!req.pickup) {
        // Normal mode: only the LAST message triggers Claude — earlier ones bail out
        // Compare my DB-assigned created_at with the last pending's created_at
        const lastPendingTime = pendingMsgs[pendingCount - 1].created_at;
        const isLast = myDbTimestamp === lastPendingTime;

        if (!isLast) {
          console.log(`[BATCH] Skipping — not last in burst (my=${myDbTimestamp}, last=${lastPendingTime})`);
          throw new ChatCoreError(202, { error: "batched" });
        }
      }
      // Pickup always proceeds — it's the sole processor after streaming ends

      // Combine all pending messages
      finalContent = pendingMsgs.map(m => m.content).join("\n");
      console.log(`[BATCH] Combined ${pendingCount} messages: "${finalContent.slice(0, 80)}"`);

      // Update conversation history — replace individual user messages with combined
      while (conversationHistory.length > 0 && conversationHistory[conversationHistory.length - 1].role === "user") {
        conversationHistory.pop();
      }
      conversationHistory.push({ role: "user", content: finalContent });
    } else if (pendingMsgs && pendingCount === 1) {
      // Single pending message
      finalContent = pendingMsgs[0].content;
      if (req.pickup) {
        // For pickup, ensure conversation history has this message
        while (conversationHistory.length > 0 && conversationHistory[conversationHistory.length - 1].role === "user") {
          conversationHistory.pop();
        }
        conversationHistory.push({ role: "user", content: finalContent });
      }
    }
  }

  return {
    finalContent,
    userMessageAlreadySaved,
    conversationHistory,
    triggeringClientMessageId,
  };
}
