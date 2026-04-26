// supabase/functions/_shared/inline_cards.ts
//
// Builds structured "inline card" payloads that ride alongside the assistant's
// text reply when the user taps an integration action chip (events near me /
// recommend music / what's on twitch / etc). The client renders these as rich
// bubbles (poster + title + venue + tap-to-open) under the assistant's text.
//
// Server is the source of truth for `kind` and `accent_hex` — never trust the
// client's `integration_context.type` for routing UI; treat it as a hint and
// re-derive on the server.

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { findNearbyEvents } from "./concert_context.ts";

export type InlineCardKind =
  | "events"
  | "music_recs"
  | "youtube_recs"
  | "twitch_live"
  | "tv_recs";

export interface InlineCardItem {
  title: string;
  subtitle: string;
  /** External URL — client opens in system browser/app on tap. */
  url?: string;
  imageUrl?: string;
  /** Free-form badge (e.g. "Top artist", "LIVE"). Optional. */
  badge?: string;
  /** Kind-specific bag for renderer details the base shape can't carry
   *  (e.g. twitch_live `is_live` + `viewers`, music duration, etc).
   *  Client reads only what it knows; unknown keys are ignored. */
  extra?: Record<string, unknown>;
}

export interface InlineCard {
  kind: InlineCardKind;
  title: string;
  subtitle?: string;
  /** Hex without '#' for client tinting (e.g. "EE6C4D"). */
  accentHex?: string;
  items: InlineCardItem[];
}

const ACCENT: Record<InlineCardKind, string> = {
  events: "EE6C4D",
  music_recs: "FA243C",
  youtube_recs: "FF0000",
  twitch_live: "9146FF",
  tv_recs: "00C853",
};

/**
 * Map a client-supplied integration_context.type to an InlineCardKind.
 * Returns null for types we don't yet render as a card. Client-sent type is
 * advisory only; the server makes the final call on whether to attach a card.
 */
function kindForType(type: string): InlineCardKind | null {
  switch (type) {
    case "concert_search":
      return "events";
    case "music_taste":
    case "music_recs":
      return "music_recs";
    case "youtube_recs":
      return "youtube_recs";
    case "twitch_live":
      return "twitch_live";
    case "tv_recs":
    case "tv_shows":
      return "tv_recs";
    default:
      return null;
  }
}

/**
 * Top-level dispatcher. Called from chat_core right when we're about to
 * compose the system prompt. Returns null when the integration type doesn't
 * map to a card kind, or when the underlying data fetch yields nothing.
 */
export async function buildInlineCard(
  supabase: SupabaseClient,
  userId: string,
  integrationContext: { type: string; data: string } | null | undefined,
): Promise<InlineCard | null> {
  if (!integrationContext) return null;
  const kind = kindForType(integrationContext.type);
  if (!kind) return null;

  try {
    switch (kind) {
      case "events":
        return await buildEventsCard(supabase, userId);
      case "music_recs":
        return await buildMusicRecsCard(supabase, userId);
      case "youtube_recs":
        return await buildYoutubeRecsCard(supabase, userId);
      case "twitch_live":
        return await buildTwitchLiveCard(supabase, userId);
      case "tv_recs":
        return await buildTvRecsCard(supabase, userId);
      default:
        return null;
    }
  } catch (err) {
    // Card construction must never break the chat reply.
    console.error(`[inline_cards] Failed to build ${kind}:`, err);
    return null;
  }
}

async function buildEventsCard(
  supabase: SupabaseClient,
  userId: string,
): Promise<InlineCard | null> {
  const events = await findNearbyEvents(supabase, userId);
  if (!events || events.length === 0) return null;

  const top = events.slice(0, 3);
  const city = top[0]?.city ?? "";
  const total = events.length;

  const items: InlineCardItem[] = top.map((e) => ({
    title: e.artist || e.name,
    subtitle: [e.venue, formatEventDate(e.date)].filter((s) => s).join(" · "),
    url: e.ticketUrl,
    imageUrl: e.imageUrl,
    badge: e.isTopArtist ? "Top artist" : undefined,
  }));

  return {
    kind: "events",
    title: city ? `Events near ${city}` : "Events near you",
    subtitle: total > top.length
      ? `${top.length} of ${total} upcoming`
      : `${top.length} upcoming`,
    accentHex: ACCENT.events,
    items,
  };
}

