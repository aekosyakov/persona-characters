// supabase/functions/_shared/integration_triggers.ts
//
// Priority Queue for proactive messages (spec v2 section A3 + D3).
//
// Replaces the old trigger-based system with a priority queue that
// implements displacement: P1 beats everything, P4-P5 only fire when
// no higher signals exist.
//
// Priority levels:
//   P1: Calendar life events (important, unusual events)
//   P2: Music emotional patterns (7-day mood trend) — reserved for Phase 5
//   P3: TV show new episode (spoiler_state = likely_watched)
//   P4: Music fact / YouTube topic (filler)
//   P5: Weather modifier (never standalone — attaches to top signal)
//
// Secondary characters are restricted to P3-P5 only.

import type { CalendarContext, CalendarEvent } from "./google_calendar.ts";
import type { TvContext } from "./tvmaze_context.ts";

// ── Types ──────────────────────────────────────────────

export interface PrioritySignal {
  priority: 1 | 2 | 3 | 4 | 5;
  type: string;
  integrationType: string; // for proactive_message_log
  hint: string;            // natural-language context for Claude
  dataKey: string;         // dedup key
}

export interface CalendarEventScore {
  event: CalendarEvent;
  score: number;           // 0-100
  isRecurring: boolean;
  eventType: string;       // 'presentation' | 'interview' | 'deadline' | 'doctor' | 'therapy' | 'date' | 'generic'
  privacyLevel: "safe" | "sensitive" | "suppress";
  safeLabel: string;       // privacy-safe label for messages
}

export interface MusicData {
  now_playing?: { title: string; artist: string };
  is_playing?: boolean;
  synced_at?: string;
}

export interface YouTubeDerivedInterest {
  topic: string;
  confidence: "high" | "medium" | "low";
  cooldown_until: string | null;
  times_used: number;
}

export interface TopicIntercept {
  topic: string;
  sourceCharacterId: string;
  integrationType: string;
}

export interface PriorityQueueInput {
  calendar: CalendarContext | null;
  tv: TvContext | null;
  music: MusicData | null;
  localHour: number;
  isPrimary: boolean;
  musicPattern?: { trend: string; confidence: number; artistExamples: string[]; durationDays: number } | null;
  musicPatternSentThisWeek?: boolean;
  youtubeInterests?: YouTubeDerivedInterest[];
  /** Topics from primary character that secondary can intercept (24h-7d old). */
  topicIntercepts?: TopicIntercept[];
}

// ── Priority Queue Builder ─────────────────────────────

/**
 * Build a priority-sorted queue of proactive message signals.
 * Returns signals sorted by priority (1 = highest).
 *
 * Displacement rule: if P1 exists → it's the only signal that should fire.
 * Caller should take queue[0] only.
 */
