// Deno tests for safeInsertUserMessage.
// Run: deno test --no-check --allow-read --allow-env supabase/functions/_shared/message_insert.test.ts
//
// Pins the contract that closes the 2026-05-11 "Отдыхаю загородом" dup:
//   - clientMessageId dedup (path 1)
//   - content + 10s window dedup (path 2, legacy fallback)
//   - row insert when nothing matches
//   - clientCreatedAt becomes the row's created_at when provided
//   - unique_violation race re-fetches and returns the winner
//
// Mocks SupabaseClient with a minimal chain that records what was asked.

import { assertEquals } from "jsr:@std/assert@1";
import { safeInsertUserMessage } from "./message_insert.ts";

// ─── Fake SupabaseClient ───────────────────────────────────────────────────
// Builders call:
//   supabase.from(table).select(cols).eq(...).eq(...).maybeSingle()
//   supabase.from("messages").insert(row).select(cols).single()
//   supabase.from("debug_log").insert({...})  (fire-and-forget)
//
// We feed canned responses keyed by call sequence + the call site that
// matters: dedup SELECTs vs the final INSERT.

interface Captured {
  table: string;
  op: string;
  row?: Record<string, unknown>;
  filters: Array<[string, unknown]>;
}

function makeClient(opts: {
  selectByCmid?: { id: string; created_at: string } | null;
  selectByContent?: { id: string; created_at: string } | null;
  insertResult?:
    | { data: { id: string; created_at: string }; error: null }
    | { data: null; error: { code: string; message: string } };
  insertRaceRecovery?: { id: string; created_at: string } | null;
}) {
  const captured: Captured[] = [];
  // Track whether we've already served the cmid SELECT — second SELECT on
  // messages is always the race-recovery (post-insert) fetch.
  let cmidLookupServed = false;

  function buildChain(table: string, op: string): unknown {
    const cap: Captured = { table, op, filters: [] };
    captured.push(cap);
    const chain: Record<string, unknown> = {};
    chain.select = (_cols: string) => chain;
    chain.eq = (col: string, val: unknown) => {
      cap.filters.push([col, val]);
      return chain;
    };
    chain.gt = (col: string, val: unknown) => {
      cap.filters.push([`gt:${col}`, val]);
      return chain;
    };
    chain.order = (_col: string, _opts: unknown) => chain;
    chain.limit = (_n: number) => chain;
    chain.maybeSingle = () => {
      if (table === "messages" && op === "select") {
        // Discriminate by filter shape: cmid path filters on client_message_id,
        // content path filters on role + content.
        const filterCols = cap.filters.map((f) => f[0]);
        if (filterCols.includes("client_message_id")) {
          if (!cmidLookupServed) {
            cmidLookupServed = true;
            return Promise.resolve({
              data: opts.selectByCmid ?? null,
              error: null,
            });
          }
          // Second cmid SELECT = race recovery
          return Promise.resolve({
            data: opts.insertRaceRecovery ?? null,
            error: null,
          });
        }
        // Filters on role/content → content-window dedup path
        return Promise.resolve({
          data: opts.selectByContent ?? null,
          error: null,
        });
      }
      return Promise.resolve({ data: null, error: null });
    };
    chain.single = () => {
      if (table === "messages" && op === "insert") {
        return Promise.resolve(opts.insertResult ?? { data: null, error: null });
      }
      return Promise.resolve({ data: null, error: null });
    };
    return chain;
  }

  return {
    client: {
      from(table: string) {
        return {
          select(cols: string) {
            const chain = buildChain(table, "select") as Record<string, unknown>;
            (chain as { select: (c: string) => unknown }).select(cols);
            return chain;
          },
          insert(row: Record<string, unknown>) {
            const chain = buildChain(table, "insert") as Record<string, unknown> & { row?: unknown };
            const cap = captured[captured.length - 1];
            cap.row = row;
            return chain;
          },
        };
      },
    },
    captured,
  };
}

// ─── Dedup by clientMessageId ──────────────────────────────────────────────

Deno.test("safeInsertUserMessage: dedup hit by clientMessageId → no insert", async () => {
  const { client, captured } = makeClient({
    selectByCmid: { id: "existing-1", created_at: "2026-05-15T10:00:00Z" },
  });
  // deno-lint-ignore no-explicit-any
  const result = await safeInsertUserMessage(client as any, {
    conversationId: "conv-1",
    content: "hi",
    clientMessageId: "uuid-abc",
    source: "test:cmid",
  });
  assertEquals(result.deduped, true);
  assertEquals(result.id, "existing-1");
  // No insert into messages (only debug_log fire-and-forget allowed)
  const messageInserts = captured.filter((c) =>
    c.table === "messages" && c.op === "insert"
  );
  assertEquals(messageInserts.length, 0);
});

