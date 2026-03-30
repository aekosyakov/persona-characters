// supabase/functions/_shared/google_calendar.ts
//
// Server-side Google Calendar context provider.
// Fetches today + tomorrow events via Google Calendar API,
// caches for 15 minutes, auto-refreshes expired access tokens.

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

const GOOGLE_CLIENT_ID = Deno.env.get("GOOGLE_CLIENT_ID") ?? "";
const GOOGLE_CLIENT_SECRET = Deno.env.get("GOOGLE_CLIENT_SECRET") ?? "";

const CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes

// ────────────────────────────────────────────
// Public types
// ────────────────────────────────────────────

export interface CalendarEvent {
  title: string;
  time: string; // "14:00-15:00" or "All day"
  startMs: number;
  endMs: number;
  isAllDay: boolean;
}

export interface MoodContext {
  mood: "focus" | "relax" | "energy" | "celebration" | "wind-down" | "morning";
  reason: string;
  intensity: "subtle" | "direct";
}

export interface CalendarContext {
  isInMeeting: boolean;
  currentEvent: string | null;
  todayEvents: CalendarEvent[];
  tomorrowEvents: CalendarEvent[];
  freeEveningToday: boolean;
  busyLevel: "light" | "moderate" | "packed";
  nextEvent: { title: string; minutesUntil: number } | null;
  mood: MoodContext | null;
}

// ────────────────────────────────────────────
// Main entry point
// ────────────────────────────────────────────

export async function getCalendarContext(
  supabase: SupabaseClient,
  userId: string,
): Promise<CalendarContext | null> {
  try {
    // 1. Get the Google token that has calendar scope.
    // User may have multiple Google accounts — find the one linked to google_calendar integration.
    const { data: integration } = await supabase
      .from("user_integrations")
      .select("google_email")
      .eq("user_id", userId)
      .eq("integration_type", "google_calendar")
      .eq("enabled", true)
      .maybeSingle();

    let tokenQuery = supabase
      .from("google_tokens")
      .select("*")
      .eq("user_id", userId)
      .eq("is_active", true);

    // If we know which Google account, use it directly
    if (integration?.google_email) {
      tokenQuery = tokenQuery.eq("google_email", integration.google_email);
    }

    const { data: tokenRows } = await tokenQuery;

    // Find the token with calendar scope
    const tokenData = (tokenRows ?? []).find((t: { scopes: string[] }) =>
      (t.scopes ?? []).some((s: string) => s.includes("calendar")),
    );

    console.log(`[google_calendar] Token lookup: integration_email=${integration?.google_email ?? "none"}, tokenRows=${(tokenRows ?? []).length}, matched=${!!tokenData}`);

    if (!tokenData) {
      console.error(`[google_calendar] No token with calendar scope found for user ${userId}`);
      return null;
    }

    // 2. Check cache
    const today = new Date().toISOString().split("T")[0];
    const { data: cached } = await supabase
      .from("calendar_context_cache")
      .select("events_json, fetched_at")
      .eq("user_id", userId)
      .eq("context_date", today)
      .single();

    if (cached) {
      const age = Date.now() - new Date(cached.fetched_at).getTime();
      if (age < CACHE_TTL_MS) {
        return processRawEvents(cached.events_json);
      }
    }

    // 3. Ensure fresh access token
    let accessToken = tokenData.access_token as string;
    const expiresAt = new Date(tokenData.token_expires_at).getTime();
    if (Date.now() > expiresAt - 60_000) {
      // Expired or about to expire — refresh
      const refreshed = await refreshGoogleToken(
        supabase,
        tokenData.refresh_token,
        userId,
      );
      if (!refreshed) return null;
      accessToken = refreshed;
    }

    // 4. Fetch events from Google Calendar API
    const now = new Date();
    const todayStart = startOfDay(now).toISOString();
    const tomorrowEnd = endOfDay(addDays(now, 1)).toISOString();

    const eventsUrl =
      "https://www.googleapis.com/calendar/v3/calendars/primary/events?" +
      new URLSearchParams({
        timeMin: todayStart,
        timeMax: tomorrowEnd,
        singleEvents: "true",
        orderBy: "startTime",
        fields: "items(summary,start,end,status)",
        maxResults: "20",
      });

    const eventsRes = await fetch(eventsUrl, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });

    if (!eventsRes.ok) {
      const body = await eventsRes.text();
      console.error(
        `[google_calendar] API error ${eventsRes.status}: ${body}`,
      );

      // Token might have been revoked
      if (eventsRes.status === 401) {
        await supabase
          .from("google_tokens")
          .update({ is_active: false })
          .eq("id", tokenData.id);
      }
      return null;
    }

    const { items } = await eventsRes.json();
    const rawEvents = items ?? [];

    // 5. Cache for 15 minutes
    await supabase.from("calendar_context_cache").upsert(
      {
        user_id: userId,
        context_date: today,
        events_json: rawEvents,
        fetched_at: new Date().toISOString(),
      },
      { onConflict: "user_id, context_date" },
    );

    return processRawEvents(rawEvents);
  } catch (err) {
    console.error("[google_calendar] Error:", err);
    return null;
  }
}

