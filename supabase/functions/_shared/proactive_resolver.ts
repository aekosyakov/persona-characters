/**
 * Proactive Resolver — determines which character should send proactive messages
 * and enforces rate limits, dedup, quiet hours, and min-gap rules.
 *
 * Character selection:
 * - 70% of messages → Primary Companion
 * - 30% of messages → Secondary characters (relationship level ≥ 3)
 * - If no Primary (exploration phase): last_active_character_id is used
 *
 * Rate limits:
 * - 5/day (excludes reminders) — raised from 3 to support rituals + random + reactions
 * - 35/week
 * - Min 2h gap between any proactive messages for same user
 * - 1 per integration type per day (skippable via options)
 * - Dedup: same data_key = 12h cooldown
 * - Quiet hours: 23:00-08:00 user local time
 */

import { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

export interface ProactiveDecision {
  characterId: string | null;
  allowed: boolean;
  reason: string;
}

/** Daily message limit (excludes reminders). Max 2 from budget + 1 buffer for events. */
const DAILY_LIMIT = 3;

/** Weekly message limit. ~2/day avg = 14, buffer to 18. */
const WEEKLY_LIMIT = 18;

/** Minimum gap between proactive messages for the same user (4 hours). */
const MIN_GAP_MS = 4 * 60 * 60 * 1000;

/** Probability of selecting a secondary character instead of primary. */
const SECONDARY_CHANCE = 0.30;

/**
 * Determine whether a proactive message should be sent and to which character.
 */
export async function resolveProactive(
  supabase: SupabaseClient,
  userId: string,
  integrationType: string,
  dataKey: string | null = null,
  options: { skipTypeLimit?: boolean; skipGapCheck?: boolean; signalPriority?: number } = {}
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

  // 2. Determine which character sends (primary vs secondary)
  let characterId = profile.primary_character_id || profile.last_active_character_id;

  if (!characterId) {
    return { characterId: null, allowed: false, reason: "no_character" };
  }

  // 30% chance to pick a secondary character (if primary is set)
  let isSecondary = false;
  if (profile.primary_character_id && Math.random() < SECONDARY_CHANCE) {
    const secondary = await pickSecondaryCharacter(
      supabase,
      userId,
      profile.primary_character_id
    );
    if (secondary) {
      characterId = secondary;
      isSecondary = true;
    }
    // If no secondary available, fall back to primary (characterId unchanged)
  }

  // 2b. Secondary character restrictions (spec D1):
  // - P1 (calendar) and P2 (music patterns) are primary-only
  // - Secondary limited to 1 message/day per secondary character
  if (isSecondary && options.signalPriority != null && options.signalPriority <= 2) {
    return { characterId, allowed: false, reason: "secondary_priority_restricted" };
  }

  if (isSecondary) {
    const secondaryToday = await getCharacterDayCount(supabase, userId, characterId);
    if (secondaryToday >= 1) {
      return { characterId, allowed: false, reason: "secondary_daily_limit" };
    }

    // Topic intercept cooldown: max 1 per 3 days per secondary character
    const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString();
    const { count: recentIntercepts } = await supabase
      .from("proactive_message_log")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("character_id", characterId)
      .like("data_key", "intercept:%")
      .gte("sent_at", threeDaysAgo);

    if ((recentIntercepts ?? 0) > 0 && dataKey?.startsWith("intercept:")) {
      return { characterId, allowed: false, reason: "intercept_cooldown" };
    }
  }

  // 3. Check quiet hours (23:00-08:00 user local time)
  if (isQuietHours(profile.timezone)) {
    return { characterId, allowed: false, reason: "quiet_hours" };
  }

  // 4. Check minimum gap (2h between any proactive messages)
  if (!options.skipGapCheck) {
    const lastSentAt = await getLastSentAt(supabase, userId);
    if (lastSentAt && Date.now() - lastSentAt < MIN_GAP_MS) {
      return { characterId, allowed: false, reason: "min_gap" };
    }
  }

  // 5. Check daily rate limit
  const todayCount = await getDayCount(supabase, userId);
  if (todayCount >= DAILY_LIMIT) {
    return { characterId, allowed: false, reason: "daily_limit" };
  }

  // 6. Check weekly rate limit
  const weekCount = await getWeekCount(supabase, userId);
  if (weekCount >= WEEKLY_LIMIT) {
    return { characterId, allowed: false, reason: "weekly_limit" };
  }

  // 7. Check dedup (same data point in last 12h)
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

  // 8. Check integration type limit (max 1 per type per day)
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

// --- Character selection ---

/**
 * Pick a secondary character for the user (relationship level ≥ 3, not primary).
 * Uses round-robin: picks the one with the oldest last proactive message.
 */
async function pickSecondaryCharacter(
  supabase: SupabaseClient,
  userId: string,
  primaryCharacterId: string
): Promise<string | null> {
  // Get all secondary characters (level ≥ 3, not primary)
  const { data: relationships } = await supabase
    .from("relationship_levels")
    .select("character_id")
    .eq("user_id", userId)
    .gte("level", 3)
    .neq("character_id", primaryCharacterId);

  if (!relationships || relationships.length === 0) return null;

  const secondaryIds = relationships.map(
    (r: { character_id: string }) => r.character_id
  );

  // Round-robin: pick the secondary with the oldest (or no) recent proactive message
  const { data: recentLogs } = await supabase
    .from("proactive_message_log")
    .select("character_id, sent_at")
    .eq("user_id", userId)
    .in("character_id", secondaryIds)
    .order("sent_at", { ascending: false });

  const lastSentMap = new Map<string, number>();
  for (const log of recentLogs ?? []) {
    if (!lastSentMap.has(log.character_id)) {
      lastSentMap.set(log.character_id, new Date(log.sent_at).getTime());
    }
  }

  // Sort: characters with no recent message first, then by oldest last message
  secondaryIds.sort((a: string, b: string) => {
    const aTime = lastSentMap.get(a) ?? 0;
    const bTime = lastSentMap.get(b) ?? 0;
    return aTime - bTime;
  });

  return secondaryIds[0];
}

// --- Rate limiting helpers ---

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

async function getLastSentAt(
  supabase: SupabaseClient,
  userId: string
): Promise<number | null> {
  const { data } = await supabase
    .from("proactive_message_log")
    .select("sent_at")
    .eq("user_id", userId)
    .neq("integration_type", "reminder")
    .order("sent_at", { ascending: false })
    .limit(1);

  if (data && data.length > 0) {
    return new Date(data[0].sent_at).getTime();
  }
  return null;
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

/** Count proactive messages sent TODAY by a specific character to a user. */
async function getCharacterDayCount(
  supabase: SupabaseClient,
  userId: string,
  characterId: string,
): Promise<number> {
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const { count } = await supabase
    .from("proactive_message_log")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .eq("character_id", characterId)
    .neq("integration_type", "reminder")
    .gte("sent_at", today.toISOString());

  return count ?? 0;
}
