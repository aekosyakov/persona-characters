// supabase/functions/_shared/daily_plan.ts
//
// Proactive Messages v3: daily budget + random timing.
// Replaces fixed slots (morning/evening/night) with reason-driven system.
//
// Each day, each user gets a plan:
//   budget: 0 (silent), 1, or 2 messages
//   send_times: random times in 8:00-22:00 local, min 4h gap

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { DAILY_PLAN } from "./config.ts";

// ── Types ──────────────────────────────────────────────

export interface DailyPlan {
  userId: string;
  planDate: string;
  budget: number;
  sendTimes: Date[];
  sentCount: number;
  contentBudget: number;
  contentSendTimes: Date[];
  contentSentCount: number;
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
  const S = DAILY_PLAN.SILENCE;
  const T = DAILY_PLAN.ENGAGEMENT_TIERS;

  // Onboarding: first N days → always 2
  if (daysSincePrimaryAssigned >= 0 && daysSincePrimaryAssigned <= DAILY_PLAN.ONBOARDING_DAYS) {
    return 2;
  }

  // Silence overrides
  if (daysSinceLastMessage >= S.DORMANT_START) {
    return Math.random() < S.DORMANT_CHANCE ? 1 : 0;
  }
  if (daysSinceLastMessage >= S.DISENGAGED_START) {
    return Math.random() < S.DISENGAGED_CHANCE ? 1 : 0;
  }
  if (daysSinceLastMessage >= S.FULL_SILENCE_START) {
    return 0;
  }
  if (daysSinceLastMessage === S.CHECK_IN_DAY) {
    return 1;
  }

  // Normal budget roll based on engagement
  const rand = Math.random();

  if (engagementScore >= T.engaged.threshold) {
    if (rand < T.engaged.silent) return 0;
    if (rand < T.engaged.silent + T.engaged.one) return 1;
    return 2;
  }
  if (engagementScore >= T.standard.threshold) {
    if (rand < T.standard.silent) return 0;
    if (rand < T.standard.silent + T.standard.one) return 1;
    return 2;
  }
  if (engagementScore >= T.disengaged.threshold) {
    if (rand < T.disengaged.silent) return 0;
    if (rand < T.disengaged.silent + T.disengaged.one) return 1;
    return 2;
  }

  // Dormant
  if (rand < T.dormant.silent) return 0;
  if (rand < T.dormant.silent + T.dormant.one) return 1;
  return 2;
}

/**
 * Roll today's content message budget.
 * Content = value-driven messages (playlists, fun facts, TV digests, etc.)
 * Separate from social budget. Returns 0 or 1 (start conservative).
 */
export function rollContentBudget(
  engagementScore: number,
  daysSinceLastMessage: number,
  hasContentIntegrations: boolean,
): number {
  // No content integrations → no content messages
  if (!hasContentIntegrations) return 0;

  // Silent users don't get content either
  if (daysSinceLastMessage >= DAILY_PLAN.SILENCE.FULL_SILENCE_START) return 0;

  const T = DAILY_PLAN.CONTENT_ENGAGEMENT_TIERS;
  const rand = Math.random();

  if (engagementScore >= T.engaged.threshold) {
    return rand < T.engaged.silent ? 0 : 1;
  }
  if (engagementScore >= T.standard.threshold) {
    return rand < T.standard.silent ? 0 : 1;
  }
  if (engagementScore >= T.disengaged.threshold) {
    return rand < T.disengaged.silent ? 0 : 1;
  }
  return rand < T.dormant.silent ? 0 : 1;
}

/**
 * Pick content send times, spaced from social send times.
 * Content needs 2h gap from other content, 1h gap from social.
 */
