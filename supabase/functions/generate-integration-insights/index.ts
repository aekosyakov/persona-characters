// supabase/functions/generate-integration-insights/index.ts
//
// Integration popup API. Two-layer response:
//   data  — real API data, computed fresh every request
//   voice — Claude personality commentary, cached 24h
//
// POST { user_id, character_id, integration_type, force? }
// Returns: { data: {...}, voice: {...} }

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANTHROPIC_API_KEY = Deno.env.get("ANTHROPIC_API_KEY")!;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// deno-lint-ignore no-explicit-any
type Supabase = any;

// ── Helpers ────────────────────────────────────────────

async function hashData(data: unknown): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(data)));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

// ── Data Layer ─────────────────────────────────────────
// Real API data. Never touches Claude. Fresh on every request.

function buildDataLayer(rawData: unknown, type: string): Record<string, unknown> {
  switch (type) {
    case "music": {
      const d = rawData as Record<string, unknown>;
      const tracks = (d.tracks ?? []) as Array<Record<string, unknown>>;
      const artists = new Set(tracks.map((t) => t.artist as string).filter(Boolean));
      const moods = new Set(tracks.flatMap((t) => (t.mood_tags as string[]) ?? []));
      const artworks = tracks
        .filter((t) => t.artwork_url)
        .reduce((acc, t) => {
          const key = t.album ?? t.track_title;
          if (!acc.some((a: Record<string, unknown>) => (a.album ?? a.track) === key)) {
            acc.push({ track: t.track_title, artist: t.artist, album: t.album, url: t.artwork_url });
          }
          return acc;
        }, [] as Array<Record<string, unknown>>)
        .slice(0, 20);
      return {
        top_artists: d.top_artists ?? [],
        top_tracks: d.top_tracks ?? [],
        playlist_names: d.playlist_names ?? [],
        apple_recommendations: d.apple_recommendations ?? [],
        now_playing: d.now_playing ?? null,
        track_count: tracks.length,
        unique_artist_count: artists.size,
        unique_mood_count: moods.size,
        album_art: artworks,
      };
    }

    case "youtube": {
      const d = rawData as Record<string, unknown>;
      const cats = d.topCategories as string[] | undefined;
      return {
        subscription_avatars: d.subscriptionAvatars ?? [],
        subscription_count: (d.totalSubscriptions as number) ?? 0,
        category_count: cats?.length ?? 0,
        top_categories: cats ?? [],
      };
    }

    case "twitch": {
      const d = rawData as Record<string, unknown>;
      const liveNow = (d.liveNow ?? []) as Array<Record<string, unknown>>;
      const followed = (d.followedChannels ?? []) as Array<Record<string, unknown>>;
      const upcoming = (d.upcomingStreams ?? []) as Array<Record<string, unknown>>;
      return {
        is_anyone_live: liveNow.length > 0,
        live_streams: liveNow.map((s) => ({
          name: s.name, game: s.game ?? s.gameName, title: s.title,
          viewers: s.viewers, started_at: s.started_at ?? s.startedAt,
          url: `https://twitch.tv/${s.name}`,
        })),
        schedule: upcoming.map((s) => ({
          name: s.channelName, start_time: s.startTime,
          category: s.category, title: s.title, is_recurring: s.isRecurring,
        })),
        followed_channels: followed.map((c) => ({
          name: c.name, game: c.game ?? null,
        })),
        followed_count: followed.length,
        top_games: d.topGames ?? [],
      };
    }

    case "events": {
      const events = rawData as Array<Record<string, unknown>> | null;
      if (!Array.isArray(events)) return { events: [], event_count: 0, stats: {} };

      const now = new Date();
      const weekEnd = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
      const thisWeekend = events.filter((e) => {
        const d = new Date(e.date as string);
        return d <= weekEnd;
      });

      // Genre breakdown
      const genres = new Map<string, number>();
      for (const e of events) {
        const cat = (e.category as string) || "other";
        genres.set(cat, (genres.get(cat) ?? 0) + 1);
      }

      // Venue stats
      const venues = new Set(events.map((e) => e.venue as string));
      const cities = new Set(events.map((e) => e.city as string));

      // Top artist matches
      const topArtistMatches = events.filter((e) => e.isTopArtist);

      // Price range across all events
      const prices = events
        .filter((e) => e.priceMin != null)
        .map((e) => ({ min: e.priceMin as number, max: e.priceMax as number, currency: e.currency as string }));
      const priceRange = prices.length > 0 ? {
        min: Math.min(...prices.map((p) => p.min)),
        max: Math.max(...prices.map((p) => p.max)),
        currency: prices[0].currency,
      } : null;

      return {
        events: events.map((e) => ({
          name: e.name, artist: e.artist, date: e.date,
          venue: e.venue, city: e.city, category: e.category,
          genre: e.genre, ticket_url: e.ticketUrl, image_url: e.imageUrl,
          is_top_artist: e.isTopArtist,
          price_min: e.priceMin ?? null, price_max: e.priceMax ?? null, currency: e.currency ?? null,
        })),
        event_count: events.length,
        this_week: thisWeekend.length,
        stats: {
          genre_breakdown: Object.fromEntries(genres),
          venue_count: venues.size,
          city_count: cities.size,
          top_artist_matches: topArtistMatches.length,
          price_range: priceRange,
        },
      };
    }

    case "tv_shows": {
      const shows = rawData as Array<Record<string, unknown>> | null;
      return {
        shows: shows ?? [],
        show_count: Array.isArray(shows) ? shows.length : 0,
      };
    }

    case "reminders": {
      return { raw: rawData };
    }

    default:
      return {};
  }
}

