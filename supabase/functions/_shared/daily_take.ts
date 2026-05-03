// supabase/functions/_shared/daily_take.ts
//
// Daily Moment ("Lena's take") helper — sub-spec E.
//
// Public surface (used by the daily-take edge function):
//   - getOrGenerateDailyTake(supabase, args) → response shape per spec § 5
//
// Internals exported for testing / future reuse:
//   - countStableMemoriesForCharacter
//   - lookupCachedTake
//   - lookupYesterdaysType
//   - buildDailyTakePrompt          (Task 4)
//   - validateTakeJson              (Task 5)
//   - generateDailyTake             (Task 5)
//   - upsertDailyTake               (Task 5)
//   - getOrGenerateDailyTake        (Task 5 — orchestrator)
//
// Spec: docs/superpowers/specs/2026-05-03-daily-take-design.md

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  CHAT_FALLBACK_MODEL,
  DAILY_TAKE,
  type DailyTakeType,
  PRIMARY_CHAT_MODEL,
} from "./config.ts";
import {
  bucketForTimestamp,
  type MemoryForRecall,
  selectForPrompt,
} from "./memory_recall.ts";
import { callLLM } from "./llm_provider.ts";

// ─── Types ──────────────────────────────────────────────────────────────

export interface DailyTakeRow {
  user_id: string;
  character_id: string;
  local_date: string; // ISO date (YYYY-MM-DD)
  type: DailyTakeType;
  preview: string;
  full_text: string;
  memory_ids: string[];
  generated_at: string;
}

export type DailyTakeReason =
  | "low_memory"
  | "no_relationship"
  | "generation_failed";

export interface DailyTakeResponse {
  take: {
    type: DailyTakeType;
    preview: string;
    full_text: string;
    generated_at: string;
  } | null;
  reason?: DailyTakeReason;
  stable_memory_count?: number;
}

// ─── DB reads ──────────────────────────────────────────────────────────

/** Count of stable (non-archived) memories for one (user, character) pair. */
export async function countStableMemoriesForCharacter(
  supabase: SupabaseClient,
  userId: string,
  characterId: string,
): Promise<number> {
  const { count, error } = await supabase
    .from("character_memories")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .eq("character_id", characterId)
    .is("archived_at", null);
  if (error) {
    console.error("[daily_take] count memories failed", error);
    return 0;
  }
  return count ?? 0;
}

/** Returns today's cached take or null if not yet generated. */
export async function lookupCachedTake(
  supabase: SupabaseClient,
  userId: string,
  characterId: string,
  localDate: string,
): Promise<DailyTakeRow | null> {
  const { data, error } = await supabase
    .from("character_daily_takes")
    .select("*")
    .eq("user_id", userId)
    .eq("character_id", characterId)
    .eq("local_date", localDate)
    .maybeSingle();
  if (error) {
    console.error("[daily_take] lookupCachedTake failed", error);
    return null;
  }
  return (data as DailyTakeRow | null) ?? null;
}

/** Yesterday's take type for the anti-repeat hint. */
export async function lookupYesterdaysType(
  supabase: SupabaseClient,
  userId: string,
  characterId: string,
  todayLocalDate: string,
): Promise<DailyTakeType | null> {
  // Pull most recent take strictly before today.
  const { data, error } = await supabase
    .from("character_daily_takes")
    .select("type, local_date")
    .eq("user_id", userId)
    .eq("character_id", characterId)
    .lt("local_date", todayLocalDate)
    .order("local_date", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) {
    console.error("[daily_take] lookupYesterdaysType failed", error);
    return null;
  }
  return (data?.type as DailyTakeType | null) ?? null;
}

// ─── Prompt construction ───────────────────────────────────────────────

/** Render a date in the user's TZ as a human label like "Saturday May 3". */
export function formatLocalDateHuman(
  localDate: string,
  timezone: string,
): string {
  // localDate is YYYY-MM-DD in the user's TZ. We turn it into a Date for the
  // weekday + month + day label. We anchor at noon to dodge DST edges.
  const noon = new Date(`${localDate}T12:00:00`);
  return new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    timeZone: timezone,
  }).format(noon);
}

interface CharacterRow {
  id: string;
  name: string;
  system_prompt?: string | null;
  bio_short?: string | null;
  // Add other fields if your system_prompt_builder needs them.
}

interface BuildPromptArgs {
  character: CharacterRow;
  memories: MemoryForRecall[];
  prevType: DailyTakeType | null;
  localDateHuman: string;
  now: Date;
}

interface BuiltPrompt {
  system: string;
  user: string;
}

/**
 * Build the LLM prompt pair (system + user) for a daily take.
 * The user message contains the directive + memory block.
 */