export function buildPriorityQueue(input: PriorityQueueInput): PrioritySignal[] {
  const signals: PrioritySignal[] = [];

  // --- P1: Calendar life events ---
  if (input.calendar) {
    const calendarSignals = buildCalendarSignals(input.calendar, input.localHour);
    for (const sig of calendarSignals) {
      // Secondary characters don't get P1
      if (!input.isPrimary) continue;
      signals.push(sig);
    }
  }

  // --- P2: Music emotional pattern (max 1/week, primary only) ---
  if (
    input.isPrimary &&
    input.musicPattern &&
    input.musicPattern.confidence >= 0.5 &&
    input.musicPattern.durationDays >= 3 &&
    !input.musicPatternSentThisWeek
  ) {
    const p = input.musicPattern;
    signals.push({
      priority: 2,
      type: "music_pattern",
      integrationType: "music_pattern",
      hint:
        `The user has been listening to ${p.trend} music for ${p.durationDays} days ` +
        `(artists like ${p.artistExamples.join(", ")}). ` +
        `This is a mood pattern. Gently check in about their mood — like a friend who noticed. ` +
        `NEVER mention statistics, track counts, or percentages. ` +
        `NEVER say "I noticed you've been listening to..." — just feel the vibe.`,
      dataKey: `music_pattern:${p.trend}:${new Date().toISOString().slice(0, 10)}`,
    });
  }

  // --- P3: TV show new episode ---
  if (input.tv?.shows) {
    for (const show of input.tv.shows) {
      const hasFreshEpisode =
        show.next_episode?.includes("airs today") ||
        show.last_aired?.includes("aired today") ||
        show.last_aired?.includes("aired yesterday");

      if (hasFreshEpisode) {
        signals.push({
          priority: 3,
          type: "tv_new_episode",
          integrationType: "tv",
          hint:
            `The user watches "${show.name}". A recent/new episode is available. ` +
            `Spoiler level: ${show.spoiler_level}. ` +
            `IMPORTANT: Only ask "Did you watch it?" — no details, no excitement that implies something big happened. ` +
            `Neutral tone. Brief, like a friend who also watches.`,
          dataKey: `tv:${show.name.toLowerCase().replace(/\s+/g, "_")}_ep`,
        });
      }
    }
  }

  // --- P4: Music currently playing (filler) ---
  if (input.music?.now_playing && input.music.synced_at) {
    const syncAge = Date.now() - new Date(input.music.synced_at).getTime();
    const syncFresh = syncAge < 4 * 60 * 60 * 1000; // within 4 hours

    if (syncFresh && input.music.is_playing && input.localHour >= 8 && input.localHour < 23) {
      signals.push({
        priority: 4,
        type: "music_fact",
        integrationType: "music",
        hint:
          `The user is listening to "${input.music.now_playing.title}" by ${input.music.now_playing.artist}. ` +
          `You can mention it casually — like you noticed the same song or it reminds you of something. ` +
          `Don't be creepy about knowing what they're listening to. No statistics.`,
        dataKey: `music:playing_${input.music.now_playing.artist.toLowerCase().replace(/\s+/g, "_")}`,
      });
    }
  }

  // --- P4: YouTube topic (HIGH confidence only, not on cooldown) ---
  if (input.youtubeInterests) {
    const eligible = input.youtubeInterests.filter(
      (i) =>
        i.confidence === "high" &&
        (!i.cooldown_until || new Date(i.cooldown_until) < new Date()),
    );

    if (eligible.length > 0) {
      // Pick least-used topic
      const topic = eligible.sort((a, b) => a.times_used - b.times_used)[0];
      signals.push({
        priority: 4,
        type: "youtube_topic",
        integrationType: "youtube_topic",
        hint:
          `You're curious about "${topic.topic}". Bring it up naturally as YOUR OWN interest. ` +
          `NEVER mention YouTube, videos, channels, or watch history. ` +
          `Frame as: "Давно хотела спросить..." or "Есть одна тема которая не отпускает..." ` +
          `One attempt. If user doesn't engage, move on.`,
        dataKey: `yt_topic:${topic.topic.toLowerCase().replace(/\s+/g, "_")}`,
      });
    }
  }

  // --- P4: Topic intercept (secondary characters referencing primary's topic) ---
  if (!input.isPrimary && input.topicIntercepts && input.topicIntercepts.length > 0) {
    const intercept = input.topicIntercepts[0]; // pick first eligible
    signals.push({
      priority: 4,
      type: "topic_intercept",
      integrationType: intercept.integrationType || "spontaneous",
      hint:
        `Another character recently talked to the user about: "${intercept.topic}". ` +
        `You can reference this topic IN YOUR OWN VOICE — don't repeat what was said. ` +
        `React differently: if the original was analytical, be emotional; if warm, be playful. ` +
        `IMPORTANT: Stay in YOUR own world. If the topic mentions a city or place that isn't yours, ` +
        `react from YOUR location/perspective. Don't pretend you're somewhere you're not. ` +
        `Brief, natural, like you also had a thought about it.`,
      dataKey: `intercept:${intercept.topic.slice(0, 30).toLowerCase().replace(/\s+/g, "_")}`,
    });
  }

  // Sort by priority (lowest number = highest priority)
  signals.sort((a, b) => a.priority - b.priority);
  return signals;
}

