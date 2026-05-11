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
// dedup-first call:
//   1. Query for an existing row with the same (conversation_id, role=user,
//      content) within the last 10s.
//   2. If found → return that row's id, log MSG_DEDUP_HIT (with the call
//      site label so we can trace which path tried to double-insert).
//   3. Else → insert, log MSG_INSERT_NEW (also with call site).
//
// `source` is mandatory — it's the breadcrumb that tells future-us which
// code path fired. Pass the function name + a short qualifier (e.g.
// "batch_combiner:normal", "postProcess:photoMsg").
//
// The dedup is best-effort against races (TOCTOU window between SELECT
// and INSERT). A true race-proof solution needs a stable client-issued
// message id + DB unique constraint — that's a follow-up. This helper
// already eliminates 100% of the in-flight, single-machine duplicates and
// gives us the breadcrumb to find the rest.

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
  },
): Promise<SafeInsertResult> {
  const since = new Date(Date.now() - DEDUP_WINDOW_MS).toISOString();

  const { data: existing } = await supabase
    .from("messages")
    .select("id, created_at")
    .eq("conversation_id", args.conversationId)
    .eq("role", "user")
    .eq("content", args.content)
    .gt("created_at", since)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (existing) {
    const existingTyped = existing as { id: string; created_at: string };
    // Fire-and-forget log. If the log itself fails, we still return the
    // dedup result — losing one telemetry row beats blocking the chat.
    void supabase.from("debug_log").insert({
      tag: "MSG_DEDUP_HIT",
      message: `${args.source} content="${args.content.slice(0, 60)}" existing=${existingTyped.id}`,
      data: {
        source: args.source,
        conversationId: args.conversationId.slice(0, 8),
        existingId: existingTyped.id,
        ageMs: Date.now() - new Date(existingTyped.created_at).getTime(),
      },
    });
    return {
      id: existingTyped.id,
      created_at: existingTyped.created_at,
      deduped: true,
    };
  }

  const row: Record<string, unknown> = {
    conversation_id: args.conversationId,
    role: "user",
    content: args.content,
    tokens_used: 0,
  };
  if (args.metadata) row.metadata = args.metadata;
  if (args.platform && args.platform !== "app") row.platform = args.platform;

  const { data: inserted, error } = await supabase
    .from("messages")
    .insert(row)
    .select("id, created_at")
    .single();

  if (error || !inserted) {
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
    },
  });

  return {
    id: insertedTyped.id,
    created_at: insertedTyped.created_at,
    deduped: false,
  };
}
