// supabase/functions/_shared/inline_cards.ts
//
// Builds structured "inline card" payloads that ride alongside the assistant's
// text reply when the user taps an integration action chip. The client renders
// these as rich bubbles (poster / title / subtitle / tap-to-open) under the
// assistant's text.
//
// Two paths:
//   1. Data path  — user has real integration data (watchlist, subscriptions,
//                   listening history). We assemble the card from that.
//   2. Defer path — user hasn't connected the integration / data is empty.
//                   We let Claude generate items grounded in the character's
//                   own tastes, and enrich the parsed items with real URLs +
//                   posters from open APIs server-side. NEVER hardcoded.
//
// The server is the source of truth for `kind` and `accentHex`; never trust
// the client's `integration_context.type` for routing UI.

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
   *  (e.g. twitch_live `is_live` + `viewers`). Client reads only what it
   *  knows; unknown keys are ignored. */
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

/** Marker telling chat_core to ask Claude for items in his next reply. */
export interface InlineCardDefer {
  kind: InlineCardKind;
  /** Header shown above the card on the client when items arrive. */
  title: string;
  /** What Claude should fill the card with — passed verbatim into the prompt
   *  instruction so the model knows what shape the items take. */
  itemHint: string;
}

export type InlineCardResolution =
  | { ready: InlineCard }
  | { defer: InlineCardDefer }
  | null;

const ACCENT: Record<InlineCardKind, string> = {
  events: "EE6C4D",
  music_recs: "FA243C",
  youtube_recs: "FF0000",
  twitch_live: "9146FF",
  tv_recs: "00C853",
};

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
 * Top-level dispatcher. Returns either a fully-built card (data available),
 * a `defer` marker (no data, ask Claude), or null (kind doesn't support a
 * defer path and there's no data either).
 */
export async function resolveInlineCard(
  supabase: SupabaseClient,
  userId: string,
  integrationContext: { type: string; data: string } | null | undefined,
): Promise<InlineCardResolution> {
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
    console.error(`[inline_cards] Failed to resolve ${kind}:`, err);
    return null;
  }
}

// ───────────────────────────────────────────────────────────────────────────
// Events — ALWAYS data-bound (Ticketmaster). No defer.
// ───────────────────────────────────────────────────────────────────────────

async function buildEventsCard(
  supabase: SupabaseClient,
  userId: string,
): Promise<InlineCardResolution> {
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
    ready: {
      kind: "events",
      title: city ? `Events near ${city}` : "Events near you",
      subtitle: total > top.length ? `${top.length} of ${total} upcoming` : `${top.length} upcoming`,
      accentHex: ACCENT.events,
      items,
    },
  };
}

function formatEventDate(yyyyMmDd: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(yyyyMmDd)) return yyyyMmDd;
  const d = new Date(yyyyMmDd + "T00:00:00Z");
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

// ───────────────────────────────────────────────────────────────────────────
// Music — anchored defer. We never emit a "ready" card that echoes the
// user's own listening history back to them as a "recommendation"
// (that bug shipped, was visible in prod through 2026-04-28: card
// titled "Recently in your rotation" listing tracks the user just
// played). Instead the recent tracks become a taste anchor + exclusion
// list passed to Claude.
// ───────────────────────────────────────────────────────────────────────────

async function buildMusicRecsCard(
  supabase: SupabaseClient,
  userId: string,
): Promise<InlineCardResolution> {
  const { data: rows } = await supabase
    .from("music_listening_history")
    .select("track_title, artist, album, artwork_url, recorded_at")
    .eq("user_id", userId)
    .order("recorded_at", { ascending: false })
    .limit(40);

  const dedupArtists: string[] = [];
  if (rows && rows.length > 0) {
    const seen = new Set<string>();
    for (const r of rows) {
      const artist = (r.artist ?? "").toString().trim();
      if (!artist) continue;
      const key = artist.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      dedupArtists.push(artist);
      if (dedupArtists.length >= 12) break;
    }
  }

  if (dedupArtists.length > 0) {
    return {
      defer: {
        kind: "music_recs",
        title: "Picks for you",
        itemHint: [
          "5 tracks YOU (the character) want this person to hear NEXT — NEW songs,",
          "NOT echoes of what they already play. Anchor on their taste below, but pick",
          "something they haven't been spinning lately.",
          "",
          "Recently in their rotation (DO NOT recommend these artists — they're already listening):",
          ...dedupArtists.map((a) => `- ${a}`),
          "",
          "Each item: title = exact track name, subtitle = exact artist name (must NOT be one of the artists above). No URLs — server resolves them.",
        ].join("\n"),
      },
    };
  }

  return {
    defer: {
      kind: "music_recs",
      title: "Tracks you'd love",
      itemHint:
        "5 tracks YOU (the character) think this person should hear, grounded in the conversation and your own taste. " +
        "Each item: title = exact track name, subtitle = exact artist name. No URLs — server resolves them.",
    },
  };
}

