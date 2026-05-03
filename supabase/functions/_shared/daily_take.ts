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
//
// Spec: docs/superpowers/specs/2026-05-03-daily-take-design.md

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { DAILY_TAKE, type DailyTakeType } from "./config.ts";
import {
  bucketForTimestamp,
  type MemoryForRecall,
  selectForPrompt,
} from "./memory_recall.ts";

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
    .from("memories")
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