// ────────────────────────────────────────────
// Token refresh
// ────────────────────────────────────────────

async function refreshGoogleToken(
  supabase: SupabaseClient,
  refreshToken: string,
  userId: string,
): Promise<string | null> {
  try {
    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: GOOGLE_CLIENT_ID,
        client_secret: GOOGLE_CLIENT_SECRET,
        refresh_token: refreshToken,
        grant_type: "refresh_token",
      }),
    });

    const data = await res.json();

    if (data.error) {
      console.error("[google_calendar] Token refresh error:", data.error);
      await supabase
        .from("google_tokens")
        .update({ is_active: false })
        .eq("user_id", userId);
      return null;
    }

    // Update stored access token
    const updateFields: Record<string, unknown> = {
      access_token: data.access_token,
      token_expires_at: new Date(
        Date.now() + (data.expires_in || 3600) * 1000,
      ).toISOString(),
      updated_at: new Date().toISOString(),
    };

    // Google may issue a new refresh token
    if (data.refresh_token) {
      updateFields.refresh_token = data.refresh_token;
    }

    await supabase
      .from("google_tokens")
      .update(updateFields)
      .eq("id", tokenData.id);

    return data.access_token;
  } catch (err) {
    console.error("[google_calendar] Token refresh failed:", err);
    return null;
  }
}

// ────────────────────────────────────────────
// Event processing
// ────────────────────────────────────────────

interface GoogleEvent {
  summary?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
  status?: string;
}

function processRawEvents(items: GoogleEvent[]): CalendarContext {
  const now = new Date();
  const nowMs = now.getTime();
  const todayStr = now.toISOString().split("T")[0];
  const tomorrowStr = addDays(now, 1).toISOString().split("T")[0];

  const todayEvents: CalendarEvent[] = [];
  const tomorrowEvents: CalendarEvent[] = [];

  for (const item of items) {
    if (item.status === "cancelled") continue;

    const isAllDay = !item.start?.dateTime;
    const startStr = item.start?.dateTime ?? item.start?.date ?? "";
    const endStr = item.end?.dateTime ?? item.end?.date ?? "";
    const eventDate = startStr.split("T")[0];

    const startMs = isAllDay ? 0 : new Date(startStr).getTime();
    const endMs = isAllDay ? 0 : new Date(endStr).getTime();

    const formatted: CalendarEvent = {
      title: item.summary || "Busy",
      time: isAllDay
        ? "All day"
        : `${formatTime(startStr)}-${formatTime(endStr)}`,
      startMs,
      endMs,
      isAllDay,
    };

    if (eventDate === todayStr) {
      todayEvents.push(formatted);
    } else if (eventDate === tomorrowStr) {
      tomorrowEvents.push(formatted);
    }
  }

  // Currently in a meeting?
  const currentMeeting = todayEvents.find(
    (e) => !e.isAllDay && nowMs >= e.startMs && nowMs <= e.endMs,
  );

  // Next upcoming event
  const upcoming = todayEvents.find(
    (e) => !e.isAllDay && e.startMs > nowMs,
  );
  const minutesUntil = upcoming
    ? Math.round((upcoming.startMs - nowMs) / 60_000)
    : null;

  // Free evening (no events after 18:00)
  const eveningEvents = todayEvents.filter((e) => {
    if (e.isAllDay) return false;
    return new Date(e.startMs).getHours() >= 18;
  });

  // Busy level (excluding all-day events)
  const timedEvents = todayEvents.filter((e) => !e.isAllDay);
  const busyLevel: CalendarContext["busyLevel"] =
    timedEvents.length >= 5
      ? "packed"
      : timedEvents.length >= 3
        ? "moderate"
        : "light";

  const calCtx: CalendarContext = {
    isInMeeting: !!currentMeeting,
    currentEvent: currentMeeting?.title ?? null,
    todayEvents,
    tomorrowEvents,
    freeEveningToday: eveningEvents.length === 0,
    busyLevel,
    nextEvent: upcoming
      ? { title: upcoming.title, minutesUntil: minutesUntil! }
      : null,
    mood: null,
  };

  calCtx.mood = deriveMood(calCtx, now);
  return calCtx;
}