// ───────────────────────────────────────────────────────────────────────────
// YouTube — anchored defer. Same anti-echo rule as tv_recs / music_recs:
// when the user has subscriptions cached, they become a taste signal
// for recommending NEW channels, not the recommendation itself.
// ───────────────────────────────────────────────────────────────────────────

async function buildYoutubeRecsCard(
  supabase: SupabaseClient,
  userId: string,
): Promise<InlineCardResolution> {
  const { data: cache } = await supabase
    .from("youtube_context_cache")
    .select("context_json")
    .eq("user_id", userId)
    .maybeSingle();

  const ctx = cache?.context_json as Record<string, unknown> | undefined;
  const needsReauth = ctx?.error === "needs_reauth";
  const avatars = !ctx || needsReauth
    ? []
    : ((ctx.subscriptionAvatars ?? []) as Array<{ name?: string; avatarUrl?: string }>);

  const subscribedNames = avatars
    .map((a) => (a.name ?? "").trim())
    .filter((n) => n.length > 0)
    .slice(0, 12);

  if (subscribedNames.length > 0) {
    return {
      defer: {
        kind: "youtube_recs",
        title: "Picks for you",
        itemHint: [
          "5 YouTube channels YOU (the character) want this person to discover NEXT —",
          "NEW channels, NOT the ones they're already subscribed to. Anchor on the",
          "vibe of their subscriptions below; pick adjacent things they'd love.",
          "",
          "Already subscribed (DO NOT recommend these channels — they already follow them):",
          ...subscribedNames.map((n) => `- ${n}`),
          "",
          "Each item: title = channel name (must NOT be one of the names above), subtitle = one-line vibe (4-7 words). No URLs — server constructs them.",
        ].join("\n"),
      },
    };
  }

  return {
    defer: {
      kind: "youtube_recs",
      title: "Channels worth watching",
      itemHint:
        "5 YouTube channels YOU (the character) actually find good, grounded in the conversation and your tastes. " +
        "Each item: title = channel name, subtitle = one-line vibe (4-7 words). No URLs — server constructs them.",
    },
  };
}

// ───────────────────────────────────────────────────────────────────────────
// Twitch — live now + a couple upcoming. No defer (live data only meaningful
// from a real Twitch follow list).
// ───────────────────────────────────────────────────────────────────────────

async function buildTwitchLiveCard(
  supabase: SupabaseClient,
  userId: string,
): Promise<InlineCardResolution> {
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
      imageUrl: `https://static-cdn.jtvnw.net/previews-ttv/live_user_${s.name.toLowerCase()}-640x360.jpg`,
      url: `https://twitch.tv/${s.name}`,
      badge: "LIVE",
      extra: { is_live: true, viewers: s.viewers ?? null },
    });
  }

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
    ready: {
      kind: "twitch_live",
      title: liveCount > 0 ? "Live on Twitch" : "Coming up on Twitch",
      subtitle: liveCount > 0 ? `${liveCount} live now` : `${items.length} upcoming`,
      accentHex: ACCENT.twitch_live,
      items,
    },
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
// TV — anchored defer. This is the production bug surfaced on 2026-05-09:
// user asked "что смотришь?" and got back a card titled "On your
// watchlist" with their own shows. The fix mirrors the Friday Watchlist
// ritual (`ritual_emit.ts:1290`): watchlist is an EXCLUSION list and
// taste signal, never the recommendation itself.
// ───────────────────────────────────────────────────────────────────────────

