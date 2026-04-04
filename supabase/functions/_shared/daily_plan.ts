// supabase/functions/_shared/daily_plan.ts
//
// Proactive Messages v3: daily budget + random timing.
// Replaces fixed slots (morning/evening/night) with reason-driven system.
//
// Each day, each user gets a plan:
//   budget: 0 (silent), 1, or 2 messages
//   send_times: random times in 8:00-22:00 local, min 4h gap

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

// ── Types ──────────────────────────────────────────────

export interface DailyPlan {
  userId: string;
  planDate: string;
  budget: number;
  sendTimes: Date[];
  sentCount: number;
}

// ── Budget Rolling ─────────────────────────────────────

/**
 * Roll today's message budget based on engagement and user state.
 *
 * Budget distribution varies by engagement_score:
 *   0.7-1.0 (engaged):     10% silent, 40% one, 50% two
 *   0.4-0.7 (standard):    20% silent, 45% one, 35% two
 *   0.1-0.4 (disengaged):  40% silent, 45% one, 15% two
 *   0.0-0.1 (dormant):     70% silent, 25% one, 5% two
 *
 * Overrides:
 *   - First 7 days of primary → always 2
 *   - User silent 4-7 days → 0 (full silence)
 *   - User silent 3 days → 1 (check-in only)
 *   - User silent 8-14 days → 1 every 3-5 days
 *   - User silent 14+ days → 1 per week
 */
export function rollBudget(
  engagementScore: number,
  daysSinceLastMessage: number,
  daysSincePrimaryAssigned: number,
): number {
  // Onboarding: first 7 days → always 2
  if (daysSincePrimaryAssigned >= 0 && daysSincePrimaryAssigned <= 7) {
    return 2;
  }

  // Silence overrides
  if (daysSinceLastMessage >= 14) {
    // 14+ days: 1 per week (1/7 chance per day)
    return Math.random() < 1 / 7 ? 1 : 0;
  }
  if (daysSinceLastMessage >= 8) {
    // 8-14 days: 1 every 3-5 days
    return Math.random() < 1 / 4 ? 1 : 0;
  }
  if (daysSinceLastMessage >= 4) {
    // 4-7 days: full silence
    return 0;
  }
  if (daysSinceLastMessage === 3) {
    // Day 3: one check-in
    return 1;
  }

  // Normal budget roll based on engagement
  const rand = Math.random();

  if (engagementScore >= 0.7) {
    // Engaged: 10% silent, 40% one, 50% two
    if (rand < 0.10) return 0;
    if (rand < 0.50) return 1;
    return 2;
  }
  if (engagementScore >= 0.4) {
    // Standard: 20% silent, 45% one, 35% two
    if (rand < 0.20) return 0;
    if (rand < 0.65) return 1;
    return 2;
  }
  if (engagementScore >= 0.1) {
    // Disengaged: 40% silent, 45% one, 15% two
    if (rand < 0.40) return 0;
    if (rand < 0.85) return 1;
    return 2;
  }

  // Dormant: 70% silent, 25% one, 5% two
  if (rand < 0.70) return 0;
  if (rand < 0.95) return 1;
  return 2;
}

// ── Time Picking ───────────────────────────────────────

/**
 * Pick N random send times in user's waking hours (8:00-22:00 local).
 * Minimum 4 hour gap between times.
 */
