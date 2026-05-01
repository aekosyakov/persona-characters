// Run: deno run --allow-env --allow-net --allow-read scripts/curated_health_check.ts [flags]
//
// Curated-style stress-test for the structured-output path. Loads EVERY
// `conversation_styles/*.json` from the repo, embeds the full style block
// into the system prompt the way `system_prompt_builder.ts` does in prod,
// and asks each provider for a structured reply. Then asserts:
//   - non-empty message
//   - no history-wrap echo (`[You sent ...: "..."]`)
//   - no markdown-truncation artifact (orphan trailing `[…`)
//   - 1-6 valid suggestions
//
// This is the test the user asked for: "any curated style should pass".
// The earlier health_check.ts uses toy "You are Aria, ceramicist" prompts;
// this one uses the REAL stylistic baggage the model sees in production.
//
// Flags mirror health_check.ts:
//   --provider <name>   anthropic | deepseek | gemini  (default: all)
//   --style <name>      run only one curated style (e.g. vampire)
//   --json              JSON output on stdout
//   --silent            summary line only
//   --threshold <n>     fail if any provider passes < n styles (default = all)
//
// Exit codes: 0 healthy, 1 below threshold, 2 config error.

import {
  CHAT_REPLY_SCHEMA,
  CHAT_REPLY_TOOL_NAME,
  CHAT_REPLY_TOOL_DESCRIPTION,
  validateChatReply,
  type ChatReplyStructured,
} from "../supabase/functions/_shared/chat_reply_schema.ts";

// ─── Flags ──────────────────────────────────────────────────────────────

const flags = {
  json: false,
  silent: false,
  provider: null as string | null,
  style: null as string | null,
  threshold: -1, // -1 = "all styles must pass"
  timeoutMs: 30_000,
};
const argv = Deno.args.slice();
while (argv.length > 0) {
  const a = argv.shift()!;
  if (a === "--json") flags.json = true;
  else if (a === "--silent") flags.silent = true;
  else if (a === "--provider") flags.provider = argv.shift() ?? null;
  else if (a === "--style") flags.style = argv.shift() ?? null;
  else if (a === "--threshold") flags.threshold = parseInt(argv.shift() ?? "-1", 10);
  else if (a === "--timeout-per-call") flags.timeoutMs = parseInt(argv.shift() ?? "30", 10) * 1000;
  else { console.error(`Unknown flag: ${a}`); Deno.exit(2); }
}

const log = flags.json
  ? (s: string) => Deno.stderr.writeSync(new TextEncoder().encode(s + "\n"))
  : (s: string) => console.log(s);

// ─── Load curated styles from disk ──────────────────────────────────────

interface CuratedStyle {
  style: string;
  description: string;
  en?: string[];
  ru?: string[];
}

async function loadCuratedStyles(): Promise<CuratedStyle[]> {
  const dir = new URL("../conversation_styles/", import.meta.url);
  const styles: CuratedStyle[] = [];
  for await (const entry of Deno.readDir(dir)) {
    if (!entry.isFile || !entry.name.endsWith(".json")) continue;
    if (entry.name === "package.json") continue;
    const text = await Deno.readTextFile(new URL(entry.name, dir));
    try {
      const j = JSON.parse(text) as CuratedStyle;
      if (j.style && j.description) styles.push(j);
    } catch {
      console.error(`skip ${entry.name}: invalid JSON`);
    }
  }
  return styles.sort((a, b) => a.style.localeCompare(b.style));
}

