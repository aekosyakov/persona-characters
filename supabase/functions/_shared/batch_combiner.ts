// supabase/functions/_shared/batch_combiner.ts
//
// Server-side rapid-fire batching with debounce + per-conversation lock.
//
// Design (2026-05-16, after the Marcus/Alexandro/Luna duplicate-reply
// incidents):
//
//   1. Each chat-stream request enters the batcher. It INSERTs its user
//      row (idempotent via client_message_id) and then enters a debounce
//      loop: poll DB every 300ms for new unanswered user rows in this
//      conversation. If a new row appears, RESET the wait. Only when
//      300ms × N pings see no growth for 3 full seconds does the
//      debounce expire.
//
//   2. After debounce expires, the request checks "am I the latest
//      pending user row?". If not — bail with 202 batched. If yes —
//      try to acquire the per-conversation lock.
//
//   3. Lock acquired → return finalContent (the pipe-joined unanswered
//      user rows) to chat_core. chat_core runs Claude + saves assistant
//      row + releases lock in postProcess.
//
//   4. Lock NOT acquired (another request is mid-Claude for this conv)
//      → poll up to MAX_WAIT_MS. When released, recheck pending: if our
//      user-msg is now answered (latest assistant created_at > our
//      created_at), bail 202. Otherwise: start our own debounce cycle.
//
// Net behavior: 3 rapid taps → all roll into one Claude call (debounce
// keeps extending while taps land within 3s of each other). A late tap
// (>3s after the burst's last) goes through its own cycle, but BLOCKS
// until the prior turn finishes — no parallel Claude, no duplicate
// reply.

import { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { ChatCoreError } from "./chat_core.ts";
import { safeInsertUserMessage } from "./message_insert.ts";
import {
  acquireConversationLock,
  releaseConversationLock,
  type AcquiredLock,
} from "./conversation_lock.ts";

export interface BatchResult {
  finalContent: string;
  userMessageAlreadySaved: boolean;
  triggeringClientMessageId: string | null;
  /** Lock the caller must release in postProcess once the assistant row
   *  is saved. `null` for trigger / photo-only / pickup paths that skip
   *  the debounce/lock flow. */
  lock: AcquiredLock | null;
}

const DEBOUNCE_QUIET_MS = 3_000;
const DEBOUNCE_POLL_MS = 300;
const DEBOUNCE_MAX_TOTAL_MS = 30_000;
const GRACE_BEFORE_LAST_ASSISTANT_MS = 10_000;

/** Find unanswered user rows in conversation (pending), excluding rows
 *  whose client_message_id is already mapped to an assistant row via
 *  triggering_client_message_id. Grace window prevents losing rows that
 *  landed milliseconds before the prior turn's assistant. */
async function fetchPending(
  supabase: SupabaseClient,
  conversationId: string,
): Promise<Array<{ content: string; created_at: string; client_message_id: string | null }>> {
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

  const { data: candidates } = await supabase
    .from("messages")
    .select("content, created_at, client_message_id")
    .eq("conversation_id", conversationId)
    .eq("role", "user")
    .gt("created_at", sinceGrace)
    .order("created_at", { ascending: true });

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

  return ((candidates ?? []) as Array<{
    content: string;
    created_at: string;
    client_message_id: string | null;
  }>).filter((m) => !m.client_message_id || !answered.has(m.client_message_id));
}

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
  let triggeringClientMessageId: string | null = req.clientMessageId ?? null;

  // Trigger paths (scheduled-messages / cron-rituals re-enter chat_core
  // server-side) skip both debounce and lock. They're independent of
  // user-driven conversation flow and must not block on user activity.
  if (req.trigger || (!req.content && !req.pickup && !req.photoRequest && !req.imageUrl)) {
    return { finalContent, userMessageAlreadySaved, triggeringClientMessageId, lock: null };
  }

  // Photo-menu tap (req.photoRequest) and free-form photo upload
  // (req.imageUrl) skip the debounce — they're discrete "do this one
  // thing now" actions, not bursts to collapse. But they DO take the
  // conversation lock so they serialize with any in-flight text reply:
  // a camera tap while Alina is mid-text waits for her to finish,
  // then runs. Three rapid camera taps → three photos one after
  // another, never parallel.
  if (req.photoRequest || req.imageUrl) {
    const lock = await acquireConversationLock(supabase, conversationId);
    if (!lock) {
      throw new ChatCoreError(503, {
        error: "conversation_busy",
        message: "Another reply is being generated for this conversation. Retry shortly.",
      });
    }
    return { finalContent, userMessageAlreadySaved, triggeringClientMessageId, lock };
  }

  let myDbTimestamp = "";

  if (req.pickup) {
    userMessageAlreadySaved = true;
    console.log(`[PICKUP] Pickup request received`);
  } else {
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
  }

  // Debounce loop: wait until DEBOUNCE_QUIET_MS has passed with no new
  // user-row in this conversation. Each new arrival resets the quiet
  // timer. Hard cap at DEBOUNCE_MAX_TOTAL_MS so a fast-spamming user
  // doesn't postpone the reply forever.
  const debounceStart = Date.now();
  let lastSeenLatestTime = myDbTimestamp;
  let lastNewArrivalAt = Date.now();

  while (true) {
    if (Date.now() - debounceStart >= DEBOUNCE_MAX_TOTAL_MS) {
      console.log(`[BATCH] debounce hit hard cap (${DEBOUNCE_MAX_TOTAL_MS}ms)`);
      break;
    }
    await new Promise((r) => setTimeout(r, DEBOUNCE_POLL_MS));

    const pendingMid = await fetchPending(supabase, conversationId);
    const latestNow = pendingMid.length > 0
      ? pendingMid[pendingMid.length - 1].created_at
      : myDbTimestamp;

    if (latestNow !== lastSeenLatestTime) {
      // New row landed since the last poll — reset the quiet timer.
      lastSeenLatestTime = latestNow;
      lastNewArrivalAt = Date.now();
      continue;
    }

    if (Date.now() - lastNewArrivalAt >= DEBOUNCE_QUIET_MS) {
      break; // quiet for the full debounce window — we're done waiting
    }
  }

  const pendingMsgs = await fetchPending(supabase, conversationId);
  const pendingCount = pendingMsgs.length;

  console.log(
    `[BATCH] ${req.pickup ? "PICKUP" : "NORMAL"} pending=${pendingCount} waitMs=${Date.now() - debounceStart}`,
  );

  if (req.pickup && pendingCount === 0) {
    throw new ChatCoreError(202, { error: "no_pending" });
  }

  if (pendingMsgs.length > 0) {
    const last = pendingMsgs[pendingMsgs.length - 1];
    if (last.client_message_id) triggeringClientMessageId = last.client_message_id;
  }

  if (pendingCount > 1) {
    if (!req.pickup) {
      const lastPendingTime = pendingMsgs[pendingCount - 1].created_at;
      const isLast = myDbTimestamp === lastPendingTime;
      if (!isLast) {
        console.log(
          `[BATCH] not last in burst (my=${myDbTimestamp}, last=${lastPendingTime}) → bail 202`,
        );
        throw new ChatCoreError(202, { error: "batched" });
      }
    }
    finalContent = pendingMsgs.map((m) => m.content).join("\n");
    console.log(`[BATCH] combined ${pendingCount} msgs: "${finalContent.slice(0, 80)}"`);
  } else if (pendingCount === 1) {
    finalContent = pendingMsgs[0].content;
  } else if (pendingCount === 0 && !req.pickup) {
    // Edge case: someone else already batched our row away. Treat as bail.
    throw new ChatCoreError(202, { error: "no_pending" });
  }

  // Winner of the debounce takes the conversation lock so no other
  // chat-stream for this conv can fire its own Claude call until we
  // save the assistant row. Lock is released in postProcess.
  const lock = await acquireConversationLock(supabase, conversationId);
  if (!lock) {
    throw new ChatCoreError(503, {
      error: "conversation_busy",
      message: "Another reply is being generated for this conversation. Retry shortly.",
    });
  }

  // Lock acquired — but the world may have changed while we were waiting.
  // Re-check pending: if our user-row is now answered (an assistant
  // landed during our wait), bail. Otherwise restart the debounce so a
  // tap that arrived during the wait gets included.
  const recheckPending = await fetchPending(supabase, conversationId);
  if (recheckPending.length === 0) {
    // Everything we cared about got answered while we waited.
    await releaseConversationLock(supabase, lock);
    throw new ChatCoreError(202, { error: "batched" });
  }

  // Re-combine with whatever pending looks like now.
  if (recheckPending.length > 1) {
    finalContent = recheckPending.map((m) => m.content).join("\n");
  } else {
    finalContent = recheckPending[0].content;
  }
  const lastRecheck = recheckPending[recheckPending.length - 1];
  if (lastRecheck.client_message_id) {
    triggeringClientMessageId = lastRecheck.client_message_id;
  }

  return { finalContent, userMessageAlreadySaved, triggeringClientMessageId, lock };
}
