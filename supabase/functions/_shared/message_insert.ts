// supabase/functions/_shared/message_insert.ts
//
// Central insertion point for user-role messages. Exists because we shipped
// at least three different paths that all insert user rows on the same chat
// turn (batch_combiner pre-batch save, chat_core postProcess save, and the
// Flutter client's saveUserMessage direct insert during streaming). When two
// of them race, the user sees their own message twice in the bubble list —
// confirmed in prod 2026-05-11 17:45:59 + 17:46:00 ("Отдыхаю загородом"
// inserted twice 686 ms apart, both rows server-generated UUIDs).
//
// `safeInsertUserMessage` collapses all server-side inserts behind one
// dedup-first call. Two dedup keys, in priority order:
//
//   1. `clientMessageId` — UUID the client mints once per tap and passes
//      down both insert paths (chat-stream request body AND direct
//      saveUserMessage). Backed by partial UNIQUE INDEX on
//      (conversation_id, client_message_id). Race-proof: even if SELECT
//      and INSERT interleave, the UNIQUE constraint will fail the second
//      INSERT and we re-SELECT to return the winning row.
//   2. Content + 10s window — legacy fallback for older clients that
//      haven't shipped the UUID yet. Best-effort, not race-proof.
//
// On match: log MSG_DEDUP_HIT (with the call-site label so we can trace
// which path tried to double-insert).
// On insert: log MSG_INSERT_NEW (also with call site).
//
// `source` is mandatory — it's the breadcrumb that tells future-us which
// code path fired. Pass the function name + a short qualifier (e.g.
// "batch_combiner:normal", "postProcess:photoMsg").

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

const DEDUP_WINDOW_MS = 10_000;

export interface SafeInsertResult {
  id: string;
  created_at: string;
  /** True if we found an existing row and skipped the insert. */
  deduped: boolean;
}

export async function safeInsertUserMessage(
  supabase: SupabaseClient,
  args: {
    conversationId: string;
    content: string;
    metadata?: Record<string, unknown> | null;
    platform?: string;
    /** Call-site breadcrumb for logs. e.g. "batch_combiner:normal". */
    source: string;
    /** Client-issued idempotency key. New in 2026-05-11. */
    clientMessageId?: string | null;
    /** Wall-clock time the user tapped Send (ISO 8601). When provided, used
     *  as the row's `created_at` so chronological order survives Postgres
     *  `now()` jitter for rapid-fire sends — matches the client's tapTime
     *  that already feeds the direct `saveUserMessage` path. */
    clientCreatedAt?: string | null;
  },
): Promise<SafeInsertResult> {
  const dedupReason = (existing: { id: string; created_at: string }, reason: string) => {
    void supabase.from("debug_log").insert({
      tag: "MSG_DEDUP_HIT",
      message: `${args.source} content="${args.content.slice(0, 60)}" existing=${existing.id} reason=${reason}`,
      data: {
        source: args.source,
        reason,
        conversationId: args.conversationId.slice(0, 8),
        existingId: existing.id,
        ageMs: Date.now() - new Date(existing.created_at).getTime(),
      },
    });
    return {
      id: existing.id,
      created_at: existing.created_at,
      deduped: true,
    };
  };

  // Path 1: UUID-keyed dedup. Hits the partial UNIQUE index, O(1).
  if (args.clientMessageId) {
    const { data: existing } = await supabase
      .from("messages")
      .select("id, created_at")
      .eq("conversation_id", args.conversationId)
      .eq("client_message_id", args.clientMessageId)
      .maybeSingle();
    if (existing) {
      return dedupReason(existing as { id: string; created_at: string }, "client_message_id");
    }
  }

  // Path 2: legacy content + 10s window. Covers older clients that haven't
  // shipped clientMessageId, and also stops a quick same-text re-tap whose
  // second invocation generates a different UUID.
  const since = new Date(Date.now() - DEDUP_WINDOW_MS).toISOString();
  const { data: existingByContent } = await supabase
    .from("messages")
    .select("id, created_at")
    .eq("conversation_id", args.conversationId)
    .eq("role", "user")
    .eq("content", args.content)
    .gt("created_at", since)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (existingByContent) {
    return dedupReason(existingByContent as { id: string; created_at: string }, "content_10s");
  }

  const row: Record<string, unknown> = {
    conversation_id: args.conversationId,
    role: "user",
    content: args.content,
    tokens_used: 0,
  };
  if (args.metadata) row.metadata = args.metadata;
  if (args.platform && args.platform !== "app") row.platform = args.platform;
  if (args.clientMessageId) row.client_message_id = args.clientMessageId;
  if (args.clientCreatedAt) row.created_at = args.clientCreatedAt;

  const { data: inserted, error } = await supabase
    .from("messages")
    .insert(row)
    .select("id, created_at")
    .single();

  if (error || !inserted) {
    // Race: another concurrent insert beat us to the UNIQUE index. Re-fetch
    // and return as a dedup hit. Postgres SQLSTATE 23505 = unique_violation.
    const isUniqueViolation = error?.code === "23505" || /duplicate key/i.test(error?.message ?? "");
    if (isUniqueViolation && args.clientMessageId) {
      const { data: winner } = await supabase
        .from("messages")
        .select("id, created_at")
        .eq("conversation_id", args.conversationId)
        .eq("client_message_id", args.clientMessageId)
        .maybeSingle();
      if (winner) {
        return dedupReason(winner as { id: string; created_at: string }, "unique_race");
      }
    }
    // Re-throw with the source so the caller's log message names the path.
    throw new Error(
      `[safeInsertUserMessage:${args.source}] insert failed: ${error?.message ?? "no row"}`,
    );
  }

  const insertedTyped = inserted as { id: string; created_at: string };
  void supabase.from("debug_log").insert({
    tag: "MSG_INSERT_NEW",
    message: `${args.source} content="${args.content.slice(0, 60)}" id=${insertedTyped.id}`,
    data: {
      source: args.source,
      conversationId: args.conversationId.slice(0, 8),
      id: insertedTyped.id,
      hasMetadata: !!args.metadata,
      hasClientMessageId: !!args.clientMessageId,
    },
  });

  return {
    id: insertedTyped.id,
    created_at: insertedTyped.created_at,
    deduped: false,
  };
}