function formatEventDate(yyyyMmDd: string): string {
  // Ticketmaster gives YYYY-MM-DD. Show as "Apr 17" — locale-stable, terse.
  if (!/^\d{4}-\d{2}-\d{2}$/.test(yyyyMmDd)) return yyyyMmDd;
  const d = new Date(yyyyMmDd + "T00:00:00Z");
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

// ───────────────────────────────────────────────────────────────────────────
// Music — recent tracks with artwork
// ───────────────────────────────────────────────────────────────────────────

async function buildMusicRecsCard(
  supabase: SupabaseClient,
  userId: string,
): Promise<InlineCard | null> {
  const { data: rows } = await supabase
    .from("music_listening_history")
    .select("track_title, artist, album, artwork_url, recorded_at")
    .eq("user_id", userId)
    .order("recorded_at", { ascending: false })
    .limit(40);

  if (!rows || rows.length === 0) return null;

  // Dedup by track+artist so a single song played 3x in a row doesn't fill
  // the whole card. Preserves recorded_at order — first occurrence wins.
  const seen = new Set<string>();
  const dedup: Array<{ track_title: string; artist: string; album: string | null; artwork_url: string | null }> = [];
  for (const r of rows) {
    const key = `${(r.track_title ?? "").toLowerCase()}::${(r.artist ?? "").toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    dedup.push(r);
    if (dedup.length >= 5) break;
  }
  if (dedup.length === 0) return null;

  const items: InlineCardItem[] = dedup.map((r) => ({
    title: r.track_title || "Unknown",
    subtitle: r.artist || "",
    imageUrl: r.artwork_url ?? undefined,
    // No deep-link URL — client falls back to no-op tap. Apple Music / YouTube
    // Music links require track IDs we don't store. Wire later via iTunes
    // search if needed.
  }));

  return {
    kind: "music_recs",
    title: "Recently in your rotation",
    subtitle: `${items.length} tracks`,
    accentHex: ACCENT.music_recs,
    items,
  };
}

// ───────────────────────────────────────────────────────────────────────────
// YouTube — top subscriptions from the cached context
// ───────────────────────────────────────────────────────────────────────────

async function buildYoutubeRecsCard(
  supabase: SupabaseClient,
  userId: string,
): Promise<InlineCard | null> {
  const { data: cache } = await supabase
    .from("youtube_context_cache")
    .select("context_json")
    .eq("user_id", userId)
    .maybeSingle();

  const ctx = cache?.context_json as Record<string, unknown> | undefined;
  if (!ctx || ctx.error === "needs_reauth") return null;

  const avatars = (ctx.subscriptionAvatars ?? []) as Array<{ name?: string; avatarUrl?: string }>;
  if (avatars.length === 0) return null;

  const totalSubs = (ctx.totalSubscriptions as number | undefined) ?? avatars.length;
  const items: InlineCardItem[] = avatars.slice(0, 5).map((a) => ({
    title: a.name || "Channel",
    subtitle: "Subscribed",
    imageUrl: a.avatarUrl,
    // Channel-handle URL is best-effort: YouTube accepts spaces-stripped names
    // for many channels but not all. Leave undefined when uncertain — better
    // a no-op tap than a 404.
  }));

  return {
    kind: "youtube_recs",
    title: "Your YouTube",
    subtitle: `${items.length} of ${totalSubs} subscriptions`,
    accentHex: ACCENT.youtube_recs,
    items,
  };
}

// ───────────────────────────────────────────────────────────────────────────
// Twitch — live now + a couple of upcoming
// ───────────────────────────────────────────────────────────────────────────

async function buildTwitchLiveCard(
  supabase: SupabaseClient,
  userId: string,
): Promise<InlineCard | null> {
  const { data: cache } = await supabase
    .from("twitch_context_cache")
    .select("context_json")
    .eq("user_id", userId)
    .maybeSingle();

  const ctx = cache?.context_json as Record<string, unknown> | undefined;
  if (!ctx) return null;

  const liveNow = (ctx.liveNow ?? []) as Array<{
    name?: string;
    game?: string;
    title?: string;
    viewers?: number;
  }>;
  const upcoming = (ctx.upcomingStreams ?? []) as Array<{
    channelName?: string;
    category?: string;
    title?: string;
    startTime?: string;
  }>;

  const items: InlineCardItem[] = [];

  for (const s of liveNow.slice(0, 3)) {
    if (!s.name) continue;
    items.push({
      title: s.title || s.name,
      subtitle: s.game || s.name,
      // Standard Twitch live preview URL — JTV CDN serves the current frame
      // for any live channel. 404s gracefully when the stream goes offline,
      // which the client handles via errorBuilder.
      imageUrl: `https://static-cdn.jtvnw.net/previews-ttv/live_user_${s.name.toLowerCase()}-640x360.jpg`,
      url: `https://twitch.tv/${s.name}`,
      badge: "LIVE",
      extra: {
        is_live: true,
        viewers: s.viewers ?? null,
      },
    });
  }

  // Pad with upcoming streams to reach up to 4 items. Surfaces something
  // useful even when nobody on the user's follow list is live right now.
  if (items.length < 4) {
    for (const u of upcoming.slice(0, 4 - items.length)) {
      if (!u.channelName) continue;
      items.push({
        title: u.title || u.channelName,
        subtitle: [u.category, formatStreamStart(u.startTime)].filter(Boolean).join(" · "),
        url: `https://twitch.tv/${u.channelName}`,
        extra: { is_live: false },
      });
    }
  }

  if (items.length === 0) return null;

  const liveCount = liveNow.length;
  return {
    kind: "twitch_live",
    title: liveCount > 0 ? "Live on Twitch" : "Coming up on Twitch",
    subtitle: liveCount > 0 ? `${liveCount} live now` : `${items.length} upcoming`,
    accentHex: ACCENT.twitch_live,
    items,
  };
}

