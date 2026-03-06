// supabase/functions/_shared/integration_triggers.ts
//
// Detects integration triggers for proactive messages.
// Returns triggers sorted by priority (spec v2 Section 6.3).
//
// Priority 1: Achievement unlocked (Steam) — skipped for now
// Priority 2: Calendar — important event < 2 hours
// Priority 3: TV Show — new episode today
// Priority 4: Music — emotional pattern (late-night listening)
// Priority 5: Music — currently playing (lowest, skip if budget spent)

import type { CalendarContext } from "./google_calendar.ts";
import type { TvContext } from "./tvmaze_context.ts";

export interface IntegrationTrigger {
  priority: number;
  type: "achievement" | "calendar" | "tv" | "music";
  hint: string; // natural language context for the prompt
  dataKey: string; // dedup key for proactive_message_log
}

interface MusicData {
  now_playing?: { title: string; artist: string };
  is_playing?: boolean;
  synced_at?: string;
}

/**
 * Detect integration triggers from available context.
 * Returns triggers sorted by priority (1 = highest).
 */
export function detectTriggers(opts: {
  calendar: CalendarContext | null;
  tv: TvContext | null;
  music: MusicData | null;
  localHour: number;
}): IntegrationTrigger[] {
  const triggers: IntegrationTrigger[] = [];

  // --- Priority 2: Calendar — important event < 2 hours ---
  if (opts.calendar?.nextEvent) {
    const { title, minutesUntil } = opts.calendar.nextEvent;
    if (minutesUntil <= 120 && minutesUntil > 0) {
      triggers.push({
        priority: 2,
        type: "calendar",
        hint: buildCalendarHint(title, minutesUntil, opts.calendar),
        dataKey: `event:${title.toLowerCase().replace(/\s+/g, "_")}`,
      });
    }
  }

  // --- Priority 3: TV Show — new episode today ---
  if (opts.tv?.shows) {
    for (const show of opts.tv.shows) {
      if (show.next_episode?.includes("airs today")) {
        triggers.push({
          priority: 3,
          type: "tv",
          hint: `The user watches "${show.name}". A new episode airs TODAY: ${show.next_episode}. Spoiler level: ${show.spoiler_level}. Get excited about it naturally — like a friend who also watches the show.`,
          dataKey: `tv:${show.name.toLowerCase().replace(/\s+/g, "_")}_new_ep`,
        });
      }
      // Also trigger for episodes that aired yesterday (user might not know)
      if (show.last_aired?.includes("aired yesterday") || show.last_aired?.includes("aired today")) {
        triggers.push({
          priority: 3,
          type: "tv",
          hint: `The user watches "${show.name}". ${show.last_aired}. Spoiler level: ${show.spoiler_level}. Ask if they watched it — brief, excited, like a friend.`,
          dataKey: `tv:${show.name.toLowerCase().replace(/\s+/g, "_")}_recent`,
        });
      }
    }
  }

  // --- Priority 4: Music — emotional pattern (late-night listening) ---
  if (opts.music?.now_playing && opts.music.synced_at) {
    const syncAge = Date.now() - new Date(opts.music.synced_at).getTime();
    const syncFresh = syncAge < 4 * 60 * 60 * 1000; // within 4 hours

    if (syncFresh) {
      // Late-night music (synced between 23:00-05:00 local)
      const syncHour = getSyncLocalHour(opts.music.synced_at, opts.localHour);
      if (syncHour !== null && (syncHour >= 23 || syncHour < 5)) {
        triggers.push({
          priority: 4,
          type: "music",
          hint: `The user was listening to "${opts.music.now_playing.title}" by ${opts.music.now_playing.artist} late at night. This might indicate they couldn't sleep or are going through something. Send a caring, gentle check-in. Don't mention the exact time — just notice the late-night mood.`,
          dataKey: `music:late_${opts.music.now_playing.title.toLowerCase().replace(/\s+/g, "_")}`,
        });
      }

      // Priority 5: Currently playing (daytime)
      if (opts.music.is_playing && opts.localHour >= 8 && opts.localHour < 23) {
        triggers.push({
          priority: 5,
          type: "music",
          hint: `The user is currently listening to "${opts.music.now_playing.title}" by ${opts.music.now_playing.artist}. You can mention it casually if it fits — like you noticed the same song or it reminds you of something. Don't be creepy about knowing what they're listening to.`,
          dataKey: `music:playing_${opts.music.now_playing.artist.toLowerCase().replace(/\s+/g, "_")}`,
        });
      }
    }
  }

  // Sort by priority (lowest number = highest priority)
  triggers.sort((a, b) => a.priority - b.priority);
  return triggers;
}

function buildCalendarHint(
  title: string,
  minutesUntil: number,
  cal: CalendarContext,
): string {
  const timeDesc = minutesUntil <= 30
    ? "very soon (under 30 min)"
    : minutesUntil <= 60
      ? "in about an hour"
      : "in a couple hours";

  let hint = `The user has "${title}" coming up ${timeDesc}.`;

  if (cal.mood) {
    switch (cal.mood.mood) {
      case "focus":
        hint += " This seems important — wish them luck or ask if they're ready. Brief.";
        break;
      case "energy":
        hint += " It's a workout/active event — pump them up or just acknowledge it.";
        break;
      case "celebration":
        hint += " It's a celebration — be excited for them!";
        break;
      default:
        hint += " Just mention it naturally, like a friend who remembers their schedule.";
    }
  } else {
    hint += " Mention it naturally, like a friend who remembers their schedule.";
  }

  return hint;
}

/**
 * Estimate the local hour when the music was synced.
 * Uses the delta between sync time and now, applied to the current local hour.
 */
function getSyncLocalHour(
  syncedAt: string,
  currentLocalHour: number,
): number | null {
  try {
    const syncMs = new Date(syncedAt).getTime();
    const nowMs = Date.now();
    const deltaHours = (nowMs - syncMs) / (60 * 60 * 1000);
    // Estimate what hour it was locally when the sync happened
    let syncHour = Math.round(currentLocalHour - deltaHours) % 24;
    if (syncHour < 0) syncHour += 24;
    return syncHour;
  } catch {
    return null;
  }
}
