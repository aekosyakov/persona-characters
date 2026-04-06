// supabase/functions/_shared/concert_context.ts
//
// Fetches upcoming concerts near user's city for their top artists.
// Uses Ticketmaster Discovery API.
// Results cached in user_integrations or fetched on demand.

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

const TICKETMASTER_API_KEY = Deno.env.get("TICKETMASTER_API_KEY");
const TICKETMASTER_BASE = "https://app.ticketmaster.com/discovery/v2/events.json";

export interface ConcertEvent {
  name: string;
  artist: string;
  date: string;        // YYYY-MM-DD
  venue: string;
  city: string;
  ticketUrl?: string;
}

/**
 * Find upcoming concerts near the user for their top artists.
 * Returns up to 5 concerts within radiusKm, sorted by date.
 * Returns null if no API key, no city, or no top_artists.
 */
export async function findNearbyConcerts(
  supabase: SupabaseClient,
  userId: string,
  radiusKm = 100,
): Promise<ConcertEvent[] | null> {
  if (!TICKETMASTER_API_KEY) return null;

  // Get user city + top_artists
  const { data: profile } = await supabase
    .from("profiles")
    .select("city_lat, city_lon")
    .eq("id", userId)
    .single();

  if (!profile?.city_lat || !profile?.city_lon) return null;

  const { data: musicInt } = await supabase
    .from("user_integrations")
    .select("context_data")
    .eq("user_id", userId)
    .eq("integration_type", "apple_music")
    .maybeSingle();

  const topArtists = ((musicInt?.context_data as Record<string, unknown>)?.top_artists as string[]) ?? [];
  if (topArtists.length === 0) return null;

  const latlong = `${profile.city_lat},${profile.city_lon}`;
  const allEvents: ConcertEvent[] = [];

  // Query top 5 artists (limit API calls)
  for (const artist of topArtists.slice(0, 5)) {
    try {
      const params = new URLSearchParams({
        apikey: TICKETMASTER_API_KEY,
        classificationName: "music",
        keyword: artist,
        latlong,
        radius: String(radiusKm),
        unit: "km",
        size: "3",
        sort: "date,asc",
      });

      const res = await fetch(`${TICKETMASTER_BASE}?${params}`);
      if (!res.ok) continue;

      const data = await res.json();
      const events = data?._embedded?.events ?? [];

      for (const evt of events) {
        const venue = evt._embedded?.venues?.[0];
        allEvents.push({
          name: evt.name,
          artist,
          date: evt.dates?.start?.localDate ?? "",
          venue: venue?.name ?? "",
          city: venue?.city?.name ?? "",
          ticketUrl: evt.url,
        });
      }
    } catch {
      // Skip failed artist, continue with others
    }
  }

  // Also search general music events nearby (no artist filter)
  try {
    const genParams = new URLSearchParams({
      apikey: TICKETMASTER_API_KEY,
      classificationName: "music",
      latlong,
      radius: String(radiusKm),
      unit: "km",
      size: "5",
      sort: "date,asc",
    });

    const genRes = await fetch(`${TICKETMASTER_BASE}?${genParams}`);
    if (genRes.ok) {
      const genData = await genRes.json();
      const genEvents = genData?._embedded?.events ?? [];
      for (const evt of genEvents) {
        const venue = evt._embedded?.venues?.[0];
        const artistName = evt._embedded?.attractions?.[0]?.name ?? evt.name;
        // Avoid duplicates
        const isDupe = allEvents.some((e) => e.name === evt.name && e.date === evt.dates?.start?.localDate);
        if (!isDupe) {
          allEvents.push({
            name: evt.name,
            artist: artistName,
            date: evt.dates?.start?.localDate ?? "",
            venue: venue?.name ?? "",
            city: venue?.city?.name ?? "",
            ticketUrl: evt.url,
          });
        }
      }
    }
  } catch {
    // Non-critical
  }

  // Sort by date, return top 5
  allEvents.sort((a, b) => a.date.localeCompare(b.date));
  return allEvents.length > 0 ? allEvents.slice(0, 5) : null;
}