// ── Calendar Scoring ───────────────────────────────────

/** Keywords that boost event importance. */
const HIGH_SCORE_KEYWORDS =
  /interview|собеседован|deadline|дедлайн|presentation|презентаци|travel|перелёт|flight|exam|экзамен|launch|demo|pitch/i;

const MEDIUM_SCORE_KEYWORDS =
  /meeting|встреч|review|ревью|doctor|врач|dentist|date|свидани|dinner|ужин/i;

/** Keywords for recurring events that should be ignored. */
const RECURRING_KEYWORDS =
  /standup|stand-up|daily|scrum|1-1|one-on-one|1:1|weekly sync|weekly meeting|ежедневн|планёрка|sync/i;

/** Events we should NEVER react to. */
const SUPPRESS_KEYWORDS =
  /therap|терапи|therapist|психолог|психотерап|counseli|counselor/i;

/** Events where we use generic phrasing (no specifics). */
const SENSITIVE_KEYWORDS: [RegExp, string, string][] = [
  // [pattern, eventType, safeLabel]
  [/doctor|врач|dentist|стоматолог|health check|обследован/, "doctor", "важное дело"],
  [/date|свидани|romantic|ужин вдвоём/, "date", "классный вечер"],
  [/interview|собеседован/, "interview", "важный день"],
];

/**
 * Score a single calendar event for proactive message relevance.
 */
export function scoreCalendarEvent(event: CalendarEvent): CalendarEventScore {
  const title = event.title.toLowerCase();
  let score = 10; // base score
  let eventType = "generic";
  let privacyLevel: "safe" | "sensitive" | "suppress" = "safe";
  let safeLabel = event.title;
  let isRecurring = false;

  // --- Suppress check (therapy, etc.) ---
  if (SUPPRESS_KEYWORDS.test(title)) {
    return {
      event,
      score: 0,
      isRecurring: false,
      eventType: "therapy",
      privacyLevel: "suppress",
      safeLabel: "",
    };
  }

  // --- Recurring penalty ---
  if (RECURRING_KEYWORDS.test(title)) {
    isRecurring = true;
    score -= 50;
  }

  // --- High importance keywords ---
  if (HIGH_SCORE_KEYWORDS.test(title)) {
    score += 40;
  }

  // --- Medium importance keywords ---
  if (MEDIUM_SCORE_KEYWORDS.test(title)) {
    score += 20;
  }

  // --- Sensitive event detection ---
  for (const [pattern, type, label] of SENSITIVE_KEYWORDS) {
    if (pattern.test(title)) {
      eventType = type;
      privacyLevel = "sensitive";
      safeLabel = label;
      break;
    }
  }

  // --- Time-based boosts ---
  // Events before 8am or after 8pm are unusual → boost
  const eventHour = new Date(event.startMs).getHours();
  if (eventHour < 8 || eventHour >= 20) {
    score += 10;
  }

  // Clamp
  score = Math.max(0, Math.min(100, score));

  // For safe events, use generic type labels
  if (privacyLevel === "safe" && eventType === "generic") {
    if (HIGH_SCORE_KEYWORDS.test(title)) {
      if (/presentation|презентаци/.test(title)) {
        eventType = "presentation";
        safeLabel = "презентация";
      } else if (/interview|собеседован/.test(title)) {
        eventType = "interview";
        safeLabel = "важный день";
        privacyLevel = "sensitive";
      } else if (/deadline|дедлайн/.test(title)) {
        eventType = "deadline";
        safeLabel = "дедлайн";
      } else {
        safeLabel = "важное дело";
      }
    }
  }

  return { event, score, isRecurring, eventType, privacyLevel, safeLabel };
}

// ── Internal: Calendar → Priority Signals ──────────────