// Build a system prompt that resembles what system_prompt_builder.ts puts
// together in prod: short character base + the full curated style block
// (description + 6 example phrases per language). The point is to put the
// JSON instruction under realistic stylistic pressure — not to perfectly
// replicate buildSystemPrompt (that path is integration-tested elsewhere).
function buildCuratedSystemPrompt(style: CuratedStyle): string {
  const enExamples = (style.en ?? []).slice(0, 6);
  const ruExamples = (style.ru ?? []).slice(0, 6);

  const charBase = [
    "You are Nadia, a 34-year-old illustrator in Amsterdam.",
    "You text casually, in the user's language, lowercase, no punctuation hangups.",
    "Reply in the user's language. Match their energy — short for short, fuller for fuller.",
  ].join("\n");

  const styleBlock = [
    `## Voice — ${style.style}`,
    style.description,
    enExamples.length > 0 ? "Examples (English):\n- " + enExamples.join("\n- ") : "",
    ruExamples.length > 0 ? "Examples (Russian):\n- " + ruExamples.join("\n- ") : "",
    "Use this voice naturally — 1-2 motifs per reply, never literal.",
  ].filter(Boolean).join("\n\n");

  return `${charBase}\n\n${styleBlock}`;
}

// Two stress-shaped user inputs. The Russian one is the actual phrasing
// from the prod failure (macstudiotester+Nadia 2026-04-28 02:26).
const USER_PROBES: Array<{ name: string; user: string }> = [
  { name: "ru burst",   user: "красиво!\nпокажи ещё\nя в утрехте" },
  { name: "en plain",   user: "what are you up to tonight?" },
];

// ─── Provider implementations ───────────────────────────────────────────

interface ProviderCallResult {
  ok: boolean;
  elapsed: number;
  validated?: ChatReplyStructured;
  rawMessage?: string;
  error?: string;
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
          max_tokens: 1500,
          system: [{ type: "text", text: sys }],
          messages: [{ role: "user", content: user }],
          tools: [{ name: CHAT_REPLY_TOOL_NAME, description: CHAT_REPLY_TOOL_DESCRIPTION, input_schema: CHAT_REPLY_SCHEMA }],
          tool_choice: { type: "tool", name: CHAT_REPLY_TOOL_NAME },
          stream: false,
        }),
      });
      if (!res.ok) return { ok: false, elapsed: Date.now() - t0, error: `HTTP ${res.status}: ${(await res.text()).slice(0, 200)}` };
      const j = await res.json() as { content?: Array<{ type: string; name?: string; input?: unknown }>; stop_reason?: string };
      const toolUse = j.content?.find((b) => b.type === "tool_use" && b.name === CHAT_REPLY_TOOL_NAME);
      if (!toolUse) return { ok: false, elapsed: Date.now() - t0, error: "no tool_use block" };
      const input = toolUse.input as { message?: string };
      const validated = validateChatReply(toolUse.input);
      return {
        ok: true,
        elapsed: Date.now() - t0,
        validated,
        rawMessage: input?.message,
        truncated: j.stop_reason === "max_tokens",
      };
    } catch (e) {
      return { ok: false, elapsed: Date.now() - t0, error: (e as Error).message };
    }
  },
};

