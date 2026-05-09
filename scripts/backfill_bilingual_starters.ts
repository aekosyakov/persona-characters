// Run: deno run --allow-env --allow-net --env-file=.env scripts/backfill_bilingual_starters.ts [--limit N] [--dry-run]
//
// One-shot backfill that fills `ugc_params.{greeting_sequence,conversation_starters}_by_lang`
// for UGC characters that were created before the bilingual blob existed
// (Phase B1 lands going forward; this script catches the prior 100 rows).
//
// Strategy:
//   1. SELECT all UGC characters whose ugc_params lacks `greeting_sequence_by_lang`
//      AND has a populated `greeting_sequence` (no point translating an empty array).
//   2. For each character, detect the source language via Cyrillic-regex on
//      the existing greeting/starters — same heuristic the chat_core uses
//      so the labelling is consistent with how chat reads them.
//   3. Translate to the missing language via the same `translateStarters`
//      helper the edge functions use, then UPDATE ugc_params with both slots.
//   4. Write `primary_language` for completeness so future code can tell
//      what was detected.
//
// Idempotent: re-running skips rows that already have `_by_lang`. Safe to
// run mid-deploy; the per-row UPDATE only touches the bilingual fields and
// preserves the legacy single-language ones unchanged.
//
// Why a script and not an edge function: 100 rows × ~3-5s Haiku each is
// 5-8 minutes of work — well past the 150s edge-runtime ceiling. A local
// run completes in one shot and lets us watch progress.

import { translateStarters, type LangPair } from "../supabase/functions/_shared/translate_starters.ts";

// ─── Flags ─────────────────────────────────────────────────────────────────
const args = Deno.args;
const flag = (name: string): string | null => {
  const idx = args.indexOf(`--${name}`);
  return idx >= 0 && idx + 1 < args.length ? args[idx + 1] : null;
};
const dryRun = args.includes("--dry-run");
const limit = parseInt(flag("limit") ?? "0", 10) || 0;

// ─── Env ───────────────────────────────────────────────────────────────────
const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const ANTHROPIC_API_KEY = Deno.env.get("ANTHROPIC_API_KEY");

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
  Deno.exit(2);
}
if (!ANTHROPIC_API_KEY) {
  console.error("Missing ANTHROPIC_API_KEY (translate uses Haiku)");
  Deno.exit(2);
}

// ─── Supabase REST helpers (skip the SDK to avoid pulling esm.sh into a script) ─
async function dbSelectUgc(): Promise<
  Array<{ id: string; name: string | null; ugc_params: Record<string, unknown> | null }>
> {
  const url = `${SUPABASE_URL}/rest/v1/characters` +
    `?select=id,name,ugc_params&source=eq.ugc` +
    // PostgREST: "ugc_params->>greeting_sequence is.not.null" tests JSON path.
    // We can't easily express "lacks key" via REST, so we fetch all UGC
    // rows and filter client-side. 109 rows is trivial.
    "";
  const res = await fetch(url, {
    headers: {
      apikey: SUPABASE_SERVICE_ROLE_KEY!,
      Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
    },
  });
  if (!res.ok) {
    throw new Error(`SELECT failed ${res.status}: ${await res.text()}`);
  }
  return await res.json();
}

async function dbUpdateUgcParams(
  characterId: string,
  ugcParams: Record<string, unknown>,
): Promise<void> {
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/characters?id=eq.${characterId}`,
    {
      method: "PATCH",
      headers: {
        apikey: SUPABASE_SERVICE_ROLE_KEY!,
        Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      body: JSON.stringify({ ugc_params: ugcParams }),
    },
  );
  if (!res.ok) {
    throw new Error(`UPDATE failed ${res.status}: ${await res.text()}`);
  }
}

// ─── Helpers ────────────────────────────────────────────────────────────────
function detectLang(strs: string[]): LangPair {
  return strs.some((s) => /[Ѐ-ӿ]/.test(s)) ? "ru" : "en";
}

// ─── Main ──────────────────────────────────────────────────────────────────
const rows = await dbSelectUgc();
const candidates = rows.filter((r) => {
  const p = (r.ugc_params ?? {}) as Record<string, unknown>;
  const greeting = p.greeting_sequence as string[] | undefined;
  // Already bilingual? Skip.
  if (p.greeting_sequence_by_lang) return false;
  // No greeting at all? Nothing to translate.
  if (!Array.isArray(greeting) || greeting.length === 0) return false;
  return true;
});

console.error(`Found ${candidates.length} characters needing bilingual backfill`);
if (limit > 0) {
  console.error(`Limiting to first ${limit}`);
}

const slice = limit > 0 ? candidates.slice(0, limit) : candidates;

let ok = 0;
let failed = 0;
let skipped = 0;
const t0 = Date.now();

for (let i = 0; i < slice.length; i++) {
  const row = slice[i];
  const params = (row.ugc_params ?? {}) as Record<string, unknown>;
  const greeting = (params.greeting_sequence as string[]) ?? [];
  const starters = (params.conversation_starters as string[]) ?? [];

  const sourceLang = detectLang([...greeting, ...starters]);
  const targetLang: LangPair = sourceLang === "ru" ? "en" : "ru";
  const tag = `[${i + 1}/${slice.length}] ${row.id.slice(0, 8)} ${row.name ?? "?"} (${sourceLang}→${targetLang})`;

  if (dryRun) {
    console.log(`${tag} DRY-RUN`);
    skipped++;
    continue;
  }

  try {
    // 11 legacy rows have only greeting_sequence and no conversation_starters
    // (created before the enrich path wrote starters). For those we still
    // localise the greeting; starters_by_lang stays absent and the legacy
    // single-language fallback in moderate-content kicks in for the chip
    // rendering. Better than leaving the greeting hardcoded English.
    const hasStarters = Array.isArray(starters) && starters.length > 0;

    const localised = await translateStarters({
      sourceLang,
      targetLang,
      characterName: row.name ?? "",
      greetingSequence: greeting,
      conversationStarters: hasStarters ? starters : [],
    });

    const greetingByLang =
      (params.greeting_sequence_by_lang as Record<string, unknown> | undefined) ?? {};
    greetingByLang[sourceLang] = greeting;
    greetingByLang[targetLang] = localised.greetingSequence;

    const newParams: Record<string, unknown> = {
      ...params,
      greeting_sequence_by_lang: greetingByLang,
      primary_language: sourceLang,
    };

    if (hasStarters) {
      const startersByLang =
        (params.conversation_starters_by_lang as Record<string, unknown> | undefined) ?? {};
      startersByLang[sourceLang] = starters;
      startersByLang[targetLang] = localised.conversationStarters;
      newParams.conversation_starters_by_lang = startersByLang;
    }

    await dbUpdateUgcParams(row.id, newParams);
    console.log(`${tag} OK${hasStarters ? "" : " (greeting-only)"}`);
    ok++;
  } catch (err) {
    console.error(`${tag} FAILED: ${err}`);
    failed++;
  }
}

const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
console.error(`Done in ${elapsed}s — ok=${ok} failed=${failed} skipped=${skipped}`);
Deno.exit(failed > 0 ? 1 : 0);
