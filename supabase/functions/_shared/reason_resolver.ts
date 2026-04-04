// supabase/functions/_shared/reason_resolver.ts
//
// Proactive Messages v3: determines WHY a character texts the user.
// Every message must have a reason. No reason = no message.
//
// Priority:
//   High: calendar event, TV episode, check-in (3-day silence)
//   Medium: music pattern, follow-up / shared memory
//   Low: curiosity question, slice of life, recommendation

import type { PrioritySignal } from "./integration_triggers.ts";

// ── Types ──────────────────────────────────────────────

export type ReasonType =
  | "calendar_event"
  | "tv_episode"
  | "music_pattern"
  | "youtube_topic"
  | "check_in"
  | "follow_up"
  | "memory"
  | "curiosity"
  | "slice_of_life"
  | "recommendation"
  | "topic_intercept";

export interface MessageReason {
  type: ReasonType;
  priority: "high" | "medium" | "low";
  hint: string;
  integrationType: string; // for proactive_message_log
  dataKey: string;
}

// ── Low-priority reason templates ──────────────────────

const LOW_REASONS: Array<{ type: ReasonType; integrationType: string; hint: string }> = [
  {
    type: "curiosity",
    integrationType: "curiosity",
    hint:
      "You're curious about something and want to ask the user. Ask a genuine question — about their life, opinions, experiences, or something you've been wondering. NOT a check-in, NOT 'how are you'. A real question.",
  },
  {
    type: "slice_of_life",
    integrationType: "slice_of_life",
    hint:
      "Share something from YOUR day — something you just saw, did, felt, or noticed. A real moment, not a greeting. Like a friend who texts you a random thought.",
  },
  {
    type: "recommendation",
    integrationType: "recommendation",
    hint:
      "Recommend something to the user — a song, show, book, place, food, or activity. Something specific and personal, not generic. Explain briefly WHY you think they'd like it.",
  },
  {
    type: "memory",
    integrationType: "memory",
    hint:
      "Reference something from your past conversations — a topic you discussed, something the user told you, a joke you shared. Show that you remember and it stayed with you.",
  },
];

// ── Public API ─────────────────────────────────────────

/**
 * Determine the reason for this proactive message.
 *
 * 1. If priority signals exist (P1-P4) → use the top signal
 * 2. If user silent 3 days → check-in
 * 3. Otherwise → pick a random low-priority reason
 *
 * Avoids repeating recently used reason types.
 */
export function resolveReason(
  priorityQueue: PrioritySignal[],
  daysSinceLastMessage: number,
  messageNumberToday: number,
  alreadySentReasonTypes: string[],
): MessageReason {
  // 1. High priority: integration signals (P1-P4)
  if (priorityQueue.length > 0) {
    const signal = priorityQueue[0];
    return {
      type: signalTypeToReasonType(signal.type),
      priority: signal.priority <= 2 ? "high" : signal.priority <= 3 ? "medium" : "low",
      hint: signal.hint,
      integrationType: signal.integrationType,
      dataKey: signal.dataKey,
    };
  }

  // 2. Silence-based reasons
  if (daysSinceLastMessage >= 8) {
    // 8+ days: NOT a check-in. Something interesting to re-engage.
    return {
      type: "recommendation",
      priority: "medium",
      hint:
        "The user has been away for over a week. Don't mention their absence or guilt-trip. " +
        "Instead, share something genuinely interesting — a recommendation, a thought, or something cool you found. " +
        "Make them WANT to respond, not feel obligated.",
      integrationType: "recommendation",
      dataKey: `reengagement:${new Date().toISOString().slice(0, 10)}`,
    };
  }

  if (daysSinceLastMessage === 3) {
    return {
      type: "check_in",
      priority: "high",
      hint:
        "The user has been quiet for a few days. Send a light, no-pressure message. " +
        "NOT 'where have you been?' or 'is everything ok?'. " +
        "More like: 'вспомнила тебя' or reference something you talked about before. " +
        "Warm but brief. No guilt-tripping.",
      integrationType: "checkin",
      dataKey: `checkin:${new Date().toISOString().slice(0, 10)}`,
    };
  }

  // 3. Low priority: pick a random reason type not recently used
  const available = LOW_REASONS.filter(
    (r) => !alreadySentReasonTypes.includes(r.type),
  );
  const pool = available.length > 0 ? available : LOW_REASONS;

  // For second message of the day, prefer a different category
  const pick = pool[Math.floor(Math.random() * pool.length)];

  return {
    type: pick.type,
    priority: "low",
    hint: pick.hint,
    integrationType: pick.integrationType,
    dataKey: `${pick.type}:${new Date().toISOString().slice(0, 10)}:${messageNumberToday}`,
  };
}

// ── Helpers ────────────────────────────────────────────

function signalTypeToReasonType(signalType: string): ReasonType {
  switch (signalType) {
    case "calendar_before":
    case "calendar_after":
    case "calendar_anomaly":
      return "calendar_event";
    case "tv_new_episode":
      return "tv_episode";
    case "music_pattern":
      return "music_pattern";
    case "music_fact":
      return "recommendation";
    case "youtube_topic":
      return "youtube_topic";
    case "topic_intercept":
      return "topic_intercept";
    default:
      return "slice_of_life";
  }
}
