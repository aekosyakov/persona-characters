// supabase/functions/_shared/concert_context.ts
//
// Fetches upcoming events near user's city.
// Uses Ticketmaster Discovery API.
//
// User picks categories in the app (stored in user_integrations):
//   music, sports, arts (maps to Ticketmaster segments)
// Music events also cross-ref with top_artists for personalized alerts.

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

const TICKETMASTER_API_KEY = Deno.env.get("TICKETMASTER_API_KEY");
const TICKETMASTER_BASE = "https://app.ticketmaster.com/discovery/v2/events.json";

// Ticketmaster segment names for each user-facing category
const CATEGORY_TO_SEGMENT: Record<string, string> = {
  music: "Music",
  sports: "Sports",
  arts: "Arts & Theatre",
};

export interface NearbyEvent {
  id: string;           // Ticketmaster event id (stable across requests)
  name: string;
  artist: string;       // artist or performer name
  category: string;     // "music" | "sports" | "arts"
  genre: string;        // "Rock", "Hockey", "Fine Art", etc.
  date: string;         // YYYY-MM-DD
  venue: string;
  city: string;
  ticketUrl?: string;
  imageUrl?: string;    // event image from Ticketmaster
  priceMin?: number;    // minimum ticket price
  priceMax?: number;    // maximum ticket price
  currency?: string;    // e.g. "EUR", "USD"
  isTopArtist: boolean; // true if artist matches user's top_artists
}

// Keep old interface for backward compat with content_triggers
export interface ConcertEvent {
  name: string;
  artist: string;
  date: string;
  venue: string;
  city: string;
  ticketUrl?: string;
}

/**
 * Find upcoming events near the user based on their selected categories.
 * Categories stored in user_integrations (integration_type = 'ticketmaster').
 * Music events cross-referenced with top_artists.
 * Returns up to 8 events within radiusKm, sorted by date.
 */
export async function findNearbyEvents(
  supabase: SupabaseClient,
  userId: string,
  radiusKm = 100,
  categoriesOverride?: string[] | null,
): Promise<NearbyEvent[] | null> {
  if (!TICKETMASTER_API_KEY) return null;

  // Get user city
  const { data: profile } = await supabase
    .from("profiles")
    .select("city_lat, city_lon")
    .eq("id", userId)
    .single();

  if (!profile?.city_lat || !profile?.city_lon) return null;

  // Get user's selected categories (default: music only)
  const { data: tmInt } = await supabase
    .from("user_integrations")
    .select("context_data")
    .eq("user_id", userId)
    .eq("integration_type", "ticketmaster")
    .maybeSingle();

  const tmCtx = (tmInt?.context_data ?? {}) as Record<string, unknown>;
  const integrationCategories = (tmCtx.categories as string[]) ?? [];
  let categories: string[];
  if (Array.isArray(categoriesOverride)) {
    // Explicit override: empty array means "all categories"
    categories = categoriesOverride.length > 0
      ? categoriesOverride
      : Object.keys(CATEGORY_TO_SEGMENT);
  } else {
    // No override: use integration's categories, defaulting to music
    // for backward compat with content_triggers callers
    categories = integrationCategories.length > 0
      ? integrationCategories
      : ["music"];
  }

  // Get top_artists for music cross-ref
  const { data: musicInt } = await supabase
    .from("user_integrations")
    .select("context_data")
    .eq("user_id", userId)
    .eq("integration_type", "apple_music")
    .maybeSingle();

  const topArtists = ((musicInt?.context_data as Record<string, unknown>)?.top_artists as string[]) ?? [];
  const topArtistsLower = new Set(topArtists.map((a) => a.toLowerCase()));

  const latlong = `${profile.city_lat},${profile.city_lon}`;
  const allEvents: NearbyEvent[] = [];
  const seenKeys = new Set<string>();

  const addEvent = (evt: Record<string, unknown>, category: string, searchArtist?: string) => {
    // deno-lint-ignore no-explicit-any
    const e = evt as any;
    const dateStr = e.dates?.start?.localDate ?? "";
    const venue = e._embedded?.venues?.[0];
    const artistName = searchArtist ?? e._embedded?.attractions?.[0]?.name ?? e.name;
    const genre = e.classifications?.[0]?.genre?.name ?? "";
    const key = `${e.name}:${dateStr}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);

    // Pick best image: prefer 16:9 ratio, ~640px wide
    const images = (e.images ?? []) as Array<{ url: string; width: number; ratio: string }>;
    const img = images.find((i) => i.ratio === "16_9" && i.width >= 500 && i.width <= 800)
      ?? images.find((i) => i.ratio === "16_9")
      ?? images[0];

    // Price range
    const priceRanges = (e.priceRanges ?? []) as Array<{ min: number; max: number; currency: string }>;
    const price = priceRanges[0];

    allEvents.push({
      id: typeof e.id === "string" && e.id.length > 0
        ? e.id
        : `${e.name}|${dateStr}|${venue?.name ?? ""}`,
      name: e.name,
      artist: artistName,
      category,
      genre,
      date: dateStr,
      venue: venue?.name ?? "",
      city: venue?.city?.name ?? "",
      ticketUrl: e.url,
      imageUrl: img?.url,
      priceMin: price?.min,
      priceMax: price?.max,
      currency: price?.currency,
      isTopArtist: topArtistsLower.has(artistName.toLowerCase()),
    });
  };

  // 1. Music: search by top_artists first (personalized)
  if (categories.includes("music") && topArtists.length > 0) {
    for (const artist of topArtists.slice(0, 5)) {
      try {
        const params = new URLSearchParams({
          apikey: TICKETMASTER_API_KEY,
          classificationName: "Music",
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
        for (const evt of data?._embedded?.events ?? []) {
          addEvent(evt, "music", artist);
        }
      } catch { /* skip */ }
    }
  }

  // 2. General events per category
  for (const cat of categories) {
    const segment = CATEGORY_TO_SEGMENT[cat];
    if (!segment) continue;
    try {
      const params = new URLSearchParams({
        apikey: TICKETMASTER_API_KEY,
        classificationName: segment,
        latlong,
        radius: String(radiusKm),
        unit: "km",
        size: "5",
        sort: "date,asc",
      });
      const res = await fetch(`${TICKETMASTER_BASE}?${params}`);
      if (!res.ok) continue;
      const data = await res.json();
      for (const evt of data?._embedded?.events ?? []) {
        addEvent(evt, cat);
      }
    } catch { /* skip */ }
  }

  // Sort: top_artist matches first, then by date
  allEvents.sort((a, b) => {
    if (a.isTopArtist !== b.isTopArtist) return a.isTopArtist ? -1 : 1;
    return a.date.localeCompare(b.date);
  });

  return allEvents.length > 0 ? allEvents.slice(0, 8) : null;
}

/**
 * Backward-compatible wrapper for content_triggers.
 * Returns only music concerts (ConcertEvent format).
 */
export async function findNearbyConcerts(
  supabase: SupabaseClient,
  userId: string,
  radiusKm = 100,
): Promise<ConcertEvent[] | null> {
  const events = await findNearbyEvents(supabase, userId, radiusKm);
  if (!events) return null;
  const concerts = events
    .filter((e) => e.category === "music")
    .map((e) => ({ name: e.name, artist: e.artist, date: e.date, venue: e.venue, city: e.city, ticketUrl: e.ticketUrl }));
  return concerts.length > 0 ? concerts : null;
}