export function buildDailyTakePrompt(args: BuildPromptArgs): BuiltPrompt {
  const { character, memories, prevType, localDateHuman, now } = args;

  // Trim to top N by score.
  const top = selectForPrompt(memories, now, DAILY_TAKE.MEMORY_RECALL_LIMIT);

  const memoryBlock = top.length === 0
    ? "(no memories)"
    : top.map((m, i) => {
        const ts = bucketForTimestamp(m.created_at, now);
        return `${i + 1}. [${ts}] ${m.content}`;
      }).join("\n");

  const system = (character.system_prompt ?? "").trim()
    || `You are ${character.name}, a character in a chat product.`;

  const prevTypeLabel = prevType ?? "(no take yet)";

  const user = `Today is ${localDateHuman}.

Write ONE "daily moment" about the user — a short casual thought you'd
have about them between sessions. Pick ONE of these 4 types based on
what these memories support:

- callback    — reference a past funny or warm moment
- check_in    — ask about something they mentioned, no demand for reply
- discussion  — open a topic you've never explicitly discussed
- tease       — lightly call out a habit pattern

Yesterday's type was: ${prevTypeLabel}. Prefer a DIFFERENT type today
unless one strongly fits.

Output STRICT JSON, no preamble, no commentary:

{
  "type": "callback" | "check_in" | "discussion" | "tease",
  "preview": "≤ 140 chars, casual, this is the bubble preview",
  "full_text": "4–6 sentences, expanded — what shows after 'Show more'"
}

Rules:
- No CTA, no question that demands an answer
- Stay in ${character.name}'s voice; tone matches their character setup
- Don't break the fourth wall
- preview is the HOOK; full_text is the ELABORATION — they should not be
  substring-related (full_text is not a longer version of preview's words)
- Use the user's primary language (RU if memories are RU; EN if memories
  are EN; never mix unless the character canon already mixes)

MEMORIES (top ${top.length} by recall score):
${memoryBlock}`;

  return { system, user };
}

// ─── Validation ────────────────────────────────────────────────────────

interface ParsedTake {
  type: DailyTakeType;
  preview: string;
  full_text: string;
}

/**
 * Parse + shape-check a raw LLM JSON output. Returns null on any failure
 * (caller logs and treats as generation_failed).
 */
export function validateTakeJson(raw: unknown): ParsedTake | null {
  if (typeof raw !== "object" || raw === null) return null;
  const obj = raw as Record<string, unknown>;
  const t = obj.type;
  const preview = obj.preview;
  const fullText = obj.full_text;

  if (typeof t !== "string") return null;
  if (!(DAILY_TAKE.TYPES as readonly string[]).includes(t)) return null;
  if (typeof preview !== "string" || preview.length === 0) return null;
  if (typeof fullText !== "string" || fullText.length === 0) return null;
  if (preview.length > DAILY_TAKE.PREVIEW_MAX_CHARS) return null;
  if (fullText.length > DAILY_TAKE.FULL_TEXT_MAX_CHARS) return null;

  return {
    type: t as DailyTakeType,
    preview,
    full_text: fullText,
  };
}

// ─── Generation ────────────────────────────────────────────────────────

interface GenerateArgs {
  character: CharacterRow;
  memories: MemoryForRecall[];
  prevType: DailyTakeType | null;
  localDateHuman: string;
  now: Date;
}

/** Strip code-fence wrappers ("```json … ```") that providers sometimes add. */
function stripJsonFence(s: string): string {
  const trimmed = s.trim();
  const fenceMatch = trimmed.match(/^```(?:json)?\s*\n?([\s\S]*?)\n?```$/);
  return fenceMatch ? fenceMatch[1].trim() : trimmed;
}

/** One LLM attempt: call provider, parse JSON, validate. Returns null on any failure. */
async function generateDailyTakeOnce(
  args: GenerateArgs,
  built: BuiltPrompt,
  model: string,
): Promise<ParsedTake | null> {
  // args is currently consumed transitively via `built` (the caller already
  // ran buildDailyTakePrompt); kept as a parameter so future iterations can
  // log/derive from the originating GenerateArgs without re-threading.
  void args;
  let result;
  try {
    result = await callLLM({
      model,
      maxTokens: DAILY_TAKE.MAX_TOKENS,
      systemPrompt: built.system,
      messages: [{ role: "user", content: built.user }],
    });
  } catch (err) {
    console.error(`[daily_take] LLM call threw (model=${model})`, err);
    return null;
  }
  if (!result || typeof result.fullText !== "string") {
    console.error(`[daily_take] LLM returned no fullText (model=${model})`, result);
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripJsonFence(result.fullText));
  } catch (err) {
    console.error(
      `[daily_take] JSON.parse failed (model=${model})`,
      err,
      result.fullText.slice(0, 200),
    );
    return null;
  }
  return validateTakeJson(parsed);
}

// Generation: Try PRIMARY_CHAT_MODEL (Gemini Flash) first. On throw, missing
// fullText, malformed JSON, or off-shape JSON, retry once with
// CHAT_FALLBACK_MODEL (Haiku). Mirror of the fallback shape callLLMStructured
// implements internally — we can't use that helper because it's hard-bound
// to ChatReplyStructured (chat-reply schema), and our daily-take JSON shape
// is different (type/preview/full_text).
/**
 * Call the LLM router with manual Gemini → Haiku fallback (mirrors the
 * fallback shape that callLLMStructured implements internally for chat).
 * Returns null only if BOTH attempts fail.
 */
