// supabase/functions/_shared/batch_combiner.ts
// Extracted from chat_core.ts — handles server-side rapid-fire batching & pickup logic.

import { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { ChatCoreError } from "./chat_core.ts";

export interface BatchResult {
  finalContent: string;
  userMessageAlreadySaved: boolean;
  conversationHistory: Array<{ role: "user" | "assistant"; content: string | unknown[] }>;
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
  },
): Promise<BatchResult> {
  let finalContent = req.content;
  let userMessageAlreadySaved = false;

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
      // Dedup: skip if identical message was saved in last 5 seconds (client retry protection)
      const fiveSecondsAgo = new Date(Date.now() - 5000).toISOString();
      const { data: existing } = await supabase
        .from("messages")
        .select("created_at")
        .eq("conversation_id", conversationId)
        .eq("role", "user")
        .eq("content", req.content)
        .gt("created_at", fiveSecondsAgo)
        .limit(1)
        .maybeSingle();

      if (existing) {
        // Duplicate — don't insert, use existing timestamp, skip to batch check
        myDbTimestamp = existing.created_at;
        userMessageAlreadySaved = true;
        console.log(`[BATCH] Dedup: skipped duplicate "${req.content.slice(0, 30)}"`);
      } else {
        // Save message immediately, then wait for follow-ups.
        const { data: insertedMsg } = await supabase.from("messages").insert({
          conversation_id: conversationId,
          role: "user",
          content: req.content,
          tokens_used: 0,
          ...(req.platform !== "app" ? { platform: req.platform } : {}),
        }).select("created_at").single();
        myDbTimestamp = insertedMsg?.created_at ?? new Date().toISOString();
        userMessageAlreadySaved = true;
      }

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
      .select("content, created_at")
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

  return { finalContent, userMessageAlreadySaved, conversationHistory };
}
