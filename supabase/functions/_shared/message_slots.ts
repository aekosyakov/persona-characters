// supabase/functions/_shared/message_slots.ts
//
// Slot-based proactive message system — RITUAL-FIRST architecture.
// 3 daily slots: morning (8-10), evening (17-19), night (21-23).
//
// Every slot is a ritual message first (warm greeting / check-in / goodnight).
// Integration data is woven in as OPTIONAL CONTEXT when time-appropriate:
//   Morning: calendar only (day ahead). No YouTube/Music — mornings are personal.
//   Evening: TV, calendar follow-up, YouTube, music — all appropriate for evening.
//   Night:   calendar tomorrow (gentle mention). Otherwise pure ritual.

import type { CalendarContext } from "./google_calendar.ts";
import type { TvContext } from "./tvmaze_context.ts";
import type { YouTubeContext } from "./youtube_context.ts";

// ── Types ──────────────────────────────────────────────

export type SlotId = "morning" | "evening" | "night";

export interface SlotContent {
  slotId: string; // e.g. "morning", "evening", "night"
  hint: string; // natural-language context injected into the prompt
  integrationType: string; // for proactive_message_log
  maxWords: number; // word limit for the generated message
}

export interface MusicData {
  now_playing?: { title: string; artist: string };
  is_playing?: boolean;
  synced_at?: string;
}

export interface SlotContext {
  calendar: CalendarContext | null;
  tv: TvContext | null;
  music: MusicData | null;
  youtube: YouTubeContext | null;
  recentTopics: string | null; // summary of recent conversation topics
  userName: string;
}

// ── Slot detection ─────────────────────────────────────

const SLOT_RANGES: { id: SlotId; start: number; end: number }[] = [
  { id: "morning", start: 8, end: 10 },
  { id: "evening", start: 17, end: 19 },
  { id: "night", start: 21, end: 23 },
];

/** Return which slot is active for the given local hour, or null. */
export function getActiveSlot(localHour: number): SlotId | null {
  const slot = SLOT_RANGES.find((s) => localHour >= s.start && localHour < s.end);
  return slot?.id ?? null;
}

/** Dedup key for proactive_message_log. One key per slot per day. */
export function slotDataKey(slotId: string, dateStr: string): string {
  return `slot:${slotId}:${dateStr}`;
}

// ── Content resolution ─────────────────────────────────

/**
 * Determine what content this slot should contain.
 * Always returns a ritual-first message with optional integration context.
 */
export function resolveSlotContent(
  slotId: SlotId,
  dayOfWeek: number, // 0=Sun … 6=Sat
  ctx: SlotContext,
): SlotContent {
  switch (slotId) {
    case "morning":
      return resolveMorning(dayOfWeek, ctx);
    case "evening":
      return resolveEvening(dayOfWeek, ctx);
    case "night":
      return resolveNight(ctx);
  }
}

// ── Morning ────────────────────────────────────────────
// Ritual-first: warm personal morning message.
// Calendar context woven in when available (time-appropriate).
// YouTube/Music NOT included — mornings are personal, not content recs.

function resolveMorning(day: number, ctx: SlotContext): SlotContent {
  const ritual = `Good morning to ${ctx.userName}. Send a warm, personal morning message — how they slept, a thought you had about them, or something you're looking forward to today. Like a close friend who texts first thing. Brief and genuine.`;

  const contextParts: string[] = [];
  let intType = "spontaneous";

  // Calendar — appropriate for mornings (day ahead)
  if (ctx.calendar) {
    const events = ctx.calendar.todayEvents;
    const next = ctx.calendar.nextEvent;

    if (day === 1 && events.length > 0) {
      // Monday: week overview context
      const eventList = events.slice(0, 3).map((e) => `"${e.title}" at ${e.time}`).join(", ");
      contextParts.push(`It's Monday — they have ${events.length} event(s) today: ${eventList}. You could mention the week ahead.`);
      intType = "calendar";
    } else if (next) {
      contextParts.push(`They have "${next.title}" coming up in ${next.minutesUntil} minutes — you could wish them luck.`);
      intType = "calendar";
    } else if (events.length > 0) {
      const eventList = events.slice(0, 3).map((e) => `"${e.title}" at ${e.time}`).join(", ");
      contextParts.push(`They have ${events.length} event(s) today: ${eventList}.`);
      intType = "calendar";
    }
  }

  // Recent conversation — soft awareness
  if (ctx.recentTopics) {
    contextParts.push(`Recent conversation (don't repeat, just be aware): ${ctx.recentTopics}`);
  }

  const context = contextParts.length > 0
    ? `\nOPTIONAL CONTEXT (weave in naturally ONLY if it fits your message — or ignore entirely): ${contextParts.join(" | ")}`
    : "";

  return {
    slotId: "morning",
    integrationType: intType,
    maxWords: 25,
    hint: ritual + context,
  };
}