// ── Recommendation Avatar Resolution ───────────────────

const TWITCH_CLIENT_ID = Deno.env.get("TWITCH_CLIENT_ID") ?? "";
const TWITCH_CLIENT_SECRET = Deno.env.get("TWITCH_CLIENT_SECRET") ?? "";

async function resolveRecommendationAvatars(
  voice: Record<string, unknown>,
  type: string,
  supabase: Supabase,
  userId: string,
): Promise<void> {
  const recs = voice.recommendations as Array<Record<string, unknown>> | undefined;
  if (!Array.isArray(recs) || recs.length === 0) return;

  if (type === "youtube") {
    // Get user's active Google token, refresh if expired
    const { data: tokenRow } = await supabase
      .from("google_tokens")
      .select("id, access_token, refresh_token, token_expires_at")
      .eq("user_id", userId)
      .eq("is_active", true)
      .order("token_expires_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!tokenRow) return;

    let accessToken = tokenRow.access_token as string;
    const expiresAt = new Date(tokenRow.token_expires_at).getTime();
    if (Date.now() > expiresAt - 60_000) {
      // Refresh expired token
      try {
        const GOOGLE_CLIENT_ID = Deno.env.get("GOOGLE_CLIENT_ID") ?? "";
        const GOOGLE_CLIENT_SECRET = Deno.env.get("GOOGLE_CLIENT_SECRET") ?? "";
        const res = await fetch("https://oauth2.googleapis.com/token", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            client_id: GOOGLE_CLIENT_ID,
            client_secret: GOOGLE_CLIENT_SECRET,
            refresh_token: tokenRow.refresh_token,
            grant_type: "refresh_token",
          }),
        });
        if (!res.ok) { console.error("[avatar] Google token refresh failed:", res.status); return; }
        const data = await res.json();
        accessToken = data.access_token;
        await supabase.from("google_tokens").update({
          access_token: data.access_token,
          token_expires_at: new Date(Date.now() + (data.expires_in || 3600) * 1000).toISOString(),
        }).eq("id", tokenRow.id);
      } catch (e) { console.error("[avatar] Token refresh error:", e); return; }
    }

    // Step 1: Search each rec to get channelId + thumbnail
    const channelIds: string[] = [];
    for (const rec of recs) {
      try {
        const q = encodeURIComponent(rec.name as string);
        const res = await fetch(
          `https://www.googleapis.com/youtube/v3/search?part=snippet&q=${q}&type=channel&maxResults=1&fields=items(id/channelId,snippet/thumbnails/default)`,
          { headers: { Authorization: `Bearer ${accessToken}` } },
        );
        if (!res.ok) {
          console.error(`[avatar] YouTube search ${res.status} for "${rec.name}"`);
          if (res.status === 403) break;
          continue;
        }
        const data = await res.json();
        const item = data.items?.[0];
        if (item) {
          const chId = item.id?.channelId;
          const thumb = item.snippet?.thumbnails?.default?.url;
          if (thumb) rec.avatar_url = thumb;
          if (chId) { rec.channel_id = chId; channelIds.push(chId); }
        }
      } catch (e) { console.error(`[avatar] YouTube error for "${rec.name}":`, e); }
    }

    // Step 2: Batch fetch subscriber counts (1 API call for all)
    if (channelIds.length > 0) {
      try {
        const ids = channelIds.join(",");
        const res = await fetch(
          `https://www.googleapis.com/youtube/v3/channels?part=statistics&id=${ids}&fields=items(id,statistics/subscriberCount)`,
          { headers: { Authorization: `Bearer ${accessToken}` } },
        );
        if (res.ok) {
          const data = await res.json();
          const statsMap = new Map<string, string>();
          for (const item of data.items ?? []) {
            statsMap.set(item.id, item.statistics?.subscriberCount ?? "0");
          }
          for (const rec of recs) {
            const count = statsMap.get(rec.channel_id as string);
            if (count) rec.subscriber_count = parseInt(count);
          }
        }
      } catch (e) { console.error("[avatar] YouTube stats batch error:", e); }
    }
  }

  if (type === "twitch") {
    // Get app access token for Twitch
    try {
      const tokenRes = await fetch("https://id.twitch.tv/oauth2/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: TWITCH_CLIENT_ID,
          client_secret: TWITCH_CLIENT_SECRET,
          grant_type: "client_credentials",
        }),
      });
      if (!tokenRes.ok) return;
      const { access_token } = await tokenRes.json();

      // Batch fetch: up to 100 logins
      const logins = recs.map((r) => `login=${encodeURIComponent((r.name as string).toLowerCase().replace(/[^a-z0-9_]/g, ""))}`).join("&");
      const usersRes = await fetch(
        `https://api.twitch.tv/helix/users?${logins}`,
        { headers: { Authorization: `Bearer ${access_token}`, "Client-Id": TWITCH_CLIENT_ID } },
      );
      if (!usersRes.ok) return;
      const usersData = await usersRes.json();
      const avatarMap = new Map<string, string>();
      for (const u of usersData.data ?? []) {
        avatarMap.set(u.login.toLowerCase(), u.profile_image_url);
        avatarMap.set(u.display_name.toLowerCase(), u.profile_image_url);
      }
      for (const rec of recs) {
        const clean = (rec.name as string).toLowerCase().replace(/[^a-z0-9_]/g, "");
        const url = avatarMap.get(clean) ?? avatarMap.get((rec.name as string).toLowerCase());
        if (url) rec.avatar_url = url;
      }
    } catch (e) { console.error("[avatar] Twitch error:", e); }
  }

  if (type === "music") {
    // iTunes Search for track artwork
    await Promise.all(recs.map(async (rec) => {
      try {
        const q = encodeURIComponent(`${rec.artist} ${rec.track}`);
        const res = await fetch(`https://itunes.apple.com/search?term=${q}&media=music&limit=1`);
        if (!res.ok) return;
        const data = await res.json();
        const url = data.results?.[0]?.artworkUrl100;
        if (url) rec.avatar_url = url.replace("100x100", "300x300");
      } catch { /* skip */ }
    }));
  }
}

