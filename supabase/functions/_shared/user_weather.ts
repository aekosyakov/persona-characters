// supabase/functions/_shared/user_weather.ts
//
// Weather context for the USER's city (not the character's).
// Weather is NEVER standalone — only a modifier on other signals (spec: "специя, не блюдо").

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getWeather, type WeatherData } from "./ambient_context.ts";

// ── Public API ─────────────────────────────────────────

/**
 * Fetch weather for the user's city (if known).
 * Returns null if city is not set or weather fetch fails.
 */
export async function getUserWeather(
  supabase: SupabaseClient,
  userId: string,
): Promise<WeatherData | null> {
  const { data: profile } = await supabase
    .from("profiles")
    .select("city, city_lat, city_lon")
    .eq("id", userId)
    .single();

  if (!profile?.city || profile.city_lat == null || profile.city_lon == null) {
    return null;
  }

  // Reuse getWeather() from ambient_context — it caches by key
  return getWeather(`user:${userId}`, {
    lat: profile.city_lat,
    lon: profile.city_lon,
  });
}

/**
 * Build a weather modifier string to attach to a proactive message hint.
 * Returns null if no relevant modifier (weather is unremarkable).
 *
 * RULE: Weather is NEVER standalone. Only adds context to another signal.
 */
export function buildWeatherModifier(
  weather: WeatherData,
  signalType: string,
): string | null {
  const desc = weather.description.toLowerCase();
  const temp = weather.temp;

  // Rain + calendar → umbrella reminder
  if (isRainy(desc) && signalType.startsWith("calendar")) {
    return `It's rainy today (${temp}°C, ${weather.description}) — you could mention bringing an umbrella if they have outdoor plans.`;
  }

  // Rain + TV → cozy evening
  if (isRainy(desc) && signalType === "tv_new_episode") {
    return `Rainy day (${temp}°C) — perfect evening for a show. You could mention the weather makes it extra cozy.`;
  }

  // Rain + music → mood match
  if (isRainy(desc) && signalType.startsWith("music")) {
    return `It's rainy (${temp}°C) — if the music matches the mood, you could note how the weather fits.`;
  }

  // Sunny + any → light mention
  if (isSunny(desc)) {
    if (signalType.startsWith("calendar")) {
      return `Nice weather today (${temp}°C, ${weather.description}) — good day for outdoor plans.`;
    }
    if (signalType.startsWith("music")) {
      return `Sunny day (${temp}°C) — you could suggest listening while walking outside.`;
    }
  }

  // Extreme cold
  if (temp < -5) {
    return `Very cold today (${temp}°C) — you could show concern about the cold.`;
  }

  // Extreme heat
  if (temp > 35) {
    return `Very hot today (${temp}°C) — you could mention staying hydrated.`;
  }

  // No interesting modifier
  return null;
}

// ── Helpers ────────────────────────────────────────────

function isRainy(desc: string): boolean {
  return /rain|drizzle|shower|thunderstorm|дожд|ливень|гроз/i.test(desc);
}

function isSunny(desc: string): boolean {
  return /clear|sunny|солнечн|ясно/i.test(desc);
}