export function pickSendTimes(
  budget: number,
  timezone: string,
): Date[] {
  if (budget === 0) return [];

  const now = new Date();

  // Get today's date in user timezone
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone || "UTC",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const localDateStr = formatter.format(now); // YYYY-MM-DD

  // Build available window: 8:00 - 22:00 local
  // Convert local times to UTC for storage
  const windowStart = localToUtc(`${localDateStr}T08:00:00`, timezone);
  const windowEnd = localToUtc(`${localDateStr}T22:00:00`, timezone);

  const windowMs = windowEnd.getTime() - windowStart.getTime();
  const minGapMs = 4 * 60 * 60 * 1000; // 4 hours

  if (budget === 1) {
    // One message: random time in full window
    const offset = Math.floor(Math.random() * windowMs);
    const time = new Date(windowStart.getTime() + offset);

    // If time is in the past, push to at least 15 min from now
    if (time.getTime() < now.getTime() + 15 * 60 * 1000) {
      const remaining = windowEnd.getTime() - now.getTime();
      if (remaining < 30 * 60 * 1000) return []; // too late in the day
      const newOffset = Math.floor(Math.random() * remaining);
      return [new Date(now.getTime() + 15 * 60 * 1000 + newOffset)];
    }
    return [time];
  }

  // budget === 2: pick two times with 4h+ gap from remaining window
  const threshold = now.getTime() + 15 * 60 * 1000;
  const effectiveStart = Math.max(windowStart.getTime(), threshold);
  const remainingMs = windowEnd.getTime() - effectiveStart;

  if (remainingMs < minGapMs + 60 * 60 * 1000) {
    // Not enough time for 2 messages with 4h gap — send just 1
    if (remainingMs > 30 * 60 * 1000) {
      return [new Date(effectiveStart + Math.floor(Math.random() * remainingMs))];
    }
    return []; // too late
  }

  // Split remaining time into two halves with gap
  const halfPoint = effectiveStart + remainingMs / 2;
  const halfSize1 = halfPoint - effectiveStart - minGapMs / 2;
  const halfSize2 = windowEnd.getTime() - halfPoint - minGapMs / 2;

  const time1 = new Date(effectiveStart + Math.floor(Math.random() * Math.max(halfSize1, 60000)));
  const time2 = new Date(halfPoint + minGapMs / 2 + Math.floor(Math.random() * Math.max(halfSize2, 60000)));

  return [time1, time2];
}

// ── Plan Management ────────────────────────────────────

/**
 * Get or create today's proactive plan for a user.
 * Uses INSERT ON CONFLICT DO NOTHING to handle race conditions.
 */
export async function getOrCreatePlan(
  supabase: SupabaseClient,
  userId: string,
  timezone: string,
  engagementScore: number,
  daysSinceLastMessage: number,
  daysSincePrimaryAssigned: number,
): Promise<DailyPlan | null> {
  // Get today's date in user timezone
  const tz = timezone || "UTC";
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const planDate = formatter.format(new Date());

  // Try to read existing plan
  const { data: existing } = await supabase
    .from("daily_proactive_plan")
    .select("*")
    .eq("user_id", userId)
    .eq("plan_date", planDate)
    .maybeSingle();

  if (existing) {
    return {
      userId,
      planDate,
      budget: existing.budget,
      sendTimes: (existing.send_times as string[]).map((t) => new Date(t)),
      sentCount: existing.sent_count,
    };
  }

  // Recalculate engagement score (once per day, when plan is created)
  const freshScore = await calculateEngagementScore(supabase, userId);
  if (Math.abs(freshScore - engagementScore) > 0.05) {
    // Update profile if score changed significantly
    await supabase
      .from("profiles")
      .update({ engagement_score: freshScore })
      .eq("id", userId);
  }

  // Create new plan using fresh score
  const budget = rollBudget(freshScore, daysSinceLastMessage, daysSincePrimaryAssigned);
  const sendTimes = pickSendTimes(budget, tz);

  // INSERT with ON CONFLICT DO NOTHING (race condition safe)
  await supabase.from("daily_proactive_plan").upsert(
    {
      user_id: userId,
      plan_date: planDate,
      budget,
      send_times: sendTimes.map((t) => t.toISOString()),
      sent_count: 0,
    },
    { onConflict: "user_id,plan_date", ignoreDuplicates: true },
  );

  // Re-read (in case another cron run created it first)
  const { data: created } = await supabase
    .from("daily_proactive_plan")
    .select("*")
    .eq("user_id", userId)
    .eq("plan_date", planDate)
    .single();

  if (!created) return null;

  return {
    userId,
    planDate,
    budget: created.budget,
    sendTimes: (created.send_times as string[]).map((t) => new Date(t)),
    sentCount: created.sent_count,
  };
}

/**
 * Check if now is within 15 minutes of a planned send time
 * that hasn't been sent yet.
 */
