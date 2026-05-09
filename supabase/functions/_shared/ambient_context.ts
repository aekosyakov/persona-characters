// supabase/functions/_shared/ambient_context.ts
// Shared module for ambient world context: weather, calendar, season, holidays.
// Used by chat-stream (system prompt injection) and scheduled-messages (Haiku prompts).
//
// SETUP: Set OPENWEATHER_API_KEY in Supabase secrets:
//   supabase secrets set OPENWEATHER_API_KEY=<your-key>
// If the key is missing, everything still works — weather data is simply omitted.

// ---------------------------------------------------------------------------
// 1a. Character location (resolved from DB canon data)
// ---------------------------------------------------------------------------

export interface CharacterLocation {
  city: string;
  country: string;
  timezone: string;
  lat: number;
  lon: number;
}

export interface Holiday {
  month: number;
  day: number;
  name: string;
  endDay?: number; // for multi-day holidays
}

/** Canon data from DB — the sole source of character location info. */
export interface CanonLocation {
  current_city: string;
  timezone: string;
  lat?: number;
  lon?: number;
  country?: string;
  local_holidays?: Holiday[];
}

/** Resolve a CharacterLocation from canon data. Returns null if canon is missing. */
export function resolveLocation(
  _characterId: string,
  canonData?: CanonLocation | null,
): CharacterLocation | null {
  if (canonData?.current_city && canonData?.timezone) {
    return {
      city: canonData.current_city,
      country: canonData.country ?? "",
      timezone: canonData.timezone,
      lat: canonData.lat ?? 0,
      lon: canonData.lon ?? 0,
    };
  }
  return null; // No location available — skip ambient context
}

// ---------------------------------------------------------------------------
// 1b. Weather fetching (OpenWeather API) with in-memory cache (1h TTL)
// ---------------------------------------------------------------------------

export interface WeatherData {
  temp: number;
  description: string;
  icon: string;
}

interface CacheEntry {
  data: WeatherData;
  expiresAt: number;
}

const weatherCache = new Map<string, CacheEntry>();
const CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour

export async function getWeather(
  characterId: string,
  coords?: { lat: number; lon: number },
): Promise<WeatherData | null> {
  const lat = coords?.lat;
  const lon = coords?.lon;
  if (lat == null || lon == null) return null;

  const apiKey = Deno.env.get("OPENWEATHER_API_KEY");
  if (!apiKey) return null;

  // Cache key includes coords so canon-overridden locations get their own entry
  const cacheKey = `${characterId}:${lat},${lon}`;
  const cached = weatherCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  try {
    const url = `https://api.openweathermap.org/data/2.5/weather?lat=${lat}&lon=${lon}&appid=${apiKey}&units=metric`;
    const response = await fetch(url);
    if (!response.ok) {
      console.error(`OpenWeather API error for ${characterId}: ${response.status}`);
      return null;
    }

    const json = await response.json();
    const data: WeatherData = {
      temp: Math.round(json.main?.temp ?? 0),
      description: json.weather?.[0]?.description ?? "unknown",
      icon: json.weather?.[0]?.icon ?? "",
    };

    weatherCache.set(cacheKey, { data, expiresAt: Date.now() + CACHE_TTL_MS });
    return data;
  } catch (err) {
    console.error(`Weather fetch failed for ${characterId}:`, err);
    return null;
  }
}

// ---------------------------------------------------------------------------
// 1c. Calendar context (timezone-aware)
// ---------------------------------------------------------------------------

export interface CalendarContext {
  dayOfWeek: string;
  timeOfDay: "morning" | "afternoon" | "evening" | "night";
  season: string;
  date: string;
  nearestHoliday: string | null;
}

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/** Get the local Date parts in a given timezone */
function getLocalParts(timezone: string): { year: number; month: number; day: number; hour: number; weekday: number } {
  const now = new Date();

  const yearFmt = new Intl.DateTimeFormat("en-US", { timeZone: timezone, year: "numeric" });
  const monthFmt = new Intl.DateTimeFormat("en-US", { timeZone: timezone, month: "numeric" });
  const dayFmt = new Intl.DateTimeFormat("en-US", { timeZone: timezone, day: "numeric" });
  const hourFmt = new Intl.DateTimeFormat("en-US", { timeZone: timezone, hour: "numeric", hour12: false });
  const weekdayFmt = new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "short" });

  const year = parseInt(yearFmt.format(now), 10);
  const month = parseInt(monthFmt.format(now), 10); // 1-12
  const day = parseInt(dayFmt.format(now), 10);
  const hour = parseInt(hourFmt.format(now), 10);

  // Map weekday string to index
  const wdStr = weekdayFmt.format(now);
  const wdMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const weekday = wdMap[wdStr] ?? 0;

  return { year, month, day, hour, weekday };
}

