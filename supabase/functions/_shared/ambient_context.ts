// supabase/functions/_shared/ambient_context.ts
// Shared module for ambient world context: weather, calendar, season, holidays.
// Used by chat-stream (system prompt injection) and scheduled-messages (Haiku prompts).
//
// SETUP: Set OPENWEATHER_API_KEY in Supabase secrets:
//   supabase secrets set OPENWEATHER_API_KEY=<your-key>
// If the key is missing, everything still works — weather data is simply omitted.

// ---------------------------------------------------------------------------
// 1a. Character city/timezone mapping
// ---------------------------------------------------------------------------

export interface CharacterLocation {
  city: string;
  country: string;
  timezone: string;
  lat: number;
  lon: number;
}

export const CHARACTER_LOCATIONS: Record<string, CharacterLocation> = {
  sofia:  { city: "Lisbon",      country: "Portugal",  timezone: "Europe/Lisbon",    lat: 38.72, lon: -9.14 },
  maya:   { city: "Kyoto",       country: "Japan",     timezone: "Asia/Tokyo",       lat: 35.01, lon: 135.77 },
  lena:   { city: "Berlin",      country: "Germany",   timezone: "Europe/Berlin",    lat: 52.52, lon: 13.41 },
  nadia:  { city: "Amsterdam",   country: "Netherlands", timezone: "Europe/Amsterdam", lat: 52.37, lon: 4.90 },
  marcus: { city: "New Orleans", country: "USA",       timezone: "America/Chicago",  lat: 29.95, lon: -90.07 },
  kai:    { city: "Vancouver",   country: "Canada",    timezone: "America/Vancouver", lat: 49.28, lon: -123.12 },
};

/** Optional canon data from DB — overrides CHARACTER_LOCATIONS when provided. */
export interface CanonLocation {
  current_city: string;
  timezone: string;
  lat: number;
  lon: number;
}

/** Resolve a CharacterLocation from canon data or hardcoded fallback. */
function resolveLocation(
  characterId: string,
  canon?: CanonLocation,
): CharacterLocation | undefined {
  if (canon) {
    return {
      city: canon.current_city,
      country: "",
      timezone: canon.timezone,
      lat: canon.lat,
      lon: canon.lon,
    };
  }
  return CHARACTER_LOCATIONS[characterId];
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
  const lat = coords?.lat ?? CHARACTER_LOCATIONS[characterId]?.lat;
  const lon = coords?.lon ?? CHARACTER_LOCATIONS[characterId]?.lon;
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

interface Holiday {
  month: number;
  day: number;
  name: string;
  endDay?: number; // for multi-day holidays
}

const INTERNATIONAL_HOLIDAYS: Holiday[] = [
  { month: 1,  day: 1,  name: "New Year's Day" },
  { month: 2,  day: 14, name: "Valentine's Day" },
  { month: 3,  day: 8,  name: "International Women's Day" },
  { month: 10, day: 31, name: "Halloween" },
  { month: 12, day: 25, name: "Christmas" },
  { month: 12, day: 31, name: "New Year's Eve" },
];

const LOCAL_HOLIDAYS: Record<string, Holiday[]> = {
  sofia: [
    { month: 6, day: 10, name: "Dia de Portugal" },
    { month: 6, day: 13, name: "Santo Antonio (Lisbon Festival)" },
    { month: 4, day: 25, name: "Freedom Day (Portugal)" },
  ],
  maya: [
    { month: 8, day: 13, name: "Obon", endDay: 15 },
    { month: 7, day: 7,  name: "Tanabata" },
    { month: 1, day: 1,  name: "Shogatsu (Japanese New Year)" },
    { month: 3, day: 3,  name: "Hina Matsuri (Girls' Day)" },
  ],
  lena: [
    { month: 10, day: 3, name: "German Unity Day" },
    { month: 11, day: 9, name: "Fall of the Berlin Wall Anniversary" },
  ],
  nadia: [
    { month: 7,  day: 30, name: "Throne Day (Morocco)" },
    { month: 11, day: 18, name: "Independence Day (Morocco)" },
  ],
  marcus: [
    { month: 2, day: 25, name: "Mardi Gras season" },
    { month: 7, day: 4,  name: "Independence Day" },
    { month: 4, day: 30, name: "International Jazz Day" },
  ],
  kai: [
    { month: 7, day: 1, name: "Canada Day" },
    { month: 10, day: 14, name: "Thanksgiving (Canada)" },
  ],
};

/**
 * Find the nearest upcoming holiday within 7 days.
 * Returns a formatted string like "Valentine's Day (Feb 14)" or null.
 */
function getNearestHoliday(characterId: string, month: number, day: number): string | null {
  const allHolidays = [
    ...INTERNATIONAL_HOLIDAYS,
    ...(LOCAL_HOLIDAYS[characterId] ?? []),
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
  characterId: string,
  timezone?: string,
): CalendarContext {
  const tz = timezone ?? CHARACTER_LOCATIONS[characterId]?.timezone;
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
    nearestHoliday: getNearestHoliday(characterId, month, day),
  };
}

// ---------------------------------------------------------------------------
// 1d. Build ambient context string (for system prompt injection)
// ---------------------------------------------------------------------------

export async function buildAmbientContext(
  characterId: string,
  canon?: CanonLocation,
): Promise<string> {
  const location = resolveLocation(characterId, canon);
  if (!location) return "";

  const calendar = getCalendarContext(characterId, location.timezone);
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
  canon?: CanonLocation,
): Promise<string> {
  const location = resolveLocation(characterId, canon);
  if (!location) return "";

  const calendar = getCalendarContext(characterId, location.timezone);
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