export async function generateDailyTake(
  args: GenerateArgs,
): Promise<ParsedTake | null> {
  const built = buildDailyTakePrompt(args);

  const primary = await generateDailyTakeOnce(args, built, PRIMARY_CHAT_MODEL);
  if (primary) return primary;

  console.warn(
    `[daily_take] primary model ${PRIMARY_CHAT_MODEL} failed, falling back to ${CHAT_FALLBACK_MODEL}`,
  );
  const fallback = await generateDailyTakeOnce(args, built, CHAT_FALLBACK_MODEL);
  return fallback;
}

// ─── Write ─────────────────────────────────────────────────────────────

interface UpsertArgs {
  userId: string;
  characterId: string;
  localDate: string;
  parsed: ParsedTake;
  memoryIds: string[];
}

export async function upsertDailyTake(
  supabase: SupabaseClient,
  args: UpsertArgs,
): Promise<DailyTakeRow | null> {
  const row = {
    user_id: args.userId,
    character_id: args.characterId,
    local_date: args.localDate,
    type: args.parsed.type,
    preview: args.parsed.preview,
    full_text: args.parsed.full_text,
    memory_ids: args.memoryIds,
  };
  const { data, error } = await supabase
    .from("character_daily_takes")
    .upsert(row, { onConflict: "user_id,character_id,local_date" })
    .select()
    .maybeSingle();
  if (error) {
    console.error("[daily_take] upsert failed", error);
    return null;
  }
  return (data as DailyTakeRow | null) ?? null;
}

// ─── Orchestrator ──────────────────────────────────────────────────────

interface OrchestratorArgs {
  userId: string;
  characterId: string;
  localDate: string;       // YYYY-MM-DD in user's TZ
  timezone: string;
  now: Date;
}

/**
 * The single public entry point. Returns the spec § 5 response shape.
 * Cache → relationship gate → memory gate → recall → generate → upsert → return.
 */
export async function getOrGenerateDailyTake(
  supabase: SupabaseClient,
  args: OrchestratorArgs,
): Promise<DailyTakeResponse> {
  const { userId, characterId, localDate, timezone, now } = args;

  // 1. Cache hit?
  const cached = await lookupCachedTake(supabase, userId, characterId, localDate);
  if (cached) {
    return {
      take: {
        type: cached.type,
        preview: cached.preview,
        full_text: cached.full_text,
        generated_at: cached.generated_at,
      },
    };
  }

  // 2. Relationship gate
  const { data: rel, error: relErr } = await supabase
    .from("relationship_levels")
    .select("character_id")
    .eq("user_id", userId)
    .eq("character_id", characterId)
    .maybeSingle();
  if (relErr) {
    console.error("[daily_take] relationship lookup failed", relErr);
    return { take: null, reason: "generation_failed" };
  }
  if (!rel) {
    return { take: null, reason: "no_relationship" };
  }

  // 3. Stable memory gate
  const stableCount = await countStableMemoriesForCharacter(
    supabase,
    userId,
    characterId,
  );
  if (stableCount < DAILY_TAKE.MIN_STABLE_MEMORIES) {
    return {
      take: null,
      reason: "low_memory",
      stable_memory_count: stableCount,
    };
  }

  // 4. Fetch character row + memories
  const { data: character, error: charErr } = await supabase
    .from("characters")
    .select("*")
    .eq("id", characterId)
    .maybeSingle();
  if (charErr || !character) {
    console.error("[daily_take] character lookup failed", charErr);
    return { take: null, reason: "generation_failed" };
  }

  const { data: memories, error: memErr } = await supabase
    .from("character_memories")
    .select("id, content, memory_type, created_at, importance, last_used_at, used_count, pinned")
    .eq("user_id", userId)
    .eq("character_id", characterId)
    .is("archived_at", null);
  if (memErr || !memories) {
    console.error("[daily_take] memory fetch failed", memErr);
    return { take: null, reason: "generation_failed" };
  }

  // 5. Anti-repeat hint
  const prevType = await lookupYesterdaysType(
    supabase,
    userId,
    characterId,
    localDate,
  );

  // 6. Generate (note: `timezone` is plumbed in for future use; today
  //    only the prompt's localDateHuman label consumes it).
  const localDateHuman = formatLocalDateHuman(localDate, timezone);
  const parsed = await generateDailyTake({
    character: character as CharacterRow,
    memories: memories as MemoryForRecall[],
    prevType,
    localDateHuman,
    now,
  });
  if (!parsed) {
    return { take: null, reason: "generation_failed" };
  }

  // 7. Persist (memory_ids = the same top-N the prompt actually saw)
  const top = selectForPrompt(
    memories as MemoryForRecall[],
    now,
    DAILY_TAKE.MEMORY_RECALL_LIMIT,
  );
  const memoryIds = top.map((m) => m.id);

  const written = await upsertDailyTake(supabase, {
    userId,
    characterId,
    localDate,
    parsed,
    memoryIds,
  });
  if (!written) {
    return { take: null, reason: "generation_failed" };
  }

  return {
    take: {
      type: written.type,
      preview: written.preview,
      full_text: written.full_text,
      generated_at: written.generated_at,
    },
  };
}
