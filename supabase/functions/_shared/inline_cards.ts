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
    // Other types intentionally omitted in phase 1 — added one at a time
    // after the events flow is verified end-to-end.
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