export function isTimeToSend(plan: DailyPlan, now: Date): boolean {
  if (plan.sentCount >= plan.budget) return false;

  const windowMs = 15 * 60 * 1000; // 15 min window

  // Check each unsent time slot
  for (let i = plan.sentCount; i < plan.sendTimes.length; i++) {
    const sendTime = plan.sendTimes[i];
    const diff = now.getTime() - sendTime.getTime();

    // Time is in the past (within window) or just arrived
    if (diff >= 0 && diff <= windowMs) return true;

    // Time is slightly past the window — still send (cron might have been delayed)
    if (diff > windowMs && diff <= 30 * 60 * 1000) return true;
  }

  return false;
}

/**
 * Increment sent_count for today's plan.
 */
export async function markSent(
  supabase: SupabaseClient,
  userId: string,
  planDate: string,
): Promise<void> {
  // Read current, increment, write back
  const { data } = await supabase
    .from("daily_proactive_plan")
    .select("sent_count")
    .eq("user_id", userId)
    .eq("plan_date", planDate)
    .single();

  await supabase
    .from("daily_proactive_plan")
    .update({ sent_count: (data?.sent_count ?? 0) + 1 })
    .eq("user_id", userId)
    .eq("plan_date", planDate);
}

// ── Engagement Score ───────────────────────────────────

/**
 * Calculate engagement_score: ratio of proactive messages the user responded to.
 * "Responded" = user sent at least 1 message within 6h of a proactive message.
 *
 * Returns 0.0-1.0. Default 0.7 for new users (< 5 proactive sent).
 */
export async function calculateEngagementScore(
  supabase: SupabaseClient,
  userId: string,
): Promise<number> {
  const fourteenDaysAgo = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString();

  // Count proactive messages sent in last 14 days
  const { count: proactiveSent } = await supabase
    .from("proactive_message_log")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .neq("integration_type", "reminder")
    .gte("sent_at", fourteenDaysAgo);

  const totalSent = proactiveSent ?? 0;
  if (totalSent < 5) return 0.7; // cold start — optimistic default

  // Count how many proactive messages got a user response within 6h
  // Strategy: for each proactive message, check if user sent a message
  // to the same conversation within 6 hours after.
  // Simplified: count distinct days where user messaged after a proactive was sent.
  const { data: proactiveDates } = await supabase
    .from("proactive_message_log")
    .select("sent_at")
    .eq("user_id", userId)
    .neq("integration_type", "reminder")
    .gte("sent_at", fourteenDaysAgo)
    .order("sent_at", { ascending: true });

  if (!proactiveDates || proactiveDates.length === 0) return 0.7;

  // Get all user messages in the same period
  const { data: userConvs } = await supabase
    .from("conversations")
    .select("id, last_message_at")
    .eq("user_id", userId);

  const convIds = (userConvs ?? []).map((c: { id: string }) => c.id);
  if (convIds.length === 0) return 0.7;

  const { data: userMessages } = await supabase
    .from("messages")
    .select("created_at")
    .eq("role", "user")
    .in("conversation_id", convIds)
    .gte("created_at", fourteenDaysAgo)
    .order("created_at", { ascending: true });

  if (!userMessages || userMessages.length === 0) return 0.0;

  // For each proactive, check if user responded within 6h
  const sixHoursMs = 6 * 60 * 60 * 1000;
  let answered = 0;

  for (const p of proactiveDates) {
    const pTime = new Date(p.sent_at).getTime();
    const hasResponse = userMessages.some((m: { created_at: string }) => {
      const mTime = new Date(m.created_at).getTime();
      return mTime > pTime && mTime < pTime + sixHoursMs;
    });
    if (hasResponse) answered++;
  }

  const score = Math.round((answered / totalSent) * 100) / 100;
  return Math.max(0, Math.min(1, score));
}

// ── Helpers ────────────────────────────────────────────

function localToUtc(localIso: string, timezone: string): Date {
  // Create date in UTC, then adjust for timezone offset
  const date = new Date(localIso);

  // Get timezone offset by comparing UTC and local representations
  const utcStr = date.toLocaleString("en-US", { timeZone: "UTC" });
  const localStr = date.toLocaleString("en-US", { timeZone: timezone });

  const utcDate = new Date(utcStr);
  const localDate = new Date(localStr);
  const offsetMs = utcDate.getTime() - localDate.getTime();

  return new Date(date.getTime() + offsetMs);
}