export function pickContentSendTimes(
  contentBudget: number,
  timezone: string,
  socialSendTimes: Date[],
): Date[] {
  if (contentBudget === 0) return [];

  const now = new Date();
  const tz = timezone || "UTC";
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const localDateStr = formatter.format(now);

  const wh = DAILY_PLAN.WAKING_HOURS;
  const windowStart = localToUtc(`${localDateStr}T${String(wh.start).padStart(2, "0")}:00:00`, tz);
  const windowEnd = localToUtc(`${localDateStr}T${String(wh.end).padStart(2, "0")}:00:00`, tz);

  const threshold = now.getTime() + 15 * 60 * 1000;
  const effectiveStart = Math.max(windowStart.getTime(), threshold);
  const remainingMs = windowEnd.getTime() - effectiveStart;

  if (remainingMs < 60 * 60 * 1000) return []; // less than 1h left

  // Try up to 20 random times, pick first that doesn't conflict with social
  const combinedGapMs = 1 * 60 * 60 * 1000; // 1h from social
  for (let attempt = 0; attempt < 20; attempt++) {
    const candidate = new Date(effectiveStart + Math.floor(Math.random() * remainingMs));
    const candidateMs = candidate.getTime();

    // Check 1h gap from all social send times
    const tooClose = socialSendTimes.some(
      (st) => Math.abs(candidateMs - st.getTime()) < combinedGapMs,
    );
    if (!tooClose) return [candidate];
  }

  // Fallback: just pick a random time (better than nothing)
  return [new Date(effectiveStart + Math.floor(Math.random() * remainingMs))];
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

  // Build available window: waking hours local
  // Convert local times to UTC for storage
  const wh = DAILY_PLAN.WAKING_HOURS;
  const windowStart = localToUtc(`${localDateStr}T${String(wh.start).padStart(2, "0")}:00:00`, timezone);
  const windowEnd = localToUtc(`${localDateStr}T${String(wh.end).padStart(2, "0")}:00:00`, timezone);

  const windowMs = windowEnd.getTime() - windowStart.getTime();
  const minGapMs = DAILY_PLAN.MIN_GAP_MS;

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
  hasContentIntegrations = false,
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
      contentBudget: existing.content_budget ?? 0,
      contentSendTimes: ((existing.content_send_times as string[]) ?? []).map((t) => new Date(t)),
      contentSentCount: existing.content_sent_count ?? 0,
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
  const contentBudget = rollContentBudget(freshScore, daysSinceLastMessage, hasContentIntegrations);
  const contentSendTimes = pickContentSendTimes(contentBudget, tz, sendTimes);

  // INSERT with ON CONFLICT DO NOTHING (race condition safe)
  await supabase.from("daily_proactive_plan").upsert(
    {
      user_id: userId,
      plan_date: planDate,
      budget,
      send_times: sendTimes.map((t) => t.toISOString()),
      sent_count: 0,
      content_budget: contentBudget,
      content_send_times: contentSendTimes.map((t) => t.toISOString()),
      content_sent_count: 0,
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
    contentBudget: created.content_budget ?? 0,
    contentSendTimes: ((created.content_send_times as string[]) ?? []).map((t) => new Date(t)),
    contentSentCount: created.content_sent_count ?? 0,
  };
}

/**
 * Check if now is within 15 minutes of a planned send time
 * that hasn't been sent yet.
 */
export function isTimeToSend(plan: DailyPlan, now: Date, category: "social" | "content" = "social"): boolean {
  const budget = category === "content" ? plan.contentBudget : plan.budget;
  const sentCount = category === "content" ? plan.contentSentCount : plan.sentCount;
  const sendTimes = category === "content" ? plan.contentSendTimes : plan.sendTimes;

  if (sentCount >= budget) return false;

  for (let i = sentCount; i < sendTimes.length; i++) {
    const diff = now.getTime() - sendTimes[i].getTime();
    if (diff >= 0) return true;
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
  category: "social" | "content" = "social",
): Promise<void> {
  const countField = category === "content" ? "content_sent_count" : "sent_count";

  const { data } = await supabase
    .from("daily_proactive_plan")
    .select(countField)
    .eq("user_id", userId)
    .eq("plan_date", planDate)
    .single();

  await supabase
    .from("daily_proactive_plan")
    .update({ [countField]: ((data as Record<string, number>)?.[countField] ?? 0) + 1 })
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
  const fourteenDaysAgo = new Date(Date.now() - DAILY_PLAN.ENGAGEMENT_LOOKBACK_MS).toISOString();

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
  const sixHoursMs = DAILY_PLAN.RESPONSE_WINDOW_MS;
  let answered = 0;

  for (const p of proactiveDates) {
    const pTime = new Date(p.sent_at).getTime();
    const hasResponse = userMessages.some((m: { created_at: string }) => {
      const mTime = new Date(m.created_at).getTime();
      return mTime > pTime && mTime < pTime + sixHoursMs;
    });
    if (hasResponse) answered++;
  }

  // Base: proactive response rate
  const responseRate = answered / totalSent;

  // Boost: overall activity (user messages per day, capped at 1.0)
  const daySpan = Math.max(1, (Date.now() - new Date(fourteenDaysAgo).getTime()) / (24 * 60 * 60 * 1000));
  const msgsPerDay = (userMessages?.length ?? 0) / daySpan;
  // 10+ msgs/day = max activity boost (0.3), 0 msgs = no boost
  const activityBoost = Math.min(0.3, msgsPerDay / 10 * 0.3);

  // Combined: 70% response rate + 30% activity
  const score = Math.round(Math.min(1, responseRate + activityBoost) * 100) / 100;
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
