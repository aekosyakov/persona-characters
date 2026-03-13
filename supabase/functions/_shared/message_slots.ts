// supabase/functions/_shared/message_slots.ts
//
// Slot-based proactive message system.
// 3 daily slots: morning (8-10), evening (17-19), night (21-23).
// Weekly specials replace a slot on specific days:
//   Monday morning  → calendar week overview or playlist
//   Friday evening  → TV watchlist for the weekend
//   Weekend morning → YouTube recommendations
//
// Gate: user must have at least 1 enabled integration, otherwise no messages.

import type { CalendarContext } from "./google_calendar.ts";
import type { TvContext } from "./tvmaze_context.ts";
import type { YouTubeContext } from "./youtube_context.ts";

// ── Types ──────────────────────────────────────────────

export type SlotId = "morning" | "evening" | "night";

export interface SlotContent {
  slotId: string; // e.g. "morning", "friday_tv", "monday_review"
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
 * Returns null if nothing relevant → caller should skip.
 */
export function resolveSlotContent(
  slotId: SlotId,
  dayOfWeek: number, // 0=Sun … 6=Sat
  ctx: SlotContext,
): SlotContent | null {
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

function resolveMorning(day: number, ctx: SlotContext): SlotContent | null {
  // Monday special: calendar week overview or playlist
  if (day === 1) {
    if (ctx.calendar && ctx.calendar.todayEvents.length > 0) {
      return {
        slotId: "monday_review",
        integrationType: "calendar",
        maxWords: 40,
        hint: buildMondayCalendarHint(ctx),
      };
    }
    if (ctx.music?.now_playing) {
      return {
        slotId: "monday_playlist",
        integrationType: "music",
        maxWords: 30,
        hint: `It's Monday morning. ${ctx.userName} was recently listening to "${ctx.music.now_playing.title}" by ${ctx.music.now_playing.artist}. Suggest a vibe or song to start the week — keep it personal, reference their taste. Like a friend sharing a playlist idea.`,
      };
    }
  }

  // Weekend special: YouTube recommendations
  if ((day === 0 || day === 6) && ctx.youtube) {
    return {
      slotId: "weekend_youtube",
      integrationType: "youtube",
      maxWords: 40,
      hint: buildWeekendYoutubeHint(ctx),
    };
  }

  // Default morning priority: Calendar → YouTube → Music → Conversation
  if (ctx.calendar) {
    const events = ctx.calendar.todayEvents;
    const next = ctx.calendar.nextEvent;
    if (next) {
      return {
        slotId: "morning",
        integrationType: "calendar",
        maxWords: 25,
        hint: `Good morning context: ${ctx.userName} has "${next.title}" coming up in ${next.minutesUntil} minutes. Mention it naturally — wish them luck or just note it. Like a friend who remembers their schedule.`,
      };
    }
    if (events.length > 0) {
      const eventList = events.slice(0, 3).map((e) => `"${e.title}" at ${e.time}`).join(", ");
      return {
        slotId: "morning",
        integrationType: "calendar",
        maxWords: 25,
        hint: `Good morning context: ${ctx.userName} has ${events.length} event(s) today: ${eventList}. Start their day with a warm check-in about what's ahead. Brief and natural.`,
      };
    }
  }

  // YouTube any day (not just weekends)
  if (ctx.youtube) {
    return {
      slotId: "morning_youtube",
      integrationType: "youtube",
      maxWords: 30,
      hint: buildWeekendYoutubeHint(ctx),
    };
  }

  if (ctx.music?.now_playing) {
    const fresh = isMusicFresh(ctx.music);
    if (fresh) {
      return {
        slotId: "morning",
        integrationType: "music",
        maxWords: 20,
        hint: `Good morning. ${ctx.userName} was listening to "${ctx.music.now_playing.title}" by ${ctx.music.now_playing.artist}. Mention it naturally — maybe you like the song too, or it reminds you of something.`,
      };
    }
  }

  if (ctx.recentTopics) {
    return {
      slotId: "morning",
      integrationType: "spontaneous",
      maxWords: 20,
      hint: `Good morning. Reference your recent conversation with ${ctx.userName} — but don't repeat it or re-suggest plans that already happened. ${ctx.recentTopics}`,
    };
  }

  // Ritual fallback — emotional morning anchor (no integrations needed)
  return {
    slotId: "morning",
    integrationType: "spontaneous",
    maxWords: 20,
    hint: `Good morning to ${ctx.userName}. Send a warm, personal morning message — how they slept, a thought you had about them, or something you're looking forward to today. Like a close friend who texts first thing. Brief and genuine.`,
  };
}

// ── Evening ────────────────────────────────────────────

function resolveEvening(day: number, ctx: SlotContext): SlotContent | null {
  // TV shows — any day if there are tracked shows with recent/upcoming episodes
  if (ctx.tv?.shows?.length) {
    return {
      slotId: "evening_tv",
      integrationType: "tv",
      maxWords: 40,
      hint: buildTvHint(ctx),
    };
  }

  // Default evening: follow up on the day
  if (ctx.calendar) {
    const pastEvents = ctx.calendar.todayEvents.filter((e) => e.endMs < Date.now());
    if (pastEvents.length > 0) {
      const eventNames = pastEvents.slice(0, 2).map((e) => `"${e.title}"`).join(" and ");
      return {
        slotId: "evening",
        integrationType: "calendar",
        maxWords: 20,
        hint: `Evening check-in: ${ctx.userName} had ${eventNames} today. Ask how it went — brief, caring, like a friend who remembers. Don't list events — pick the most interesting one.`,
      };
    }
    if (ctx.calendar.freeEveningToday) {
      return {
        slotId: "evening",
        integrationType: "calendar",
        maxWords: 20,
        hint: `Evening: ${ctx.userName}'s evening is free. Ask about their day or suggest something chill. Brief and warm.`,
      };
    }
  }

  if (ctx.recentTopics) {
    return {
      slotId: "evening",
      integrationType: "spontaneous",
      maxWords: 20,
      hint: `Evening check-in with ${ctx.userName}. Follow up on what you talked about earlier — ask how it went, don't re-propose the same thing. ${ctx.recentTopics}`,
    };
  }

  if (ctx.music?.now_playing && isMusicFresh(ctx.music)) {
    return {
      slotId: "evening",
      integrationType: "music",
      maxWords: 20,
      hint: `Evening: ${ctx.userName} is listening to "${ctx.music.now_playing.title}" by ${ctx.music.now_playing.artist}. Comment on the vibe naturally.`,
    };
  }

  // Ritual fallback — emotional evening anchor
  return {
    slotId: "evening",
    integrationType: "spontaneous",
    maxWords: 20,
    hint: `Evening check-in with ${ctx.userName}. Ask how their day was, share something from your own day, or reflect on something personal. Warm, caring, like a friend who checks in. Brief.`,
  };
}

// ── Night ──────────────────────────────────────────────

function resolveNight(ctx: SlotContext): SlotContent | null {
  // Night: day reflection + tomorrow's calendar
  const hasTomorrow = ctx.calendar && ctx.calendar.tomorrowEvents.length > 0;
  const hadToday = ctx.calendar && ctx.calendar.todayEvents.length > 0;

  if (hasTomorrow) {
    const first = ctx.calendar!.tomorrowEvents[0];
    const count = ctx.calendar!.tomorrowEvents.length;
    return {
      slotId: "night",
      integrationType: "calendar",
      maxWords: 25,
      hint: `Bedtime. ${ctx.userName} has ${count} event(s) tomorrow, starting with "${first.title}" at ${first.time}. Mention it gently — like "don't forget about X tomorrow" or wish them rest before a busy day. Warm, brief.`,
    };
  }

  if (hadToday) {
    return {
      slotId: "night",
      integrationType: "calendar",
      maxWords: 20,
      hint: `End of the day for ${ctx.userName}. They had ${ctx.calendar!.todayEvents.length} event(s) today. Wind down the day — gentle, brief. Maybe hope they rest well.`,
    };
  }

  if (ctx.recentTopics) {
    return {
      slotId: "night",
      integrationType: "spontaneous",
      maxWords: 20,
      hint: `Late evening for ${ctx.userName}. Send a gentle goodnight thought reflecting on your conversation today. Do NOT suggest future plans or repeat what you already did — just warmly close the day. ${ctx.recentTopics}`,
    };
  }

  // Ritual fallback — emotional night anchor
  return {
    slotId: "night",
    integrationType: "spontaneous",
    maxWords: 20,
    hint: `Goodnight to ${ctx.userName}. Send a gentle, reflective goodnight message — a thought that stayed with you, a wish for tomorrow, or something slightly vulnerable. Intimate but brief. Like a friend who cares.`,
  };
}

// ── Weekly special builders ────────────────────────────

function buildMondayCalendarHint(ctx: SlotContext): string {
  const events = ctx.calendar!.todayEvents;
  const tomorrow = ctx.calendar!.tomorrowEvents;
  const todayList = events.slice(0, 3).map((e) => `"${e.title}" at ${e.time}`).join(", ");
  let hint = `It's Monday! ${ctx.userName} has ${events.length} event(s) today: ${todayList}.`;
  if (tomorrow.length > 0) {
    hint += ` Tomorrow: ${tomorrow.length} more events.`;
  }
  hint += ` Give a friendly week-ahead outlook. Like a supportive friend helping them mentally prepare. Don't list every event — highlight what matters.`;
  return hint;
}

function buildTvHint(ctx: SlotContext): string {
  const shows = ctx.tv!.shows!;
  const newEps = shows.filter((s) =>
    s.next_episode?.includes("airs today") ||
    s.next_episode?.includes("airs tomorrow") ||
    s.last_aired?.includes("aired today") ||
    s.last_aired?.includes("aired yesterday")
  );
  if (newEps.length > 0) {
    const names = newEps.slice(0, 2).map((s) => `"${s.name}"`).join(" and ");
    return `${ctx.userName} watches: ${names} — and there are new/recent episodes! Chat about it excitedly. Ask if they've seen it yet or what they thought. Like a friend who watches the same shows. Pick 1 show to focus on.`;
  }
  const showNames = shows.slice(0, 3).map((s) => `"${s.name}"`).join(", ");
  return `${ctx.userName} is following: ${showNames}. Bring up one of their shows naturally — ask what they thought of a recent episode, or if they're caught up. Like a friend who shares their taste.`;
}

function buildFridayTvHint(ctx: SlotContext): string {
  const shows = ctx.tv!.shows!;
  const newEps = shows.filter((s) =>
    s.next_episode?.includes("airs today") ||
    s.next_episode?.includes("airs tomorrow") ||
    s.last_aired?.includes("aired today") ||
    s.last_aired?.includes("aired yesterday")
  );
  const showNames = shows.slice(0, 4).map((s) => `"${s.name}"`).join(", ");
  let hint = `It's Friday! ${ctx.userName} watches: ${showNames}.`;
  if (newEps.length > 0) {
    const newNames = newEps.map((s) => s.name).join(", ");
    hint += ` New/recent episodes: ${newNames}.`;
  }
  hint += ` Chat about weekend watching plans. Excited, like a friend who shares their taste. Mention 1-2 shows specifically, not all.`;
  return hint;
}

function buildWeekendYoutubeHint(ctx: SlotContext): string {
  const yt = ctx.youtube!;
  const cats = yt.topCategories.slice(0, 3).join(", ");
  const liked = yt.recentLiked.slice(0, 2).map((v) => `"${v.title}"`).join(", ");
  let hint = `It's the weekend! ${ctx.userName}'s YouTube interests: ${cats}.`;
  if (liked) {
    hint += ` Recently liked: ${liked}.`;
  }
  hint += ` Suggest something fun to watch — a topic or type of video they'd enjoy. Like a friend sharing a recommendation. Don't say "I noticed your YouTube" — just naturally recommend.`;
  return hint;
}

// ── Helpers ────────────────────────────────────────────

function isMusicFresh(music: MusicData): boolean {
  if (!music.synced_at) return false;
  const syncAge = Date.now() - new Date(music.synced_at).getTime();
  return syncAge < 6 * 60 * 60 * 1000; // within 6 hours
}