// ── Angle Detection ────────────────────────────────────
// Pre-compute specific observations from data. Each trait gets one.

interface Angle {
  type: string;     // repeat, night_session, marathon, deep_cut, language, time_specific
  detail: string;   // human-readable observation
  trait: string;    // which trait this is best for
}

function computeAngles(rawData: unknown, type: string): Angle[] {
  if (type === "music") return computeMusicAngles(rawData);
  if (type === "youtube") return computeYoutubeAngles(rawData);
  return [];
}

function computeMusicAngles(rawData: unknown): Angle[] {
  const d = rawData as Record<string, unknown>;
  const tracks = (d.tracks ?? []) as Array<Record<string, unknown>>;
  if (tracks.length === 0) return [];
  const angles: Angle[] = [];

  // Repeats
  for (let i = 0; i < tracks.length - 1; i++) {
    if (tracks[i].track_title === tracks[i + 1].track_title) {
      const t1 = new Date(tracks[i].recorded_at as string);
      const t2 = new Date(tracks[i + 1].recorded_at as string);
      const diffMin = Math.round(Math.abs(t1.getTime() - t2.getTime()) / 60000);
      angles.push({
        type: "repeat",
        detail: `${tracks[i].track_title} by ${tracks[i].artist} — listened ${diffMin < 5 ? "back to back" : `twice, ${diffMin}min apart`}`,
        trait: "supportive",
      });
      break;
    }
  }

  // Genre whiplash (adjacent tracks with very different artists)
  for (let i = 0; i < tracks.length - 1; i++) {
    const a1 = tracks[i].artist as string;
    const a2 = tracks[i + 1].artist as string;
    if (a1 !== a2) {
      angles.push({
        type: "whiplash",
        detail: `${tracks[i].track_title} (${a1}) followed by ${tracks[i + 1].track_title} (${a2}) — back to back`,
        trait: "provocative",
      });
      break;
    }
  }

  // Track count pattern
  const totalTracks = tracks.length;
  const uniqueArtists = new Set(tracks.map((t) => t.artist as string)).size;
  if (totalTracks > 10) {
    angles.push({
      type: "volume",
      detail: `${totalTracks} tracks from ${uniqueArtists} different artists`,
      trait: "intellectual",
    });
  }

  // Deep cut (artist that appears only once)
  const artistCounts = new Map<string, number>();
  for (const t of tracks) artistCounts.set(t.artist as string, (artistCounts.get(t.artist as string) ?? 0) + 1);
  const singles = [...artistCounts.entries()].filter(([, c]) => c === 1);
  if (singles.length > 0) {
    // Pick the most obscure-looking one (longest name or non-English)
    const pick = singles.sort((a, b) => b[0].length - a[0].length)[0];
    const track = tracks.find((t) => t.artist === pick[0]);
    angles.push({
      type: "deep_cut",
      detail: `${track?.track_title} by ${pick[0]} — listened once, single appearance in history`,
      trait: "mysterious",
    });
  }

  // Language variety
  const hasRussian = tracks.some((t) => /[а-яА-ЯёЁ]/.test((t.artist as string) + (t.track_title as string)));
  const hasFrench = tracks.some((t) => /thylacine|NTO|isaac delusion|stromae/i.test(t.artist as string));
  if (hasRussian && hasFrench) {
    const ruArtists = [...new Set(tracks.filter((t) => /[а-яА-ЯёЁ]/.test((t.artist as string) + (t.track_title as string))).map((t) => t.artist))].slice(0, 2);
    angles.push({
      type: "language",
      detail: `3+ languages in playlist: Russian (${ruArtists.join(", ")}), French (electronic), English`,
      trait: "intellectual",
    });
  }

  // Provocative: single genre outlier
  const genreGroups = new Map<string, string[]>();
  for (const t of tracks) {
    const artist = t.artist as string;
    if (!genreGroups.has(artist)) genreGroups.set(artist, []);
    genreGroups.get(artist)!.push(t.track_title as string);
  }
  const multiTrack = [...genreGroups.entries()].filter(([, t]) => t.length >= 2);
  if (multiTrack.length > 0) {
    const [artist, trks] = multiTrack[0];
    angles.push({
      type: "fan",
      detail: `${artist} — ${trks.length} tracks in recent history. A real fan.`,
      trait: "provocative",
    });
  }

  // Chill vibe cluster
  const chillArtists = tracks.filter((t) =>
    /moby|thylacine|NTO|boogie belgique|röyksopp|robosonic/i.test(t.artist as string)
  );
  if (chillArtists.length >= 2) {
    const names = [...new Set(chillArtists.map((t) => t.artist as string))].slice(0, 3);
    angles.push({
      type: "vibe_cluster",
      detail: `Chill/electronic cluster: ${names.join(", ")}`,
      trait: "supportive",
    });
  }

  return angles;
}