// ────────────────────────────────────────────
// Mood derivation for cross-integration playlists
// ────────────────────────────────────────────

const HIGH_STAKES_KEYWORDS = [
  "pitch",
  "interview",
  "presentation",
  "demo",
  "review",
  "exam",
  "defense",
  "meeting with",
  "1:1",
  "one-on-one",
  "питч",
  "интервью",
  "презентация",
  "экзамен",
  "защита",
];

const WORKOUT_KEYWORDS = [
  "gym",
  "workout",
  "run",
  "running",
  "yoga",
  "swim",
  "training",
  "crossfit",
  "тренировка",
  "спортзал",
  "бег",
  "йога",
  "плавание",
];

const DEADLINE_KEYWORDS = ["deadline", "due", "дедлайн", "срок", "сдача"];

const CELEBRATION_KEYWORDS = [
  "birthday",
  "party",
  "celebration",
  "wedding",
  "anniversary",
  "день рождения",
  "праздник",
  "свадьба",
  "юбилей",
];

function deriveMood(ctx: CalendarContext, now: Date): MoodContext | null {
  const hour = now.getHours();
  const isWeekend = [0, 6].includes(now.getDay());

  // Don't suggest music when in a meeting
  if (ctx.isInMeeting) return null;

  // 1. Celebration event today
  for (const e of ctx.todayEvents) {
    const title = e.title.toLowerCase();
    if (CELEBRATION_KEYWORDS.some((w) => title.includes(w))) {
      return {
        mood: "celebration",
        reason: `"${e.title}" today`,
        intensity: "direct",
      };
    }
  }

  // 2. High-stakes event in < 2 hours
  if (ctx.nextEvent && ctx.nextEvent.minutesUntil < 120) {
    const title = ctx.nextEvent.title.toLowerCase();
    if (HIGH_STAKES_KEYWORDS.some((w) => title.includes(w))) {
      return {
        mood: "focus",
        reason: `"${ctx.nextEvent.title}" in ${ctx.nextEvent.minutesUntil}min`,
        intensity: "direct",
      };
    }
  }

  // 3. Workout event in < 1 hour
  if (ctx.nextEvent && ctx.nextEvent.minutesUntil < 60) {
    const title = ctx.nextEvent.title.toLowerCase();
    if (WORKOUT_KEYWORDS.some((w) => title.includes(w))) {
      return {
        mood: "energy",
        reason: `"${ctx.nextEvent.title}" soon`,
        intensity: "direct",
      };
    }
  }

  // 4. Free evening after packed day
  if (ctx.busyLevel === "packed" && ctx.freeEveningToday && hour >= 17) {
    return {
      mood: "wind-down",
      reason: "Packed day, evening free",
      intensity: "direct",
    };
  }

  // 5. Weekend morning, nothing planned
  if (isWeekend && hour < 12 && ctx.todayEvents.length === 0) {
    return {
      mood: "morning",
      reason: "Lazy weekend morning",
      intensity: "subtle",
    };
  }

  // 6. Late night + deadline tomorrow
  if (hour >= 22) {
    const hasTomorrowDeadline = ctx.tomorrowEvents.some((e) => {
      const title = e.title.toLowerCase();
      return DEADLINE_KEYWORDS.some((w) => title.includes(w));
    });
    if (hasTomorrowDeadline) {
      return {
        mood: "focus",
        reason: "Deadline tomorrow, late night work",
        intensity: "subtle",
      };
    }
  }

  // 7. Packed day, afternoon break
  if (ctx.busyLevel === "packed" && hour >= 12 && hour <= 17) {
    return {
      mood: "relax",
      reason: "Packed day, decompression break",
      intensity: "subtle",
    };
  }

  return null;
}