// ─── Dedup by content within 10s ───────────────────────────────────────────

Deno.test("safeInsertUserMessage: no clientMessageId → falls back to content+10s dedup", async () => {
  const { client, captured } = makeClient({
    selectByContent: { id: "existing-2", created_at: "2026-05-15T10:00:00Z" },
  });
  // deno-lint-ignore no-explicit-any
  const result = await safeInsertUserMessage(client as any, {
    conversationId: "conv-1",
    content: "hi",
    source: "test:content",
  });
  assertEquals(result.deduped, true);
  assertEquals(result.id, "existing-2");
  const messageInserts = captured.filter((c) =>
    c.table === "messages" && c.op === "insert"
  );
  assertEquals(messageInserts.length, 0);
});

// ─── Honor clientCreatedAt on insert ──────────────────────────────────────
//
// This pins the P0 contract: when the client passes its tap time, the row
// is stamped with that exact value (not Postgres default `now()`). Closes
// the rapid-fire reorder-after-reload class of bug.

Deno.test("safeInsertUserMessage: inserts with clientCreatedAt as created_at", async () => {
  const { client, captured } = makeClient({
    selectByCmid: null,
    selectByContent: null,
    insertResult: {
      data: { id: "new-1", created_at: "2026-05-15T10:00:00.123Z" },
      error: null,
    },
  });
  // deno-lint-ignore no-explicit-any
  const result = await safeInsertUserMessage(client as any, {
    conversationId: "conv-1",
    content: "hi",
    clientMessageId: "uuid-xyz",
    clientCreatedAt: "2026-05-15T10:00:00.123Z",
    source: "test:created",
  });
  assertEquals(result.deduped, false);
  const messageInsert = captured.find((c) =>
    c.table === "messages" && c.op === "insert"
  );
  if (!messageInsert) throw new Error("expected an insert into messages");
  // The row passed to .insert() carries created_at from the client
  assertEquals(messageInsert.row?.created_at, "2026-05-15T10:00:00.123Z");
  assertEquals(messageInsert.row?.client_message_id, "uuid-xyz");
});

Deno.test("safeInsertUserMessage: omitting clientCreatedAt → no created_at in row (Postgres default fires)", async () => {
  const { client, captured } = makeClient({
    selectByCmid: null,
    selectByContent: null,
    insertResult: {
      data: { id: "new-2", created_at: "2026-05-15T10:00:00Z" },
      error: null,
    },
  });
  // deno-lint-ignore no-explicit-any
  await safeInsertUserMessage(client as any, {
    conversationId: "conv-1",
    content: "hi",
    source: "test:default-created",
  });
  const messageInsert = captured.find((c) =>
    c.table === "messages" && c.op === "insert"
  );
  if (!messageInsert) throw new Error("expected an insert into messages");
  // No created_at key — Postgres column default `now()` will fire server-side
  assertEquals("created_at" in (messageInsert.row ?? {}), false);
});

// ─── unique_violation race ─────────────────────────────────────────────────
//
// Two concurrent inserts: SELECT-then-INSERT TOCTOU. Path 1 dedup runs,
// finds nothing, attempts the insert. Race lost — Postgres returns
// SQLSTATE 23505. Helper re-SELECTs by client_message_id and returns the
// winner. No double-row in DB.

Deno.test("safeInsertUserMessage: race lost (23505) → re-fetches and returns winner as dedup", async () => {
  const { client } = makeClient({
    selectByCmid: null, // first dedup attempt: miss
    selectByContent: null,
    insertResult: {
      data: null,
      error: {
        code: "23505",
        message: 'duplicate key value violates unique constraint "messages_client_message_id_key"',
      },
    },
    insertRaceRecovery: { id: "winner-1", created_at: "2026-05-15T10:00:00Z" },
  });
  // deno-lint-ignore no-explicit-any
  const result = await safeInsertUserMessage(client as any, {
    conversationId: "conv-1",
    content: "hi",
    clientMessageId: "uuid-race",
    source: "test:race",
  });
  assertEquals(result.deduped, true);
  assertEquals(result.id, "winner-1");
});

// ─── Insert failure without race recovery ─────────────────────────────────

Deno.test("safeInsertUserMessage: insert failure without clientMessageId race recovery → throws", async () => {
  const { client } = makeClient({
    selectByCmid: null,
    selectByContent: null,
    insertResult: {
      data: null,
      error: { code: "OTHER", message: "boom" },
    },
  });
  let threw = false;
  try {
    // deno-lint-ignore no-explicit-any
    await safeInsertUserMessage(client as any, {
      conversationId: "conv-1",
      content: "hi",
      source: "test:fail",
    });
  } catch (e) {
    threw = true;
    assertEquals(String(e).includes("test:fail"), true);
  }
  assertEquals(threw, true, "expected throw on non-race insert failure");
});