function computeYoutubeAngles(rawData: unknown): Angle[] {
  const d = rawData as Record<string, unknown>;
  const subs = (d.subscriptionHighlights ?? []) as string[];
  const liked = (d.recentLiked ?? []) as Array<Record<string, unknown>>;
  const total = (d.totalSubscriptions as number) ?? 0;
  const angles: Angle[] = [];

  // Repeat channel in liked
  const channelCounts = new Map<string, number>();
  for (const v of liked) {
    const ch = v.channel as string;
    channelCounts.set(ch, (channelCounts.get(ch) ?? 0) + 1);
  }
  const repeated = [...channelCounts.entries()].filter(([, c]) => c >= 2);
  if (repeated.length > 0) {
    angles.push({
      type: "favorite_channel",
      detail: `${repeated[0][0]} — ${repeated[0][1]} liked videos. Clearly a favorite.`,
      trait: "supportive",
    });
  }

  // Category cluster
  const hasHistory = subs.some((s) => /history|chronicle|granite|pyramid|civilization|expedition/i.test(s));
  if (hasHistory) {
    const histSubs = subs.filter((s) => /history|chronicle|granite|pyramid|civilization|expedition|научн/i.test(s));
    angles.push({
      type: "obsession",
      detail: `${histSubs.length} history/archaeology channels: ${histSubs.slice(0, 3).join(", ")}`,
      trait: "intellectual",
    });
  }

  // Specific liked video
  if (liked.length > 0) {
    const quirky = liked.find((v) => !/history|pyramid|code|claude/i.test(v.title as string)) ?? liked[0];
    angles.push({
      type: "specific_like",
      detail: `Liked: "${(quirky.title as string).slice(0, 60)}" from ${quirky.channel}`,
      trait: "mysterious",
    });
  }

  // Outlier subscription
  const gaming = subs.filter((s) => /gaming|game|skill/i.test(s));
  if (gaming.length === 1 && total > 20) {
    angles.push({
      type: "outlier",
      detail: `${total} subscriptions, only 1 gaming channel: ${gaming[0]}`,
      trait: "provocative",
    });
  }

  // Russian vs English split
  const russian = subs.filter((s) => /[а-яА-ЯёЁ]/.test(s));
  if (russian.length >= 2) {
    angles.push({
      type: "language",
      detail: `${russian.length} Russian channels among ${total} total: ${russian.slice(0, 3).join(", ")}`,
      trait: "provocative",
    });
  }

  // Total count
  if (total > 50) {
    angles.push({
      type: "volume",
      detail: `${total} subscriptions total`,
      trait: "supportive",
    });
  }

  return angles;
}

// Strip ephemeral + surveillance fields before sending to Claude
function stripEphemeral(rawData: unknown, type: string): unknown {
  if (type === "music" && rawData && typeof rawData === "object") {
    const { now_playing: _, ...rest } = rawData as Record<string, unknown>;
    // Remove timestamps from tracks — no time-stalking
    if (Array.isArray(rest.tracks)) {
      rest.tracks = (rest.tracks as Array<Record<string, unknown>>).map(({ recorded_at: _ts, ...t }) => t);
    }
    return rest;
  }
  if (type === "twitch" && rawData && typeof rawData === "object") {
    const { liveNow: _, ...rest } = rawData as Record<string, unknown>;
    return rest;
  }
  return rawData;
}

// ── Raw Data Fetching ──────────────────────────────────