// ── Evening ────────────────────────────────────────────
// Ritual-first: warm evening check-in.
// TV shows, calendar follow-up, YouTube, music all appropriate as context.

function resolveEvening(_day: number, ctx: SlotContext): SlotContent {
  const ritual = `Evening check-in with ${ctx.userName}. Ask how their day was, share something from your own day, or reflect on something personal. Warm, caring, like a friend who checks in. Brief.`;

  const contextParts: string[] = [];
  let intType = "spontaneous";

  // TV shows — very relevant for evening
  if (ctx.tv?.shows?.length) {
    const shows = ctx.tv.shows;
    const newEps = shows.filter((s) =>
      s.next_episode?.includes("airs today") ||
      s.next_episode?.includes("airs tomorrow") ||
      s.last_aired?.includes("aired today") ||
      s.last_aired?.includes("aired yesterday")
    );
    if (newEps.length > 0) {
      const names = newEps.slice(0, 2).map((s) => `"${s.name}"`).join(" and ");
      contextParts.push(`${names} has new/recent episodes — you could bring it up, ask if they've seen it.`);
    } else {
      const showNames = shows.slice(0, 2).map((s) => `"${s.name}"`).join(", ");
      contextParts.push(`They watch ${showNames} — you could mention one naturally.`);
    }
    intType = "tv";
  }

  // Calendar follow-up — how did events go?
  if (ctx.calendar) {
    const pastEvents = ctx.calendar.todayEvents.filter((e) => e.endMs < Date.now());
    if (pastEvents.length > 0) {
      const eventNames = pastEvents.slice(0, 2).map((e) => `"${e.title}"`).join(" and ");
      contextParts.push(`They had ${eventNames} today — you could ask how it went.`);
      if (intType === "spontaneous") intType = "calendar";
    }
  }

  // YouTube — fine in evening as content recommendation
  if (ctx.youtube && contextParts.length === 0) {
    const liked = ctx.youtube.recentLiked.slice(0, 2).map((v) => `"${v.title}"`).join(", ");
    if (liked) {
      contextParts.push(`They recently liked ${liked} on YouTube — you could recommend something similar for tonight.`);
      intType = "youtube";
    }
  }

  // Music — as color/vibe
  if (ctx.music?.now_playing && isMusicFresh(ctx.music) && contextParts.length === 0) {
    contextParts.push(`They're listening to "${ctx.music.now_playing.title}" by ${ctx.music.now_playing.artist} right now.`);
    intType = "music";
  }

  // Recent conversation — soft awareness
  if (ctx.recentTopics) {
    contextParts.push(`Recent conversation (don't repeat): ${ctx.recentTopics}`);
  }

  const context = contextParts.length > 0
    ? `\nOPTIONAL CONTEXT (weave in naturally ONLY if it fits — or ignore entirely): ${contextParts.join(" | ")}`
    : "";

  return {
    slotId: "evening",
    integrationType: intType,
    maxWords: 25,
    hint: ritual + context,
  };
}

// ── Night ──────────────────────────────────────────────
// Always ritual-first. Pure goodnight.
// Calendar tomorrow as gentle mention only. No YouTube/TV/Music.

function resolveNight(ctx: SlotContext): SlotContent {
  const ritual = `Goodnight to ${ctx.userName}. Send a gentle, reflective goodnight message — a thought that stayed with you, a wish for tomorrow, or something slightly vulnerable. Intimate but brief. Like a friend who cares.`;

  const contextParts: string[] = [];
  let intType = "spontaneous";

  // Calendar tomorrow — gentle mention only
  if (ctx.calendar?.tomorrowEvents?.length) {
    const first = ctx.calendar.tomorrowEvents[0];
    const count = ctx.calendar.tomorrowEvents.length;
    contextParts.push(`They have ${count} event(s) tomorrow, starting with "${first.title}" at ${first.time} — you could gently mention it.`);
    intType = "calendar";
  }

  // Recent conversation — soft awareness
  if (ctx.recentTopics) {
    contextParts.push(`Recent conversation (don't repeat, just reflect on the day): ${ctx.recentTopics}`);
  }

  const context = contextParts.length > 0
    ? `\nOPTIONAL CONTEXT (weave in gently ONLY if it fits — or ignore entirely): ${contextParts.join(" | ")}`
    : "";

  return {
    slotId: "night",
    integrationType: intType,
    maxWords: 25,
    hint: ritual + context,
  };
}

// ── Helpers ────────────────────────────────────────────

function isMusicFresh(music: MusicData): boolean {
  if (!music.synced_at) return false;
  const syncAge = Date.now() - new Date(music.synced_at).getTime();
  return syncAge < 6 * 60 * 60 * 1000; // within 6 hours
}
