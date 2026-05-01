// Run: deno run --allow-env --allow-net scripts/health_check.ts [flags]
//
// Cron-friendly system health check for the structured-output path of
// every LLM provider in production. Hits each provider's REAL API with
// the 16-input PROBES set (chip-type variants + vampire stress) using its
// empirically-determined winning approach, and reports pass rates.
//
// Flags:
//   --json                 emit a single JSON line on stdout (rest goes to stderr)
//   --provider <name>      run only one provider: anthropic | deepseek | gemini
//   --silent               only print the summary line (skip per-probe rows)
//   --threshold <n>        exit non-zero if any provider passes < n/16 (default 16)
//   --timeout-per-call <s> per-API-call timeout in seconds (default 30)
//
// Exit codes:
//   0  — all providers pass at threshold
//   1  — at least one provider below threshold
//   2  — environment / config error (missing API key)
//
// History:
//   v1: launched 2026-04-27 after the structured-output rollout shipped
//       broken (DeepSeek + Gemini both ignored response_format on prod
//       traffic, Haiku hit max_tokens at 300 with empty suggestions).
//       This script is the canary that should have run BEFORE the deploy.

import { CHAT_REPLY_SCHEMA, CHAT_REPLY_TOOL_NAME, CHAT_REPLY_TOOL_DESCRIPTION, validateChatReply, type ChatReplyStructured } from "../supabase/functions/_shared/chat_reply_schema.ts";
import { PROBES, type ProbeInput } from "./probe_inputs.ts";

// ─── Flags ──────────────────────────────────────────────────────────────

const flags: { json: boolean; silent: boolean; provider: string | null; threshold: number; timeoutMs: number } = {
  json: false,
  silent: false,
  provider: null,
  threshold: PROBES.length,
  timeoutMs: 30_000,
};
const argv = Deno.args.slice();
while (argv.length > 0) {
  const a = argv.shift()!;
  if (a === "--json") flags.json = true;
  else if (a === "--silent") flags.silent = true;
  else if (a === "--provider") flags.provider = argv.shift() ?? null;
  else if (a === "--threshold") flags.threshold = parseInt(argv.shift() ?? "0", 10);
  else if (a === "--timeout-per-call") flags.timeoutMs = parseInt(argv.shift() ?? "30", 10) * 1000;
  else { console.error(`Unknown flag: ${a}`); Deno.exit(2); }
}

// In --json mode, all human output goes to stderr so stdout is parseable.
const log = flags.json ? (s: string) => Deno.stderr.writeSync(new TextEncoder().encode(s + "\n")) : (s: string) => console.log(s);

// ─── Provider implementations ───────────────────────────────────────────

interface ProviderCallResult {
  ok: boolean;
  elapsed: number;
  tokens?: number;
  validated?: ChatReplyStructured;
  error?: string;
  /** Did the model truncate? Even valid JSON can be truncated. */
  truncated?: boolean;
}

interface Provider {
  name: string;
  envKey: string;
  call: (sys: string, user: string) => Promise<ProviderCallResult>;
}

function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
  const ctrl = new AbortController();
  const tid = setTimeout(() => ctrl.abort(), flags.timeoutMs);
  return fetch(url, { ...init, signal: ctrl.signal }).finally(() => clearTimeout(tid));
}

// ─── Anthropic Haiku 4.5 — strict tool_use (winning approach: forced tool_choice) ──
const anthropic: Provider = {
  name: "anthropic",
  envKey: "ANTHROPIC_API_KEY",
  async call(sys, user) {
    const t0 = Date.now();
    try {
      const res = await fetchWithTimeout("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": Deno.env.get("ANTHROPIC_API_KEY")!,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model: "claude-haiku-4-5-20251001",
          max_tokens: 700,
          system: [{ type: "text", text: sys }],
          messages: [{ role: "user", content: user }],
          tools: [{
            name: CHAT_REPLY_TOOL_NAME,
            description: CHAT_REPLY_TOOL_DESCRIPTION,
            input_schema: CHAT_REPLY_SCHEMA,
          }],
          tool_choice: { type: "tool", name: CHAT_REPLY_TOOL_NAME },
          stream: false,
        }),
      });
      if (!res.ok) return { ok: false, elapsed: Date.now() - t0, error: `HTTP ${res.status}: ${(await res.text()).slice(0, 200)}` };
      const j = await res.json() as {
        content?: Array<{ type: string; name?: string; input?: unknown }>;
        usage?: { output_tokens?: number };
        stop_reason?: string;
      };
      const toolUse = j.content?.find((b) => b.type === "tool_use" && b.name === CHAT_REPLY_TOOL_NAME);
      if (!toolUse) return { ok: false, elapsed: Date.now() - t0, error: "no tool_use block in response", tokens: j.usage?.output_tokens };
      return {
        ok: true,
        elapsed: Date.now() - t0,
        tokens: j.usage?.output_tokens,
        validated: validateChatReply(toolUse.input),
        truncated: j.stop_reason === "max_tokens",
      };
    } catch (e) {
      return { ok: false, elapsed: Date.now() - t0, error: (e as Error).message };
    }
  },
};