async function getIntegrationData(supabase: Supabase, userId: string, type: string): Promise<unknown> {
  switch (type) {
    case "music": {
      const { data: history } = await supabase
        .from("music_listening_history")
        .select("track_title, artist, album, mood_tags, recorded_at, artwork_url")
        .eq("user_id", userId)
        .order("recorded_at", { ascending: false })
        .limit(50);

      const { data: musicInt } = await supabase
        .from("user_integrations")
        .select("context_data")
        .eq("user_id", userId)
        .eq("integration_type", "apple_music")
        .maybeSingle();

      const ctx = (musicInt?.context_data ?? {}) as Record<string, unknown>;
      return {
        tracks: history ?? [],
        top_artists: ctx.top_artists ?? [],
        top_tracks: ctx.top_tracks ?? [],
        playlist_names: ctx.playlist_names ?? [],
        apple_recommendations: ctx.recommendations ?? [],
        now_playing: ctx.now_playing ?? null,
      };
    }

    case "youtube": {
      const { data: cache } = await supabase
        .from("youtube_context_cache")
        .select("context_json")
        .eq("user_id", userId)
        .maybeSingle();
      if (cache?.context_json) return cache.context_json;
      const { getYouTubeContext } = await import("../_shared/youtube_context.ts");
      return await getYouTubeContext(supabase, userId);
    }

    case "reminders": {
      const { data: int } = await supabase
        .from("user_integrations")
        .select("context_data")
        .eq("user_id", userId)
        .eq("integration_type", "apple_reminders")
        .maybeSingle();
      return int?.context_data ?? null;
    }

    case "twitch": {
      const { data: cache } = await supabase
        .from("twitch_context_cache")
        .select("context_json")
        .eq("user_id", userId)
        .order("fetched_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (cache?.context_json) return cache.context_json;
      const { getTwitchContext } = await import("../_shared/twitch_context.ts");
      return await getTwitchContext(supabase, userId);
    }

    case "tv_shows": {
      const { data: shows } = await supabase
        .from("user_watchlist")
        .select("show_name, show_status, genres, network")
        .eq("user_id", userId)
        .eq("is_active", true);
      return shows ?? [];
    }

    case "events": {
      const { findNearbyEvents } = await import("../_shared/concert_context.ts");
      return await findNearbyEvents(supabase, userId, 100);
    }

    default:
      return null;
  }
}

// ── Voice Layer (Claude) ───────────────────────────────
// Personality commentary only. Never restructures real data.

function getVoiceSchema(type: string): string {
  switch (type) {
    case "music":
      return `
"day_mood": {"emoji": "one emoji", "artists": "2-3 key artists", "vibe": "1-2 word mood"} — daytime listening vibe.
"night_mood": {"emoji": "one emoji", "artists": "2-3 key artists", "vibe": "1-2 word mood"} — nighttime listening vibe.
"recommendations": [{"track": "song name", "artist": "artist name", "why": "3-5 words"}] — 5-8 tracks. Real songs. MINIMUM 5.`;

    case "youtube":
      return `
"worlds": [{"label": "category", "count": number, "pct": number, "color": "hex"}] — 4-5 thematic worlds. pct sums to 100. Colors: tech=#FF0000, history=#E8A838, music=#E84393, russian=#8B5CF6, other=rgba(255,255,255,0.15).
"recommendations": [{"name": "channel", "why": "3-5 words"}] — exactly 4 channels. Mix of popular and niche.`;

    case "tv_shows":
      return `
"groups": [{"emoji": "one emoji", "title": "2-3 words", "shows": ["show1", "show2"]}] — 2-3 thematic clusters.
"genres": [{"label": "genre", "count": number, "color": "hex"}] — aggregate genres. Colors: crime=#EF4444, comedy=#34D399, history=#E8A838, romance=#E84393.
"recommendations": [{"name": "show", "why": "3-5 words"}] — 5-8 shows. MINIMUM 5.`;

    case "twitch":
      return `
"live_comment": "1 sentence about who's live right now — personal observation" — OR null if nobody is live.
"offline_comment": "1-2 sentences — comment on their twitch taste when nobody is live" — OR null if someone is live.
"following_enriched": [{"name": "channel", "cat": "category/game", "highlight": true/false}] — enrich followed channels with categories from data context. highlight 1-2 most interesting.
"schedule_comments": [{"name": "channel", "comment": "short personal note about this streamer"}] — 1 sentence per scheduled streamer. Max 3.
"recommendations": [{"name": "streamer", "why": "3-5 words"}] — 5-8 streamers. MINIMUM 5.`;

    case "events":
      return `
"event_pick_index": number — index (0-based) of YOUR personal pick from the events list in the data.
"event_pick_reason": "1-2 sentences why you picked this event for them — personal, in character."
"recommendations": [{"name": "event type or genre", "why": "3-5 words"}] — 2-3 general event recommendations beyond the data.`;

    case "reminders":
      return `
"overdue_count": number — count of overdue items.
"completion_rate": "X/Y" — completed vs total.`;

    default:
      return "";
  }
}

function buildPrompt(opts: {
  rawData: unknown;
  characterName: string;
  systemPrompt: string;
  level: number;
  mode: string;
  integrationType: string;
  language: string;
  version: number;
  previousInsights: unknown;
  feedback: { reaction: string; insight_title: string }[];
  siblingTakes: string;
  coreTrait: string;
  assignedAngle: Angle | null;
}): string {
  const { rawData, characterName, systemPrompt, level, mode, integrationType, language, version, previousInsights, feedback, siblingTakes, coreTrait, assignedAngle } = opts;

  const traitToFocus: Record<string, string> = {
    supportive: "Focus on EMOTIONS and MOOD. What were they feeling? Pick a late-night track, a sad song, a repeat. Ask how they were doing. Example: 'moby everloving в час ночи — всё хорошо?'",
    intellectual: "Focus on PATTERNS and NUMBERS. Counts, streaks, time gaps, skip rates. Example: '16 треков за 30 минут — skip-марафон или целый плейлист?'",
    mysterious: "Focus on ONE specific deep-cut track/channel nobody would notice. Example: 'NTO — in the mood for noune. откуда ты его вообще знаешь?'",
    provocative: "Focus on CALLING THEM OUT on something specific or the WEIRDEST juxtaposition. Example: 'vivaldi в час ночи, limp bizkit в полвторого — что за ночь была?'",
  };
  const styleGuide = traitToFocus[coreTrait] ?? traitToFocus["supportive"];

  // Check if systemPrompt starts with a style override (prepended by caller)
  const hasStyleOverride = (systemPrompt ?? "").startsWith("STYLE:");
  const styleInstruction = hasStyleOverride
    ? (systemPrompt ?? "").split("\n").slice(0, 10).join("\n") // Use the style block
    : "Communication style: casual, lowercase, intimate.";
  const charIdentity = hasStyleOverride
    ? (systemPrompt ?? "").slice((systemPrompt ?? "").indexOf("\n\n") + 2).slice(0, 400)
    : (systemPrompt ?? "").slice(0, 400);
  const charCtx = `You are ${characterName}.\n${charIdentity}\n${styleInstruction}\nYou're a companion, not an assistant.`;

  const relCtx = `Relationship level: ${level}/100. Mode: ${mode}.\n${level > 30 ? "You know this person well. Be direct and personal." : "You're still getting to know them. Be curious, not presumptuous."}`;

  const prevCtx = previousInsights
    ? `Your previous insights (DO NOT repeat):\n${JSON.stringify((previousInsights as Record<string, unknown>).take ?? "", null, 2).slice(0, 300)}\n${version > 1 ? `This is version ${version}. Reference previous: "я уже замечала...", "помнишь, я говорила про..."` : ""}`
    : "This is your FIRST time seeing their data. Be curious and exploratory.";

  const feedbackCtx = feedback.length > 0
    ? `User reactions:\n${feedback.map((f) => `- "${f.insight_title}": ${f.reaction === "hit" ? "accurate" : "missed"}`).join("\n")}\n${feedback.some((f) => f.reaction === "miss") ? "Some theories were wrong. Be less certain, more curious." : "Your observations landed well."}`
    : "";

  return `${charCtx}

${relCtx}

Here is the user's ${integrationType} data:
${JSON.stringify(stripEphemeral(rawData, integrationType), null, 2)}

${prevCtx}

${feedbackCtx}

Language: ${language}

IMPORTANT: The client receives real API data separately (events, streams, schedules, avatars, counts).
Your job is ONLY personality commentary. Do NOT restructure or reformat real data like dates, venues, ticket URLs, stream times — the client already has those.

${siblingTakes ? `Your takes for OTHER integrations (DO NOT repeat the same structure, phrasing, or formula):\n${siblingTakes}\nWrite something STRUCTURALLY DIFFERENT — different sentence pattern, different angle.\n` : ""}
Your response will be CACHED for 24 hours. Rules:
- Do NOT mention times, hours, "в час ночи", "утром", "at 4pm" — you are NOT tracking when they listen. No surveillance.
- Do NOT mention now_playing or "right now" tracks
- Focus on WHAT they listen to, not WHEN

Respond ONLY with valid JSON (no markdown, no backticks).

Your personality: ${coreTrait}.
${styleGuide}
${assignedAngle ? `\nYOUR ASSIGNED ANGLE for the take: "${assignedAngle.detail}"\nYour take MUST be about this specific observation. Do not ignore it and pick something else.` : ""}

TAKE WRITING GUIDE — pick a SPECIFIC detail, not a broad summary:
Good music takes (examples):
- "children of the night два раза подряд — застрял или искал что-то?"
- "16 треков за полчаса 6 апреля — плейлист или skip-марафон?"
- "NTO, thylacine, isaac delusion — тайный роман с французской электроникой"
- "so what в 10 утра — это завтрак или ты ещё не ложился?"
Good youtube takes:
- "два видео про великую пирамиду за день — что конкретно ищешь?"
- "89 подписок и один канал про игры. один."
- "hever castle, chatsworth, шато — планируешь переезд?"
- "ты лайкнул e-ink экран — скажи что уже заказал"
Good twitch takes:
- "6 подписок — ты или очень избирательный, или только начал"
- "match143 каждую неделю с одними и теми же — своя компания"
- "ни одного стримера с миллионом зрителей — уважаю"
Good tv_shows takes:
- "teen titans go и jesse watters — это один человек?"
- "hannah swensen на hallmark — кто тебя на это подсадил?"
- "svengoolie — ты реально смотришь или оно фоном играет?"
Good events takes:
- "lord of the lost в melkweg — мелкая площадка, они будут в метре"
- "hot wheels backstage tour — для ребёнка или для себя?"
- "три города за две недели — ты не сидишь на месте"
Good reminders takes:
- "папиросы в списке покупок — серьёзно?"
- "4 пункта в shopping и ни один не вычеркнут"
BAD takes (generic):
- "[A] и [B] — ты либо гений, либо..." ← boring formula
- "у тебя разносторонние вкусы" ← too broad
- listing 3+ items + generic reaction ← lazy

Zoom into ONE specific thing. A track, a channel, a show, a number, a pattern. Not a summary.

{
  "take": "1 sentence. casual, punchy, in character. USE THE STYLE ABOVE.",
  "whisper": "1 sentence. ends with ?",
  "stats": [{"value": "number or 1 word", "label": "max 2 words"}],
  "chat_hook": {"question": "provocative question about the data", "options": ["opt1", "opt2", "opt3"]},
  "cta_text": "message from USER to YOU, max 6 words. This text becomes the user's chat message when they tap it. Must be first-person (мой/my, not твой/your). Examples: 'что думаешь про мой плейлист?', 'оцени мой вкус в музыке', 'what do you think of my taste?', 'обсудим мой youtube?', 'куда мне сходить?'. NOT from character's perspective."
}
${getVoiceSchema(integrationType)}

HARD LIMITS:
- Stats: exactly 3. Label max 2 words.
- chat_hook: ONLY "question" and "options" keys.
- cta_text: ROOT-LEVEL, not inside chat_hook. Max 6 words.
- All text in ${language}. Casual, lowercase.
- ${mode === "flirt" ? "Subtle romantic undertone." : ""}
- Cards about WHO the user is, not WHAT the data says.

TONE — vary: teasing, conspiratorial, direct, playful, tender`.trim();
}

// ── Main Handler ───────────────────────────────────────

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    // ── Auth: derive the user from a verified JWT, never trust body user_id ──
    // This endpoint returns a user's private integration data (calendar,
    // YouTube, Twitch, music). Previously it read `user_id` from the body with
    // no auth → anyone could read/delete another user's data (IDOR).
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return json({ error: "Missing authorization header" }, 401);
    }
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    const token = authHeader.replace("Bearer ", "");
    const { data: { user }, error: authError } = await supabase.auth.getUser(token);
    if (authError || !user) {
      return json({ error: "Invalid or expired token" }, 401);
    }
    const user_id = user.id;

    const { character_id, integration_type, force } = await req.json();

    if (!character_id || !integration_type) {
      return json({ error: "Missing required fields" }, 400);
    }

    // ── 1. Force: clear context caches so raw data re-fetches from APIs ──
    if (force && (integration_type === "youtube" || integration_type === "twitch")) {
      const cacheTable = integration_type === "youtube" ? "youtube_context_cache" : "twitch_context_cache";
      await supabase.from(cacheTable).delete().eq("user_id", user_id);
    }

    // ── 3. Fetch raw data (always — needed for data layer) ──
    const t0 = Date.now();
    const rawData = await getIntegrationData(supabase, user_id, integration_type);
    const t1 = Date.now();
    const dataLayer = buildDataLayer(rawData, integration_type);
    console.log(`[INSIGHTS_TIMING] data_fetch=${t1 - t0}ms type=${integration_type}`);

    if (!rawData || (Array.isArray(rawData) && rawData.length === 0)) {
      return json({ error: "No data for this integration" }, 404);
    }

    // ── 2. Check voice cache ──
    const { data: cached } = await supabase
      .from("integration_insights")
      .select("id, insights_json, generated_at, expires_at, data_hash, version, previous_insights_json")
      .eq("user_id", user_id)
      .eq("character_id", character_id)
      .eq("integration_type", integration_type)
      .maybeSingle();

    if (!force && cached && new Date(cached.expires_at) > new Date()) {
      return json({ data: dataLayer, voice: cached.insights_json });
    }

    // ── 3. Check data hash — skip Claude if data unchanged ──
    const dataHash = await hashData(rawData);
    if (!force && cached?.data_hash === dataHash) {
      await supabase
        .from("integration_insights")
        .update({ expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString() })
        .eq("id", cached.id);
      return json({ data: dataLayer, voice: cached.insights_json });
    }

    // ── 4. Load character + relationship ──
    const { data: character } = await supabase
      .from("characters")
      .select("name, system_prompt, ugc_params")
      .eq("id", character_id)
      .single();

    if (!character) return json({ error: "Character not found" }, 404);

    const { data: relationship } = await supabase
      .from("relationship_levels")
      .select("level, mode")
      .eq("user_id", user_id)
      .eq("character_id", character_id)
      .maybeSingle();

    // ── 4b. Load communication style override (with examples) ──
    let styleOverride = "";
    try {
      const { data: userStyle } = await supabase
        .from("user_character_styles")
        .select("style_id")
        .eq("user_id", user_id)
        .eq("character_id", character_id)
        .maybeSingle();
      if (userStyle?.style_id) {
        const { data: style } = await supabase
          .from("communication_styles")
          .select("name, description, prompt_text, examples")
          .eq("id", userStyle.style_id)
          .eq("is_active", true)
          .maybeSingle();
        if (style) {
          const examples = style.examples as Record<string, string[]> | null;
          const pool = examples?.["en"] ?? [];
          const sampled = [...pool].sort(() => Math.random() - 0.5).slice(0, 6);
          if (sampled.length > 0) {
            styleOverride = `\n\nCOMMUNICATION STYLE: ${style.name} — ${style.description}. Write ALL text in this style:\n${sampled.map((e: string) => `- "${e}"`).join("\n")}`;
          } else if (style.prompt_text) {
            styleOverride = "\n\n" + style.prompt_text;
          }
        }
      }
    } catch { /* ignore */ }

    // ── 5. Detect language ──
    const { data: convs } = await supabase
      .from("conversations")
      .select("id")
      .eq("user_id", user_id)
      .eq("character_id", character_id)
      .limit(1)
      .maybeSingle();

    let language = "en";
    if (convs?.id) {
      const { data: msgs } = await supabase
        .from("messages")
        .select("content")
        .eq("conversation_id", convs.id)
        .eq("role", "user")
        .order("created_at", { ascending: false })
        .limit(3);
      const text = (msgs ?? []).map((m: { content: string }) => m.content).join(" ");
      if (/[а-яА-ЯёЁ]/.test(text)) language = "ru";
    }

    // ── 6. Get feedback ──
    const feedback: { reaction: string; insight_title: string }[] = [];
    if (cached?.id) {
      const { data: fb } = await supabase
        .from("integration_feedback")
        .select("reaction, insight_title")
        .eq("insight_id", cached.id)
        .order("created_at", { ascending: false })
        .limit(10);
      if (fb) feedback.push(...fb);
    }

    // ── 7. Fetch sibling takes (other integrations) to avoid repetition ──
    const { data: siblings } = await supabase
      .from("integration_insights")
      .select("integration_type, insights_json->take")
      .eq("user_id", user_id)
      .eq("character_id", character_id)
      .neq("integration_type", integration_type);
    const siblingTakes = (siblings ?? [])
      .map((s: { integration_type: string; take: string }) => `${s.integration_type}: "${s.take}"`)
      .join("\n");

    // ── 8. Compute angles and pick one for this character's trait ──
    const coreTrait = ((character.ugc_params as Record<string, unknown>)?.core_trait as string) ?? "supportive";
    const allAngles = computeAngles(rawData, integration_type);
    const myAngle = allAngles.find((a) => a.trait === coreTrait) ?? allAngles[0] ?? null;

    // ── 9. Call Claude for voice layer ──
    const t2 = Date.now();
    console.log(`[INSIGHTS_TIMING] db_queries=${t2 - t1}ms`);
    const prompt = buildPrompt({
      rawData,
      characterName: character.name,
      systemPrompt: styleOverride ? (styleOverride + "\n\n" + (character.system_prompt ?? "")) : (character.system_prompt ?? ""),
      level: relationship?.level ?? 1,
      mode: relationship?.mode ?? "friend",
      integrationType: integration_type,
      language,
      version: (cached?.version ?? 0) + 1,
      previousInsights: cached?.previous_insights_json ?? cached?.insights_json ?? null,
      feedback,
      siblingTakes,
      coreTrait,
      assignedAngle: myAngle,
    });

    const claudeRes = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: "claude-haiku-4-5-20251001",
        max_tokens: 750,
        messages: [{ role: "user", content: prompt }],
      }),
    });

    if (!claudeRes.ok) {
      const err = await claudeRes.text();
      console.error("Claude API error:", err);
      if (cached?.insights_json) return json({ data: dataLayer, voice: cached.insights_json });
      return json({ error: "Generation failed" }, 500);
    }

    const t3 = Date.now();
    console.log(`[INSIGHTS_TIMING] claude=${t3 - t2}ms model=sonnet`);
    const claudeResult = await claudeRes.json();
    const responseText = claudeResult.content?.[0]?.text ?? "";

    // ── 8. Parse voice ──
    let voice;
    try {
      voice = JSON.parse(responseText.replace(/```json\n?|```\n?/g, "").trim());
    } catch {
      console.error("Parse error:", responseText.slice(0, 300));
      if (cached?.insights_json) return json({ data: dataLayer, voice: cached.insights_json });
      return json({ error: "Parse error" }, 500);
    }

    if (!voice.take || !voice.whisper || !voice.stats) {
      console.error("Invalid structure:", JSON.stringify(voice).slice(0, 300));
      if (cached?.insights_json) return json({ data: dataLayer, voice: cached.insights_json });
      return json({ error: "Invalid structure" }, 500);
    }

    // ── 9b. Resolve recommendation avatars (best-effort) ──
    const t4 = Date.now();
    await resolveRecommendationAvatars(voice, integration_type, supabase, user_id);
    const t5 = Date.now();
    console.log(`[INSIGHTS_TIMING] avatars=${t5 - t4}ms`);

    // ── 10. Cache voice ──
    const newVersion = (cached?.version ?? 0) + 1;
    await supabase
      .from("integration_insights")
      .upsert({
        user_id,
        character_id,
        integration_type,
        insights_json: voice,
        data_hash: dataHash,
        version: newVersion,
        previous_insights_json: cached?.insights_json ?? null,
        generated_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      }, {
        onConflict: "user_id,character_id,integration_type",
      });

    const t6 = Date.now();
    console.log(`[INSIGHTS_TIMING] TOTAL=${t6 - t0}ms (data=${t1 - t0} db=${t2 - t1} claude=${t3 - t2} avatars=${t5 - t4} save=${t6 - t5})`);

    // Also log to debug_log for easy querying
    try {
      await supabase.from("debug_log").insert({
        tag: "INSIGHTS_TIMING",
        message: `${integration_type} total=${t6 - t0}ms`,
        data: { type: integration_type, data_fetch: t1 - t0, db_queries: t2 - t1, claude: t3 - t2, avatars: t5 - t4, save: t6 - t5, total: t6 - t0 },
      });
    } catch { /* */ }

    return json({ data: dataLayer, voice });
  } catch (err) {
    console.error("Unhandled error:", err);
    return json({ error: "Internal error" }, 500);
  }
});
