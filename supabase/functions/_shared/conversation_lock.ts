// supabase/functions/_shared/conversation_lock.ts
//
// Per-conversation lock for chat-stream serialization. Backed by the
// `conversation_locks` table + `try_acquire_conversation_lock` /
// `release_conversation_lock` functions (migration
// 20260515230000_conversation_lock.sql).
//
// Why: two parallel chat-stream requests for the same conversation each
// run their own Claude call before the prior turn's assistant row lands.
// Both see the previous user message as "unanswered" and generate
// content addressing it — duplicate photo + duplicate paragraph in the
// chat. The lock makes the second request WAIT until the first finishes
// and saves its assistant row; then the waiter reads fresh history and
// proceeds with the actually-unanswered user messages only.
//
// Lease = 30s (well over p99 turn time). If the holder crashes, the
// lease expires and the next acquirer takes over. No manual cleanup.

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

const LEASE_SECONDS = 30;
const MAX_WAIT_MS = 25_000;
const POLL_MS = 200;

export interface AcquiredLock {
  conversationId: string;
  holderToken: string;
}

/** Acquire the conversation lock, polling up to MAX_WAIT_MS for the
 *  current holder to release. Returns the lock handle on success, or
 *  null on timeout (caller should respond 503 / retry). */
export async function acquireConversationLock(
  supabase: SupabaseClient,
  conversationId: string,
): Promise<AcquiredLock | null> {
  const holderToken = crypto.randomUUID();
  const start = Date.now();

  while (Date.now() - start < MAX_WAIT_MS) {
    const { data, error } = await supabase.rpc("try_acquire_conversation_lock", {
      p_conversation_id: conversationId,
      p_holder_token: holderToken,
      p_lease_seconds: LEASE_SECONDS,
    });
    if (error) {
      console.warn("[conv_lock] try_acquire RPC failed:", error);
      // Fail open: if the RPC errors, proceed without the lock so the
      // chat doesn't fully block on infra issues.
      return { conversationId, holderToken };
    }
    if (data === true) {
      return { conversationId, holderToken };
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }

  console.warn(`[conv_lock] timed out waiting for lock on ${conversationId.slice(0, 8)}`);
  return null;
}

/** Release the lock. Safe to call on a stale token (RPC just no-ops). */
export async function releaseConversationLock(
  supabase: SupabaseClient,
  lock: AcquiredLock,
): Promise<void> {
  try {
    await supabase.rpc("release_conversation_lock", {
      p_conversation_id: lock.conversationId,
      p_holder_token: lock.holderToken,
    });
  } catch (err) {
    // Non-fatal: lock will auto-expire from its lease.
    console.warn("[conv_lock] release RPC failed:", err);
  }
}
