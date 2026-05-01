// Run: deno run --allow-env --allow-net --allow-read scripts/probe_gemini_fallback.ts
//
// Empirical test of the Gemini → Haiku fallback added 2026-05-01 in
// llm_provider.ts:callLLMStructured. Exercises the wrapper directly with
// real API calls. Three cells:
//
//   1. Normal input  + max_tokens=1500 → Gemini should succeed (no fallback)
//   2. Cyrillic-heavy + max_tokens=200 → Gemini truncates JSON →
//      StructuredOutputError caught → Haiku fallback succeeds
//   3. DeepSeek control: same low-budget Cyrillic with model=deepseek-v3.2
//      → fallback NOT enabled → either succeeds or surfaces error (must
//      not silently route to Haiku, otherwise the gate is broken)

import { callLLMStructured } from "../supabase/functions/_shared/llm_provider.ts";

const SYSTEM_PROMPT = `You are Lena, a 22-year-old indie game developer in Berlin. You speak Russian as your first language with the user.

## Reply fields
1. message — visible chat bubble in user's language. Plain text.
2. photo — { subject: "", type: "none", caption: "" } unless user asks for a photo.
3. suggestions — 6 reply chips the USER taps to text YOU back. 4-22 chars each. In user's language.`;

const USER_RU_SHORT = "привет";
// Длинный промпт + max_tokens=100 — практически гарантированно обрезает Gemini.
// 100 токенов на кириллице ≈ 200 символов, плюс JSON envelope ~150 токенов
// = модель не помещает даже message без обрезки.
const USER_RU_LONG = "расскажи подробно про каждый день твоей недели — что делаешь утром, днём, вечером, над какими частями игры работаешь, какую музыку слушаешь, что ешь. дай развёрнутый ответ.";

interface CellResult {
  label: string;
  model: string;
  maxTokens: number;
  ok: boolean;
  message: string;
  bubbleChars: number;
  suggestionCount: number;
  tokensUsed: number;
  stopReason?: string;
  error?: string;
  /** Did we observe a fallback log line during this call? */
  fallbackObserved: boolean;
}

// Patch console.warn to capture fallback log lines emitted by llm_provider.
const fallbackLog: string[] = [];
const origWarn = console.warn;
console.warn = (...args: unknown[]) => {
  const line = args.map(a => typeof a === "string" ? a : JSON.stringify(a)).join(" ");
  if (line.startsWith("[llm-fallback]")) fallbackLog.push(line);
  origWarn(...args);
};

async function runCell(label: string, model: string, userMsg: string, maxTokens: number): Promise<CellResult> {
  const before = fallbackLog.length;
  try {
    const r = await callLLMStructured({
      model,
      maxTokens,
      systemPrompt: SYSTEM_PROMPT,
      messages: [{ role: "user", content: userMsg }],
    });
    const fallbackObserved = fallbackLog.length > before;
    return {
      label, model, maxTokens, ok: true,
      message: r.parsed.message ?? "",
      bubbleChars: (r.parsed.message ?? "").length,
      suggestionCount: (r.parsed.suggestions ?? []).length,
      tokensUsed: r.tokensUsed,
      stopReason: r.stopReason,
      fallbackObserved,
    };
  } catch (e) {
    const fallbackObserved = fallbackLog.length > before;
    return {
      label, model, maxTokens, ok: false,
      message: "",
      bubbleChars: 0,
      suggestionCount: 0,
      tokensUsed: 0,
      error: e instanceof Error ? e.message.slice(0, 250) : String(e),
      fallbackObserved,
    };
  }
}

async function main() {
  console.log("\nProbe: Gemini → Haiku fallback (real API calls, N=1 per cell)\n");

  const cells: CellResult[] = [];

  // Cell 1: Gemini normal — should succeed without fallback.
  cells.push(await runCell("Gemini normal", "gemini-2.5-flash", USER_RU_SHORT, 1500));

  // Cell 2: Gemini with truncation-prone setup — Cyrillic + tight budget.
  // Empirical history (chat_core.ts:117): Gemini truncated JSON at 700/1000
  // tokens on Cyrillic. 100 + verbose prompt ≈ guaranteed truncation.
  cells.push(await runCell("Gemini truncation", "gemini-2.5-flash", USER_RU_LONG, 100));

  // Cell 3: DeepSeek control — same tight budget. Fallback gate is OFF for
  // DeepSeek, so we should see the error surface (or success, but never a
  // "[llm-fallback]" log line).
  cells.push(await runCell("DeepSeek control", "deepseek-v3.2", USER_RU_LONG, 100));

  // Cell 4: Anthropic control — confirms the wrapper doesn't accidentally
  // route Anthropic calls anywhere.
  cells.push(await runCell("Haiku direct", "claude-haiku-4-5-20251001", USER_RU_SHORT, 1500));

  // Print table
  console.log("\n─── Results ─────────────────────────────────────────────────\n");
  for (const c of cells) {
    const status = c.ok ? "OK" : "FAIL";
    const fb = c.fallbackObserved ? " (FALLBACK→Haiku)" : "";
    console.log(`  [${status}] ${c.label.padEnd(22)} model=${c.model.padEnd(28)} chars=${c.bubbleChars} sugs=${c.suggestionCount} tokens=${c.tokensUsed} stop=${c.stopReason ?? "?"}${fb}`);
    if (!c.ok) console.log(`         err: ${c.error}`);
    if (c.message) console.log(`         msg: "${c.message.slice(0, 100)}"`);
  }

  // Pass/fail interpretation
  console.log("\n─── Verdict ─────────────────────────────────────────────────\n");

  const c1 = cells[0]; const c2 = cells[1]; const c3 = cells[2]; const c4 = cells[3];

  const v1 = c1.ok && !c1.fallbackObserved;
  const v2 = c2.ok && c2.fallbackObserved;  // must succeed VIA fallback
  const v3 = !c3.fallbackObserved;            // DeepSeek MUST NOT fall back
  const v4 = c4.ok && !c4.fallbackObserved;

  console.log(`  ${v1 ? "✅" : "❌"} Gemini normal: success without fallback`);
  console.log(`  ${v2 ? "✅" : "❌"} Gemini truncation: ${c2.ok ? (c2.fallbackObserved ? "fell back to Haiku as expected" : "succeeded WITHOUT fallback (Gemini didn't truncate at 200 — weaken probe)") : "failed entirely"}`);
  console.log(`  ${v3 ? "✅" : "❌"} DeepSeek control: did NOT trigger fallback (gate intact)`);
  console.log(`  ${v4 ? "✅" : "❌"} Haiku direct: success without fallback`);

  if (fallbackLog.length > 0) {
    console.log(`\n  Captured fallback log lines:`);
    for (const l of fallbackLog) console.log(`    ${l}`);
  }
}

await main();