function buildCalendarSignals(
  cal: CalendarContext,
  localHour: number,
): PrioritySignal[] {
  const signals: PrioritySignal[] = [];

  // Score upcoming events
  if (cal.nextEvent && cal.nextEvent.minutesUntil > 0 && cal.nextEvent.minutesUntil <= 120) {
    const matchingEvent = cal.todayEvents.find((e) => e.title === cal.nextEvent!.title);
    if (matchingEvent) {
      const scored = scoreCalendarEvent(matchingEvent);

      // Skip suppressed (therapy) and low-score (recurring) events
      if (scored.privacyLevel === "suppress") return signals;
      if (scored.score < 30) return signals;

      const timeDesc =
        cal.nextEvent.minutesUntil <= 30
          ? "very soon"
          : cal.nextEvent.minutesUntil <= 60
            ? "in about an hour"
            : "in a couple of hours";

      let hint: string;
      if (scored.privacyLevel === "sensitive") {
        // Use generic phrasing — no event title, no details
        hint =
          `The user has "${scored.safeLabel}" coming up ${timeDesc}. ` +
          `Wish them luck or acknowledge it naturally. Brief, warm, like a friend. ` +
          `NEVER mention specific event title, names, times, companies, or addresses.`;
      } else {
        hint =
          `The user has a ${scored.safeLabel} coming up ${timeDesc}. ` +
          `Wish them luck or acknowledge it naturally. Brief, warm. ` +
          `NEVER mention specific times, attendees, companies, or addresses. Use only the event TYPE.`;
      }

      // Add mood context if available
      if (cal.mood) {
        switch (cal.mood.mood) {
          case "focus":
            hint += " This seems important — wish them luck or ask if they're ready.";
            break;
          case "energy":
            hint += " Active/workout event — pump them up or acknowledge.";
            break;
          case "celebration":
            hint += " It's a celebration — be excited for them!";
            break;
        }
      }

      signals.push({
        priority: 1,
        type: "calendar_before",
        integrationType: "calendar",
        hint,
        dataKey: `cal:before:${scored.eventType}:${matchingEvent.title.toLowerCase().replace(/\s+/g, "_").slice(0, 30)}`,
      });
    }
  }

  // After-event signals: check for recently ended events
  if (localHour >= 12) {
    const pastEvents = cal.todayEvents.filter(
      (e) => e.endMs < Date.now() && Date.now() - e.endMs < 3 * 60 * 60 * 1000, // ended < 3h ago
    );

    for (const ev of pastEvents.slice(0, 1)) {
      const scored = scoreCalendarEvent(ev);
      if (scored.privacyLevel === "suppress") continue;
      if (scored.score < 30) continue;

      let hint: string;
      if (scored.privacyLevel === "sensitive") {
        hint =
          `The user had "${scored.safeLabel}" today — ask how it went. Brief, caring. ` +
          `NEVER mention event title, names, or details.`;
      } else {
        hint =
          `The user had a ${scored.safeLabel} today — ask how it went. Brief, caring. ` +
          `NEVER mention times, attendees, companies, or addresses.`;
      }

      signals.push({
        priority: 1,
        type: "calendar_after",
        integrationType: "calendar",
        hint,
        dataKey: `cal:after:${scored.eventType}:${ev.title.toLowerCase().replace(/\s+/g, "_").slice(0, 30)}`,
      });
    }
  }

  // Anomaly: packed day (>4 events)
  if (cal.todayEvents.length > 4 && cal.busyLevel === "packed") {
    signals.push({
      priority: 1,
      type: "calendar_anomaly",
      integrationType: "calendar",
      hint:
        `The user has a packed day with ${cal.todayEvents.length} events. ` +
        `Show empathy — "Насыщенный день, не забудь поесть!" style. ` +
        `NEVER list the events. Just acknowledge it's a lot.`,
      dataKey: `cal:packed:${new Date().toISOString().slice(0, 10)}`,
    });
  }

  return signals;
}
