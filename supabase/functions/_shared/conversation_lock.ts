// supabase/functions/_shared/conversation_lock.ts
//
// Per-conversation lock for chat-stream. The lock is acquired by the
// batch_combiner WINNER (the one that completed its debounce and is
// about to call Claude). Held through Claude generation; released after
// the assistant row is saved in postProcess.
//
// Other chat-stream requests for the same conversation poll for the lock
// up to MAX_WAIT_MS. When they acquire after the previous holder's
// release, their pending query sees the just-saved assistant row and
// they (a) bail with 202 if their user-msg is already answered, or
// (b) run their own debounce cycle for the next batch.

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

const LEASE_SECONDS = 60;
const MAX_WAIT_MS = 45_000;
const POLL_MS = 300;

export interface AcquiredLock {
  conversationId: string;
  holderToken: string;
}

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
      // Fail open — don't block chat on infra issues.
      return { conversationId, holderToken };
    }
    if (data === true) return { conversationId, holderToken };
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
  console.warn(`[conv_lock] timeout waiting for lock on ${conversationId.slice(0, 8)}`);
  return null;
}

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
    console.warn("[conv_lock] release RPC failed (lease will expire):", err);
  }
}