function getTimeOfDayFromHour(hour: number): "morning" | "afternoon" | "evening" | "night" {
  if (hour >= 6 && hour < 12) return "morning";
  if (hour >= 12 && hour < 18) return "afternoon";
  if (hour >= 18 && hour < 23) return "evening";
  return "night";
}

/** All characters are in the northern hemisphere */
function getSeason(month: number): string {
  if (month >= 3 && month <= 5) return "spring";
  if (month >= 6 && month <= 8) return "summer";
  if (month >= 9 && month <= 11) return "autumn";
  return "winter";
}

// ---------------------------------------------------------------------------
// Holiday data
// ---------------------------------------------------------------------------

const INTERNATIONAL_HOLIDAYS: Holiday[] = [
  { month: 1,  day: 1,  name: "New Year's Day" },
  { month: 2,  day: 14, name: "Valentine's Day" },
  { month: 3,  day: 8,  name: "International Women's Day" },
  { month: 10, day: 31, name: "Halloween" },
  { month: 12, day: 25, name: "Christmas" },
  { month: 12, day: 31, name: "New Year's Eve" },
];

/**
 * Find the nearest upcoming holiday within 7 days.
 * Returns a formatted string like "Valentine's Day (Feb 14)" or null.
 */
function getNearestHoliday(localHolidays: Holiday[], month: number, day: number): string | null {
  const allHolidays = [
    ...INTERNATIONAL_HOLIDAYS,
    ...localHolidays,
  ];

  let nearest: { name: string; month: number; day: number; daysAway: number } | null = null;

  for (const h of allHolidays) {
    // Calculate days until this holiday (simple within-year check)
    // Use day-of-year approximation: month*31+day is close enough for 7-day window
    const holidayApprox = h.month * 31 + h.day;
    const currentApprox = month * 31 + day;
    let daysAway = holidayApprox - currentApprox;

    // Handle year wrap (e.g., late December looking at Jan 1)
    if (daysAway < 0) {
      daysAway += 12 * 31;
    }

    if (daysAway <= 7 && daysAway >= 0) {
      if (!nearest || daysAway < nearest.daysAway) {
        nearest = { name: h.name, month: h.month, day: h.day, daysAway };
      }
    }
  }

  if (!nearest) return null;

  const monthName = MONTH_NAMES[nearest.month - 1];
  const shortMonth = monthName.slice(0, 3);
  return `${nearest.name} (${shortMonth} ${nearest.day})`;
}

export function getCalendarContext(
  timezone?: string,
  localHolidays?: Holiday[],
): CalendarContext {
  const tz = timezone;
  if (!tz) {
    // Fallback to UTC
    const now = new Date();
    return {
      dayOfWeek: DAY_NAMES[now.getUTCDay()],
      timeOfDay: getTimeOfDayFromHour(now.getUTCHours()),
      season: getSeason(now.getUTCMonth() + 1),
      date: `${MONTH_NAMES[now.getUTCMonth()]} ${now.getUTCDate()}`,
      nearestHoliday: null,
    };
  }

  const { year: _year, month, day, hour, weekday } = getLocalParts(tz);

  return {
    dayOfWeek: DAY_NAMES[weekday],
    timeOfDay: getTimeOfDayFromHour(hour),
    season: getSeason(month),
    date: `${MONTH_NAMES[month - 1]} ${day}`,
    nearestHoliday: getNearestHoliday(localHolidays ?? [], month, day),
  };
}

// ---------------------------------------------------------------------------
// 1c-2. User-side time context — separate from character's ambient
// ---------------------------------------------------------------------------

/**
 * Build a one-line context block telling Claude what time it is FOR THE
 * USER, not for the character. Without this, characters who live in a
 * different timezone (or whose canon timezone is missing → defaults to UTC
 * elsewhere) referenced "almost 3am" while the user was actually at 5am
 * Amsterdam — Nikki guessing UTC when fractalkunst was at CEST. Reported
 * 27 Apr by alexdepijp.
 *
 * Empty string when timezone is missing — caller skips injection.
 */