// ─── DeepSeek V3.2 (Atlas) — winning approach: schema in system + json_object ──
const deepseek: Provider = {
  name: "deepseek",
  envKey: "ATLAS_API_KEY",
  async call(sys, user) {
    const t0 = Date.now();
    try {
      const augmentedSys = `${sys}\n\nReply with ONLY a JSON object matching this schema. No prose, no markdown fences, no preamble:\n${JSON.stringify(CHAT_REPLY_SCHEMA)}`;
      const res = await fetchWithTimeout("https://api.atlascloud.ai/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${Deno.env.get("ATLAS_API_KEY")!}`,
        },
        body: JSON.stringify({
          model: "deepseek-ai/deepseek-v3.2",
          max_tokens: 700,
          messages: [
            { role: "system", content: augmentedSys },
            { role: "user", content: user },
          ],
          temperature: 0.8,
          stream: false,
          response_format: { type: "json_object" },
        }),
      });
      if (!res.ok) return { ok: false, elapsed: Date.now() - t0, error: `HTTP ${res.status}: ${(await res.text()).slice(0, 200)}` };
      const j = await res.json() as { choices?: Array<{ message?: { content?: string }; finish_reason?: string }>; usage?: { completion_tokens?: number } };
      const raw = j.choices?.[0]?.message?.content ?? "";
      const cleaned = raw.replace(/^\s*```(?:json)?\s*/i, "").replace(/\s*```\s*$/i, "").trim();
      let parsed: unknown;
      try {
        parsed = JSON.parse(cleaned);
      } catch (e) {
        return { ok: false, elapsed: Date.now() - t0, error: `JSON parse: ${(e as Error).message}; raw[200]: ${raw.slice(0, 200)}` };
      }
      return {
        ok: true,
        elapsed: Date.now() - t0,
        tokens: j.usage?.completion_tokens,
        validated: validateChatReply(parsed),
        truncated: j.choices?.[0]?.finish_reason === "length",
      };
    } catch (e) {
      return { ok: false, elapsed: Date.now() - t0, error: (e as Error).message };
    }
  },
};

// ─── Gemini 2.5 Flash — winning approach: OpenAI-compat json_schema strict ──
const gemini: Provider = {
  name: "gemini",
  envKey: "GEMINI_API_KEY",
  async call(sys, user) {
    const t0 = Date.now();
    try {
      const res = await fetchWithTimeout("https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${Deno.env.get("GEMINI_API_KEY")!}`,
        },
        body: JSON.stringify({
          model: "gemini-2.5-flash",
          max_tokens: 1000,
          messages: [
            { role: "system", content: sys },
            { role: "user", content: user },
          ],
          temperature: 0.8,
          stream: false,
          response_format: {
            type: "json_schema",
            json_schema: { name: CHAT_REPLY_TOOL_NAME, schema: CHAT_REPLY_SCHEMA, strict: true },
          },
        }),
      });
      if (!res.ok) return { ok: false, elapsed: Date.now() - t0, error: `HTTP ${res.status}: ${(await res.text()).slice(0, 200)}` };
      const j = await res.json() as { choices?: Array<{ message?: { content?: string }; finish_reason?: string }>; usage?: { completion_tokens?: number } };
      const raw = j.choices?.[0]?.message?.content ?? "";
      const cleaned = raw.replace(/^\s*```(?:json)?\s*/i, "").replace(/\s*```\s*$/i, "").trim();
      let parsed: unknown;
      try {
        parsed = JSON.parse(cleaned);
      } catch (e) {
        return { ok: false, elapsed: Date.now() - t0, error: `JSON parse: ${(e as Error).message}; raw[200]: ${raw.slice(0, 200)}` };
      }
      return {
        ok: true,
        elapsed: Date.now() - t0,
        tokens: j.usage?.completion_tokens,
        validated: validateChatReply(parsed),
        truncated: j.choices?.[0]?.finish_reason === "length",
      };
    } catch (e) {
      return { ok: false, elapsed: Date.now() - t0, error: (e as Error).message };
    }
  },
};