// ────────────────────────────────────────────
// Format for Claude prompt
// ────────────────────────────────────────────

export function formatCalendarForPrompt(ctx: CalendarContext): string {
  const now = new Date();
  const dayNames = [
    "Sunday",
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
  ];
  const dayName = dayNames[now.getDay()];
  const timeStr = now.toLocaleTimeString("en", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

  const lines: string[] = [];
  lines.push(`Time: ${dayName}, ${timeStr} (user's local time)`);

  if (ctx.isInMeeting && ctx.currentEvent) {
    lines.push(`Currently: In a meeting ("${ctx.currentEvent}")`);
  }

  if (ctx.todayEvents.length > 0) {
    lines.push(
      `Today: ${ctx.todayEvents.length} event${ctx.todayEvents.length > 1 ? "s" : ""} (${ctx.busyLevel} day)`,
    );
    for (const e of ctx.todayEvents) {
      const marker = ctx.isInMeeting && e.title === ctx.currentEvent ? " (NOW)" : "";
      lines.push(`  - ${e.time} ${e.title}${marker}`);
    }
  } else {
    lines.push("Today: No events — free day!");
  }

  if (ctx.freeEveningToday && ctx.todayEvents.length > 0) {
    lines.push("Free evening today");
  }

  if (ctx.nextEvent) {
    lines.push(
      `Next: "${ctx.nextEvent.title}" in ${ctx.nextEvent.minutesUntil} minutes`,
    );
  }

  if (ctx.tomorrowEvents.length > 0) {
    const tLevel =
      ctx.tomorrowEvents.length >= 5
        ? "packed"
        : ctx.tomorrowEvents.length >= 3
          ? "moderate"
          : "light";
    lines.push(
      `Tomorrow: ${ctx.tomorrowEvents.length} event${ctx.tomorrowEvents.length > 1 ? "s" : ""} (${tLevel} day)`,
    );
    for (const e of ctx.tomorrowEvents) {
      lines.push(`  - ${e.time} ${e.title}`);
    }
  }

  if (ctx.mood) {
    const moodLabels: Record<string, string> = {
      focus: "Focus/concentration — user needs to prepare",
      relax: "Calm/decompression — user needs a break",
      energy: "High energy — user is about to be active",
      celebration: "Celebration — festive mood",
      "wind-down": "Wind-down — time to relax after busy day",
      morning: "Lazy morning — relaxed weekend vibes",
    };
    lines.push(
      `Mood: ${moodLabels[ctx.mood.mood] ?? ctx.mood.mood} (${ctx.mood.reason})`,
    );
  }

  return lines.join("\n");
}

// ────────────────────────────────────────────
// Date helpers
// ────────────────────────────────────────────

function startOfDay(d: Date): Date {
  const r = new Date(d);
  r.setHours(0, 0, 0, 0);
  return r;
}

function endOfDay(d: Date): Date {
  const r = new Date(d);
  r.setHours(23, 59, 59, 999);
  return r;
}

function addDays(d: Date, n: number): Date {
  const r = new Date(d);
  r.setDate(r.getDate() + n);
  return r;
}

function formatTime(isoStr: string): string {
  const d = new Date(isoStr);
  return d.toLocaleTimeString("en", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}