function formatStreamStart(iso?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("en-US", {
    weekday: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

// ───────────────────────────────────────────────────────────────────────────
// TV — active watchlist with posters
// ───────────────────────────────────────────────────────────────────────────

async function buildTvRecsCard(
  supabase: SupabaseClient,
  userId: string,
): Promise<InlineCard | null> {
  const { data: rows } = await supabase
    .from("user_watchlist")
    .select("tvmaze_show_id, show_name, show_image, show_status, genres")
    .eq("user_id", userId)
    .eq("is_active", true)
    .order("added_at", { ascending: false })
    .limit(8);

  if (!rows || rows.length === 0) return null;

  const items: InlineCardItem[] = rows.map((r: {
    tvmaze_show_id: number;
    show_name: string;
    show_image: string | null;
    show_status: string | null;
    genres: string[] | null;
  }) => {
    const genre = r.genres?.[0] ?? "";
    const status = r.show_status ?? "";
    const subtitle = [genre, status].filter((s) => s).join(" · ");
    return {
      title: r.show_name,
      subtitle,
      imageUrl: r.show_image ?? undefined,
      url: `https://www.tvmaze.com/shows/${r.tvmaze_show_id}`,
    };
  });

  return {
    kind: "tv_recs",
    title: "On your watchlist",
    subtitle: `${items.length} ${items.length === 1 ? "show" : "shows"}`,
    accentHex: ACCENT.tv_recs,
    items,
  };
}