const ALL_PROVIDERS = [anthropic, deepseek, gemini];
const PROVIDERS = flags.provider
  ? ALL_PROVIDERS.filter((p) => p.name === flags.provider)
  : ALL_PROVIDERS;

if (PROVIDERS.length === 0) {
  console.error(`Unknown provider: ${flags.provider}. Available: ${ALL_PROVIDERS.map((p) => p.name).join(", ")}`);
  Deno.exit(2);
}

// Validate API keys before running any calls.
for (const p of PROVIDERS) {
  if (!Deno.env.get(p.envKey)) {
    console.error(`Missing env var: ${p.envKey}`);
    Deno.exit(2);
  }
}

// ─── Run ────────────────────────────────────────────────────────────────

interface ProviderResult {
  provider: string;
  passes: number;
  total: number;
  emptySugs: number;
  truncated: number;
  errors: number;
  totalMs: number;
  p50Ms: number;
  p95Ms: number;
  failedProbes: Array<{ name: string; reason: string }>;
}

async function runProvider(p: Provider): Promise<ProviderResult> {
  log(`\n══ ${p.name} ══`);
  const elapsedSamples: number[] = [];
  let passes = 0, emptySugs = 0, truncated = 0, errors = 0;
  const failedProbes: ProviderResult["failedProbes"] = [];

  for (const probe of PROBES) {
    const r = await p.call(probe.systemBase, probe.user);
    elapsedSamples.push(r.elapsed);
    const sugCount = r.validated?.suggestions.length ?? 0;
    const passed = r.ok && sugCount > 0 && !r.truncated;
    if (passed) passes++;
    if (r.ok && sugCount === 0) emptySugs++;
    if (r.truncated) truncated++;
    if (!r.ok) errors++;
    if (!flags.silent) {
      const flag = passed ? "✅" : "❌";
      log(`  ${flag} ${probe.name.padEnd(24)} (${r.elapsed}ms${r.tokens ? ` tok=${r.tokens}` : ""})${r.truncated ? " TRUNCATED" : ""}${r.error ? ` ERR: ${r.error}` : ""}`);
    }
    if (!passed) {
      failedProbes.push({
        name: probe.name,
        reason: r.error ?? (r.truncated ? "truncated" : sugCount === 0 ? "empty suggestions" : "unknown"),
      });
    }
  }

  elapsedSamples.sort((a, b) => a - b);
  const p50 = elapsedSamples[Math.floor(elapsedSamples.length * 0.5)] ?? 0;
  const p95 = elapsedSamples[Math.floor(elapsedSamples.length * 0.95)] ?? 0;
  const totalMs = elapsedSamples.reduce((a, b) => a + b, 0);

  return { provider: p.name, passes, total: PROBES.length, emptySugs, truncated, errors, totalMs, p50Ms: p50, p95Ms: p95, failedProbes };
}

const results: ProviderResult[] = [];
for (const p of PROVIDERS) {
  results.push(await runProvider(p));
}

// ─── Report ─────────────────────────────────────────────────────────────

log("\n─── System Health ───");
for (const r of results) {
  const pct = Math.round((r.passes / r.total) * 100);
  const flag = r.passes >= flags.threshold ? "✅" : r.passes >= r.total * 0.8 ? "⚠️ " : "❌";
  log(`  ${flag} ${r.provider.padEnd(10)} ${r.passes}/${r.total} (${pct}%)  p50=${r.p50Ms}ms  p95=${r.p95Ms}ms  truncated=${r.truncated}  errors=${r.errors}`);
  if (r.failedProbes.length > 0 && !flags.silent) {
    for (const fp of r.failedProbes) log(`      └─ ${fp.name}: ${fp.reason}`);
  }
}

const allPass = results.every((r) => r.passes >= flags.threshold);
log(allPass ? "\n✅ All providers healthy." : `\n❌ At least one provider below threshold (${flags.threshold}/${PROBES.length}).`);

if (flags.json) {
  console.log(JSON.stringify({
    timestamp: new Date().toISOString(),
    threshold: flags.threshold,
    total_inputs: PROBES.length,
    all_pass: allPass,
    providers: results,
  }));
}

Deno.exit(allPass ? 0 : 1);