export function buildUserTimeContext(timezone: string | null | undefined): string {
  if (!timezone) return "";
  try {
    const { hour, weekday } = getLocalParts(timezone);
    const dayName = DAY_NAMES[weekday];
    // `Intl.DateTimeFormat` quirk: a lone `minute: "2-digit"` without
    // `hour` falls back to numeric width — so 00:01 came out as "12:1 AM"
    // and Claude read it as "12:10". Pad locally instead. (See user memory
    // entry "feedback-intl-date-format-padding.md" for the original burn.)
    const minuteFmt = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
    // formatToParts so we don't have to re-parse the assembled string.
    const minutePart = minuteFmt.formatToParts(new Date()).find((p) => p.type === "minute")?.value ?? "00";
    const minute = minutePart.padStart(2, "0");
    const h12 = hour === 0 ? 12 : hour > 12 ? hour - 12 : hour;
    const ampm = hour < 12 ? "AM" : "PM";
    const period = describeUserHour(hour);
    return `[User local time: ${dayName} ${h12}:${minute} ${ampm} in ${timezone}${
      period ? ` (${period})` : ""
    }. Use this to react naturally — don't assume your own timezone.]`;
  } catch {
    return ""; // bad timezone string — silently skip
  }
}

function describeUserHour(hour: number): string | null {
  if (hour >= 0 && hour < 5) return "very late night / early morning";
  if (hour >= 5 && hour < 8) return "very early morning";
  if (hour >= 22) return "late night";
  return null;
}

// ---------------------------------------------------------------------------
// 1d. Build ambient context string (for system prompt injection)
// ---------------------------------------------------------------------------

export async function buildAmbientContext(
  characterId: string,
  canon?: CanonLocation | null,
): Promise<string> {
  const location = resolveLocation(characterId, canon);
  if (!location) return "";

  const calendar = getCalendarContext(location.timezone, canon?.local_holidays);
  const weather = await getWeather(characterId, { lat: location.lat, lon: location.lon });

  let ctx = `[Context: It's ${calendar.dayOfWeek} ${calendar.timeOfDay} in ${location.city}.`;

  if (weather) {
    ctx += ` Weather: ${weather.temp}\u00B0C, ${weather.description}.`;
  }

  ctx += ` Season: ${calendar.season}.`;

  if (calendar.nearestHoliday) {
    ctx += ` Upcoming: ${calendar.nearestHoliday}.`;
  }

  ctx += "\nUse this naturally in conversation if relevant \u2014 don't force it.]";

  return ctx;
}

// ---------------------------------------------------------------------------
// 1e. Build character status line (for character cards on home/browse screens)
// ---------------------------------------------------------------------------

export async function buildCharacterStatus(
  characterId: string,
  canon?: CanonLocation | null,
): Promise<string> {
  const location = resolveLocation(characterId, canon);
  if (!location) return "";

  const calendar = getCalendarContext(location.timezone, canon?.local_holidays);
  const weather = await getWeather(characterId, { lat: location.lat, lon: location.lon });

  if (weather) {
    // "Rainy evening in Lisbon" / "Sunny morning in Kyoto"
    const weatherAdj = weatherDescriptionToAdjective(weather.description);
    return `${weatherAdj} ${calendar.timeOfDay} in ${location.city}`;
  }

  // Fallback: time-only
  return `${capitalize(calendar.timeOfDay)} in ${location.city}`;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Map OpenWeather description to a short adjective for status lines */
function weatherDescriptionToAdjective(desc: string): string {
  const lower = desc.toLowerCase();
  if (lower.includes("rain") || lower.includes("drizzle")) return "Rainy";
  if (lower.includes("snow")) return "Snowy";
  if (lower.includes("thunder") || lower.includes("storm")) return "Stormy";
  if (lower.includes("cloud") || lower.includes("overcast")) return "Cloudy";
  if (lower.includes("clear") || lower.includes("sun")) return "Sunny";
  if (lower.includes("fog") || lower.includes("mist") || lower.includes("haze")) return "Foggy";
  if (lower.includes("wind")) return "Windy";
  // Default: capitalize the first word
  return capitalize(lower.split(" ")[0]);
}
