// supabase/functions/_shared/edge_log.ts
//
// Uniform ENTRY / STEP / EXIT / CRASH logging for edge functions.
//
// Why: 503s and stuck-state bugs are impossible to diagnose without knowing
// (a) whether the function actually started, (b) which step it died at, and
// (c) the full error. Without ENTRY logs, an infrastructure 503 (router never
// reached the worker) looks identical to a function-side crash. Adding these
// uniformly across all edge functions makes the next bug provable from logs
// instead of theorized.
//
// Usage at the top of a handler:
//   const log = createEdgeLogger("generate-character", req);
//   await log.entry({ ... });
//   try {
//     await log.step("auth_done");
//     ...
//     await log.exit({ status: 200 });
//     return jsonResponse(...);
//   } catch (err) {
//     await log.crash(err);
//     throw err;
//   }

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

let _sb: ReturnType<typeof createClient> | null = null;
function _getClient(): ReturnType<typeof createClient> | null {
  if (_sb) return _sb;
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) return null;
  _sb = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
  return _sb;
}

export interface EdgeLogger {
  /** First line of the handler. Logs that the function actually booted. */
  entry: (data?: Record<string, unknown>) => Promise<void>;
  /** Mid-flight checkpoint. Use around external API calls + DB writes. */
  step: (name: string, data?: Record<string, unknown>) => Promise<void>;
  /** Last line of the handler (success path). Logs total duration. */
  exit: (data?: Record<string, unknown>) => Promise<void>;
  /** Top-level catch block. Logs error + stack, never throws. */
  crash: (err: unknown, data?: Record<string, unknown>) => Promise<void>;
  /** Manual ad-hoc log entry, same shape as the others. */
  log: (level: string, data?: Record<string, unknown>) => Promise<void>;
  /** Milliseconds since `entry()` was called — handy for inline timing. */
  elapsed: () => number;
}

/**
 * Build a logger bound to one edge function invocation.
 *
 * `fn` is the function name (`"generate-character"`, etc) — it's stamped on
 * every row so we can filter `debug_log` by function in SQL. `req` is used
 * to lift method/url/auth-presence into the entry log without exposing the
 * Authorization header itself.
 */
export function createEdgeLogger(
  fn: string,
  req?: Request,
): EdgeLogger {
  const reqId = crypto.randomUUID().slice(0, 8); // short id for grepping
  const t0 = Date.now();

  const reqMeta = req
    ? {
        method: req.method,
        url: new URL(req.url).pathname,
        hasAuth: req.headers.has("Authorization"),
      }
    : {};

  const insert = async (
    level: string,
    data?: Record<string, unknown>,
  ): Promise<void> => {
    const sb = _getClient();
    if (!sb) return;
    try {
      // Cast: supabase-js v2 generics resolve `from("debug_log").insert(...)`
      // to `never` because the inferred Database type doesn't include
      // debug_log columns. The DB shape is well-known and stable; the cast
      // unblocks deno check across all edge functions that bundle this
      // helper (chat-stream, etc.). Switch to a typed Database<> generic
      // when we wire one in centrally.
      const row: Record<string, unknown> = {
        tag: `EDGE:${fn}`,
        message: level,
        data: {
          reqId,
          fn,
          ms: Date.now() - t0,
          ...data,
        },
      };
      // deno-lint-ignore no-explicit-any
      await sb.from("debug_log").insert(row as any);
    } catch (err) {
      // Logging must never break the handler.
      console.error(`[edge_log] ${fn}:${level} insert failed:`, err);
    }
  };

  return {
    entry: (data) =>
      insert("ENTRY", { ...reqMeta, ...(data ?? {}) }),
    step: (name, data) => insert(`STEP:${name}`, data),
    exit: (data) => insert("EXIT", data),
    crash: async (err, data) => {
      const e = err as Error | undefined;
      const msg = e?.message ?? String(err);
      const stack = e?.stack?.slice(0, 1500);
      console.error(`[${fn}] CRASH:`, msg, stack);
      await insert("CRASH", {
        error: msg.slice(0, 500),
        stack,
        ...(data ?? {}),
      });
    },
    log: (level, data) => insert(level, data),
    elapsed: () => Date.now() - t0,
  };
}
