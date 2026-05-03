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
import type { DailyTakeType } from "./config.ts";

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