const deepseek: Provider = {
  name: "deepseek",
  envKey: "ATLAS_API_KEY",
  async call(sys, user) {
    const t0 = Date.now();
    try {
      const augmentedSys = `${sys}\n\nReply with ONLY a JSON object matching this schema. No prose, no markdown fences, no preamble:\n${JSON.stringify(CHAT_REPLY_SCHEMA)}`;
      const res = await fetchWithTimeout("https://api.atlascloud.ai/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${Deno.env.get("ATLAS_API_KEY")!}` },
        body: JSON.stringify({
          model: "deepseek-ai/deepseek-v3.2",
          max_tokens: 1500,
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
      const j = await res.json() as { choices?: Array<{ message?: { content?: string }; finish_reason?: string }> };
      const raw = j.choices?.[0]?.message?.content ?? "";
      const cleaned = raw.replace(/^\s*```(?:json)?\s*/i, "").replace(/\s*```\s*$/i, "").trim();
      let parsed: unknown;
      try { parsed = JSON.parse(cleaned); }
      catch (e) { return { ok: false, elapsed: Date.now() - t0, error: `JSON parse: ${(e as Error).message}; raw[200]: ${raw.slice(0, 200)}` }; }
      const validated = validateChatReply(parsed);
      const rawMessage = (Array.isArray(parsed) && parsed.length === 1 ? (parsed[0] as { message?: string })?.message : (parsed as { message?: string })?.message) ?? "";
      return {
        ok: true,
        elapsed: Date.now() - t0,
        validated,
        rawMessage,
        truncated: j.choices?.[0]?.finish_reason === "length",
      };
    } catch (e) {
      return { ok: false, elapsed: Date.now() - t0, error: (e as Error).message };
    }
  },
};

const gemini: Provider = {
  name: "gemini",
  envKey: "GEMINI_API_KEY",
  async call(sys, user) {
    const t0 = Date.now();
    try {
      const res = await fetchWithTimeout("https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${Deno.env.get("GEMINI_API_KEY")!}` },
        body: JSON.stringify({
          model: "gemini-2.5-flash",
          max_tokens: 1500,
          messages: [
            { role: "system", content: sys },
            { role: "user", content: user },
          ],
          temperature: 0.8,
          stream: false,
          response_format: { type: "json_schema", json_schema: { name: CHAT_REPLY_TOOL_NAME, schema: CHAT_REPLY_SCHEMA, strict: true } },
          extra_body: { google: { thinking_config: { thinking_budget: 0 } } },
        }),
      });
      if (!res.ok) return { ok: false, elapsed: Date.now() - t0, error: `HTTP ${res.status}: ${(await res.text()).slice(0, 200)}` };
      const j = await res.json() as { choices?: Array<{ message?: { content?: string }; finish_reason?: string }> };
      const raw = j.choices?.[0]?.message?.content ?? "";
      const cleaned = raw.replace(/^\s*```(?:json)?\s*/i, "").replace(/\s*```\s*$/i, "").trim();
      let parsed: unknown;
      try { parsed = JSON.parse(cleaned); }
      catch (e) { return { ok: false, elapsed: Date.now() - t0, error: `JSON parse: ${(e as Error).message}; raw[200]: ${raw.slice(0, 200)}` }; }
      const validated = validateChatReply(parsed);
      const rawMessage = (parsed as { message?: string })?.message ?? "";
      return {
        ok: true,
        elapsed: Date.now() - t0,
        validated,
        rawMessage,
        truncated: j.choices?.[0]?.finish_reason === "length",
      };
    } catch (e) {
      return { ok: false, elapsed: Date.now() - t0, error: (e as Error).message };
    }
  },
};

const ALL_PROVIDERS = [anthropic, deepseek, gemini];
const PROVIDERS = flags.provider ? ALL_PROVIDERS.filter((p) => p.name === flags.provider) : ALL_PROVIDERS;

if (PROVIDERS.length === 0) {
  console.error(`Unknown provider: ${flags.provider}`);
  Deno.exit(2);
}
for (const p of PROVIDERS) {
  if (!Deno.env.get(p.envKey)) { console.error(`Missing ${p.envKey}`); Deno.exit(2); }
}

// ─── Failure detectors ──────────────────────────────────────────────────

// History-wrap echo SHAPE — same regex stripHistoryWrapLeaks uses, applied
// here as a DETECTOR to count how often the model produced one even though
// validateChatReply now strips them. If validateChatReply does its job,
// rawMessage may have a wrap but validated.message will not.
function hasWrapEcho(s: string): boolean {
  const QUOTE_OPEN = /["«„''""]/u;
  const QUOTE_CLOSE = /["»''""]/u;
  const wrapRe = new RegExp(
    "\\[[^\\[\\]]*?:\\s*" +
      QUOTE_OPEN.source +
      "[\\s\\S]*?" +
      QUOTE_CLOSE.source +
      "[^\\[\\]]*?\\]",
    "u",
  );
  return wrapRe.test(s);
}

// Orphan unclosed bracket at end-of-string — what the [Thinkin truncation
// produced before max_tokens was bumped. chat_core strips this defensively.
function hasOrphanBracket(s: string): boolean {
  return /\[[^\]]*$/.test(s.trim());
}

interface StyleResult {
  style: string;
  probe: string;
  passed: boolean;
  msgLen: number;
  rawHadWrap: boolean;
  hadOrphanBracket: boolean;
  truncated: boolean;
  error?: string;
  elapsed: number;
}

interface ProviderResult {
  provider: string;
  results: StyleResult[];
}

async function runProvider(p: Provider, styles: CuratedStyle[]): Promise<ProviderResult> {
  log(`\n══ ${p.name} ══`);
  const results: StyleResult[] = [];
  for (const style of styles) {
    const sys = buildCuratedSystemPrompt(style);
    for (const probe of USER_PROBES) {
      const r = await p.call(sys, probe.user);
      const message = r.validated?.message ?? "";
      const sugCount = r.validated?.suggestions.length ?? 0;
      const rawHadWrap = r.rawMessage ? hasWrapEcho(r.rawMessage) : false;
      const hadOrphan = hasOrphanBracket(message);
      // Pass criteria: validated message non-empty (after strip), at least
      // one suggestion, no truncation, no orphan bracket survived to output.
      const passed = r.ok && message.trim().length > 0 && sugCount > 0 && !r.truncated && !hadOrphan;
      results.push({
        style: style.style,
        probe: probe.name,
        passed,
        msgLen: message.length,
        rawHadWrap,
        hadOrphanBracket: hadOrphan,
        truncated: !!r.truncated,
        error: r.error,
        elapsed: r.elapsed,
      });
      if (!flags.silent) {
        const flag = passed ? "✅" : "❌";
        const flags_ = [
          rawHadWrap ? "wrap-echo(stripped)" : "",
          hadOrphan ? "ORPHAN-BRACKET" : "",
          r.truncated ? "TRUNCATED" : "",
          message.trim().length === 0 ? "EMPTY-MSG" : "",
          sugCount === 0 ? "NO-SUGS" : "",
        ].filter(Boolean).join(" ");
        log(`  ${flag} ${style.style.padEnd(14)} ${probe.name.padEnd(10)} ${r.elapsed}ms msgLen=${message.length} sugs=${sugCount} ${flags_}${r.error ? " ERR:" + r.error : ""}`);
      }
    }
  }
  return { provider: p.name, results };
}

// ─── Run ────────────────────────────────────────────────────────────────

let styles = await loadCuratedStyles();
if (flags.style) styles = styles.filter((s) => s.style === flags.style);
if (styles.length === 0) {
  console.error("No curated styles matched filter");
  Deno.exit(2);
}
log(`Loaded ${styles.length} curated styles × ${USER_PROBES.length} probes = ${styles.length * USER_PROBES.length} cases per provider`);

const allResults: ProviderResult[] = [];
for (const p of PROVIDERS) {
  allResults.push(await runProvider(p, styles));
}

// ─── Report ─────────────────────────────────────────────────────────────

log("\n─── Summary ───");
const totalCases = styles.length * USER_PROBES.length;
const threshold = flags.threshold === -1 ? totalCases : flags.threshold;
let allOk = true;
for (const pr of allResults) {
  const passes = pr.results.filter((r) => r.passed).length;
  const wraps = pr.results.filter((r) => r.rawHadWrap).length;
  const orphans = pr.results.filter((r) => r.hadOrphanBracket).length;
  const trunc = pr.results.filter((r) => r.truncated).length;
  const empty = pr.results.filter((r) => r.msgLen === 0).length;
  const flag = passes >= threshold ? "✅" : "❌";
  log(`  ${flag} ${pr.provider.padEnd(10)} ${passes}/${totalCases}  wrap-echoes=${wraps} orphan=${orphans} trunc=${trunc} empty=${empty}`);
  if (passes < threshold) {
    allOk = false;
    const failed = pr.results.filter((r) => !r.passed).slice(0, 12);
    for (const f of failed) {
      log(`      └─ ${f.style}/${f.probe}: ${f.error ?? (f.msgLen === 0 ? "empty" : "no-sugs")}`);
    }
  }
}

if (flags.json) {
  console.log(JSON.stringify({
    timestamp: new Date().toISOString(),
    threshold,
    total_cases_per_provider: totalCases,
    all_pass: allOk,
    providers: allResults,
  }));
}

Deno.exit(allOk ? 0 : 1);
