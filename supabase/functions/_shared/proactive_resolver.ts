/**
 * Proactive Resolver — determines which character should send proactive messages
 * and enforces rate limits, dedup, and quiet hours.
 *
 * Primary Companion = Integration Narrator:
 * - If Primary is set: only Primary sends proactive messages
 * - If no Primary (exploration phase): last_active_character_id is used
 * - Rate limits: 3/day (3 slots, excludes reminders), 25/week, 1 per integration type/day
 * - Dedup: same data_key = 12h cooldown
 * - Quiet hours: 23:00-08:00 user local time
 */

import { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

export interface ProactiveDecision {
  characterId: string | null;
  allowed: boolean;
  reason: string;
}

/**
 * Determine whether a proactive message should be sent and to which character.
 */
export async function resolveProactive(
  supabase: SupabaseClient,
  userId: string,
  integrationType: string,
  dataKey: string | null = null,
  options: { skipTypeLimit?: boolean } = {}
): Promise<ProactiveDecision> {
  // 1. Get user profile with primary companion info
  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select(
      "primary_character_id, last_active_character_id, timezone"
    )
    .eq("id", userId)
    .single();

  if (profileError || !profile) {
    return { characterId: null, allowed: false, reason: "profile_not_found" };
  }

  // 2. Determine which character sends
  const characterId =
    profile.primary_character_id || profile.last_active_character_id;

  if (!characterId) {
    return { characterId: null, allowed: false, reason: "no_character" };
  }

  // 3. Check quiet hours (23:00-08:00 user local time)
  if (isQuietHours(profile.timezone)) {
    return { characterId, allowed: false, reason: "quiet_hours" };
  }

  // 4. Check daily rate limit (max 3/day — morning, evening, night slots)
  const todayCount = await getDayCount(supabase, userId);
  if (todayCount >= 3) {
    return { characterId, allowed: false, reason: "daily_limit" };
  }

  // 5. Check weekly rate limit (max 25/week)
  const weekCount = await getWeekCount(supabase, userId);
  if (weekCount >= 25) {
    return { characterId, allowed: false, reason: "weekly_limit" };
  }

  // 6. Check dedup (same data point in last 12h)
  if (dataKey) {
    const isDuplicate = await checkDedup(
      supabase,
      userId,
      integrationType,
      dataKey
    );
    if (isDuplicate) {
      return { characterId, allowed: false, reason: "dedup_12h" };
    }
  }

  // 7. Check integration type limit (max 1 per type per day)
  // Achievement exception: bypasses type limit
  // Slot-based messages: skip type limit (slots have their own dedup)
  if (integrationType !== "achievement" && !options.skipTypeLimit) {
    const typeCount = await getTypeDayCount(supabase, userId, integrationType);
    if (typeCount >= 1) {
      return { characterId, allowed: false, reason: "type_daily_limit" };
    }
  }

  return { characterId, allowed: true, reason: "ok" };
}

/**
 * Log a sent proactive message for rate limiting.
 */
export async function logProactiveMessage(
  supabase: SupabaseClient,
  userId: string,
  characterId: string,
  integrationType: string,
  dataKey: string | null = null
): Promise<void> {
  await supabase.from("proactive_message_log").insert({
    user_id: userId,
    character_id: characterId,
    integration_type: integrationType,
    data_key: dataKey,
  });
}

// --- Internal helpers ---

function isQuietHours(timezone: string | null): boolean {
  try {
    const tz = timezone || "UTC";
    const now = new Date();
    const formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hour: "numeric",
      hour12: false,
    });
    const hour = parseInt(formatter.format(now), 10);
    // Quiet: 23:00-08:00
    return hour >= 23 || hour < 8;
  } catch {
    return false;
  }
}

async function getDayCount(
  supabase: SupabaseClient,
  userId: string
): Promise<number> {
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const { count } = await supabase
    .from("proactive_message_log")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .neq("integration_type", "reminder")
    .gte("sent_at", today.toISOString());

  return count ?? 0;
}

async function getWeekCount(
  supabase: SupabaseClient,
  userId: string
): Promise<number> {
  const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

  const { count } = await supabase
    .from("proactive_message_log")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .neq("integration_type", "reminder")
    .gte("sent_at", weekAgo.toISOString());

  return count ?? 0;
}

async function checkDedup(
  supabase: SupabaseClient,
  userId: string,
  integrationType: string,
  dataKey: string
): Promise<boolean> {
  const twelveHoursAgo = new Date(Date.now() - 12 * 60 * 60 * 1000);

  const { count } = await supabase
    .from("proactive_message_log")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .eq("integration_type", integrationType)
    .eq("data_key", dataKey)
    .gte("sent_at", twelveHoursAgo.toISOString());

  return (count ?? 0) > 0;
}

async function getTypeDayCount(
  supabase: SupabaseClient,
  userId: string,
  integrationType: string
): Promise<number> {
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const { count } = await supabase
    .from("proactive_message_log")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .eq("integration_type", integrationType)
    .gte("sent_at", today.toISOString());

  return count ?? 0;
}