async function buildTvRecsCard(
  supabase: SupabaseClient,
  userId: string,
): Promise<InlineCardResolution> {
  const { data: rows } = await supabase
    .from("user_watchlist")
    .select("show_name, show_status, genres")
    .eq("user_id", userId)
    .eq("is_active", true)
    .order("added_at", { ascending: false })
    .limit(20);

  const titles = (rows ?? [])
    .map((r) => (r.show_name ?? "").toString().trim())
    .filter((t) => t.length > 0);

  if (titles.length > 0) {
    return {
      defer: {
        kind: "tv_recs",
        title: "Picks for you",
        itemHint: [
          "5 TV series YOU (the character) want this person to watch NEXT — NEW shows,",
          "NOT ones they're already on. Anchor on the vibe of their watchlist below",
          "and recommend adjacent things they'd love.",
          "",
          "Already watching (DO NOT recommend these — they're already on it):",
          ...titles.slice(0, 12).map((t) => `- ${t}`),
          "",
          "Each item: title = exact show name (must NOT be one of the titles above), subtitle = one-line hook (4-7 words). No URLs — server resolves posters.",
        ].join("\n"),
      },
    };
  }

  return {
    defer: {
      kind: "tv_recs",
      title: "Shows worth watching",
      itemHint:
        "5 TV series YOU (the character) think this person should watch, grounded in the conversation. " +
        "Each item: title = exact show name, subtitle = one-line hook (4-7 words). No URLs — server resolves posters.",
    },
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// Defer path — Claude emits a structured block, server enriches into a card.
// ═══════════════════════════════════════════════════════════════════════════

/** Marker tags the assistant wraps generated items in. Stripped from the
 *  user-visible message before persisting. Strict to keep parsing trivial. */
const DEFER_OPEN = "<<INLINE_CARD>>";
const DEFER_CLOSE = "<<END_INLINE_CARD>>";

/** Build the prompt instruction injected into the system message when
 *  Claude is expected to generate items inline. */
export function buildDeferInstruction(defer: InlineCardDefer): string {
  return [
    "",
    "## Inline recommendation card",
    "",
    `After your normal reply, on a new line, append a recommendation block in EXACTLY this shape (no extra prose, no markdown fences):`,
    "",
    DEFER_OPEN,
    `[`,
    `  {"title": "...", "subtitle": "..."},`,
    `  {"title": "...", "subtitle": "..."}`,
    `]`,
    DEFER_CLOSE,
    "",
    `Content rules:`,
    `- ${defer.itemHint}`,
    `- Exactly 5 items.`,
    `- Real, well-known entries you genuinely believe in — no inventions, no obscure picks the user can't find.`,
    `- Don't repeat anything explicitly mentioned earlier in this conversation.`,
    `- Keep your normal reply BEFORE the block — the block is a server hook, not user-visible text.`,
    "",
  ].join("\n");
}

/** Strip the defer block from text so it doesn't leak into the chat bubble.
 *  Returns the raw JSON between the markers, or null when not found. */
export function extractDeferBlock(text: string): { cleanText: string; rawJson: string | null } {
  const start = text.indexOf(DEFER_OPEN);
  if (start < 0) return { cleanText: text, rawJson: null };
  const after = start + DEFER_OPEN.length;
  const end = text.indexOf(DEFER_CLOSE, after);
  if (end < 0) {
    // Open tag but no close — strip from open to end of text.
    return { cleanText: text.slice(0, start).trimEnd(), rawJson: null };
  }
  const rawJson = text.slice(after, end).trim();
  const cleanText = (text.slice(0, start) + text.slice(end + DEFER_CLOSE.length)).trim();
  return { cleanText, rawJson };
}

interface ParsedDeferItem {
  title: string;
  subtitle?: string;
}

function parseDeferJson(raw: string): ParsedDeferItem[] {
  try {
    const data = JSON.parse(raw);
    if (!Array.isArray(data)) return [];
    return data
      .filter((x): x is { title: string; subtitle?: string } =>
        x && typeof x === "object" && typeof (x as { title?: unknown }).title === "string"
      )
      .map((x) => ({
        title: x.title.trim(),
        subtitle: typeof x.subtitle === "string" ? x.subtitle.trim() : undefined,
      }))
      .filter((x) => x.title.length > 0)
      .slice(0, 5);
  } catch {
    return [];
  }
}

/**
 * Take Claude's parsed items and build an InlineCard, enriching with real
 * URLs / posters via free APIs where we can. Returns null when no items
 * survive enrichment.
 */
export async function buildDeferredInlineCard(
  defer: InlineCardDefer,
  rawJson: string,
): Promise<InlineCard | null> {
  const parsed = parseDeferJson(rawJson);
  if (parsed.length === 0) return null;

  let items: InlineCardItem[];
  switch (defer.kind) {
    case "tv_recs":
      items = await enrichTvItems(parsed);
      break;
    case "youtube_recs":
      items = enrichYoutubeItems(parsed);
      break;
    case "music_recs":
      items = await enrichMusicItems(parsed);
      break;
    default:
      items = parsed.map((p) => ({
        title: p.title,
        subtitle: p.subtitle ?? "",
      }));
  }

  if (items.length === 0) return null;

  return {
    kind: defer.kind,
    title: defer.title,
    subtitle: `${items.length} ${items.length === 1 ? "pick" : "picks"}`,
    accentHex: ACCENT[defer.kind],
    items,
  };
}

/** Resolve poster + tvmaze.com URL for each show via TVMaze's free
 *  unauthenticated singlesearch endpoint. Items that don't resolve fall back
 *  to a search URL so the tap is never a dead end. */
async function enrichTvItems(parsed: ParsedDeferItem[]): Promise<InlineCardItem[]> {
  const results = await Promise.allSettled(
    parsed.map((p) =>
      fetch(
        `https://api.tvmaze.com/singlesearch/shows?q=${encodeURIComponent(p.title)}`,
        { signal: AbortSignal.timeout(3000) },
      ).then((r) => (r.ok ? r.json() : null))
    ),
  );

  return parsed.map((p, i) => {
    const r = results[i];
    // deno-lint-ignore no-explicit-any
    const show: any = r.status === "fulfilled" ? r.value : null;
    const subtitle = p.subtitle
      ?? (show?.genres?.[0] && show?.status ? `${show.genres[0]} · ${show.status}` : "Recommended");
    const url = show?.url ?? `https://www.tvmaze.com/search?q=${encodeURIComponent(p.title)}`;
    const imageUrl = show?.image?.medium ?? show?.image?.original ?? undefined;
    return {
      title: show?.name ?? p.title,
      subtitle,
      url,
      imageUrl,
    };
  });
}

/** Without a YouTube Data API key we can't resolve channel avatars
 *  server-side. Build a search URL — guaranteed to land on real results. */
function enrichYoutubeItems(parsed: ParsedDeferItem[]): InlineCardItem[] {
  return parsed.map((p) => ({
    title: p.title,
    subtitle: p.subtitle ?? "Channel",
    url: `https://www.youtube.com/results?search_query=${encodeURIComponent(p.title)}`,
  }));
}

/** Resolve track artwork + Apple Music link via the iTunes Search API
 *  (no auth, no key, generous limits). */
async function enrichMusicItems(parsed: ParsedDeferItem[]): Promise<InlineCardItem[]> {
  const results = await Promise.allSettled(
    parsed.map((p) => {
      const term = `${p.title} ${p.subtitle ?? ""}`.trim();
      return fetch(
        `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&media=music&entity=song&limit=1`,
        { signal: AbortSignal.timeout(3000) },
      ).then((r) => (r.ok ? r.json() : null));
    }),
  );

  return parsed.map((p, i) => {
    const r = results[i];
    // deno-lint-ignore no-explicit-any
    const data: any = r.status === "fulfilled" ? r.value : null;
    const hit = data?.results?.[0];
    const artwork = hit?.artworkUrl100
      ? (hit.artworkUrl100 as string).replace("100x100", "300x300")
      : undefined;
    return {
      title: p.title,
      subtitle: p.subtitle ?? hit?.artistName ?? "",
      imageUrl: artwork,
      url: hit?.trackViewUrl as string | undefined,
    };
  });
}
