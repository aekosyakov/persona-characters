// supabase/functions/_shared/twitch_context.ts
//
// Twitch context provider: followed channels + live streams.
// Data value:
//   - Followed channels → user's streaming/gaming interests
//   - Live followed streams → "user is watching X right now" context
//
// Scope required: user:read:follows
// Cache TTL: 1 hour (streams change frequently)

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

const TWITCH_CLIENT_ID = Deno.env.get("TWITCH_CLIENT_ID") ?? "";
const CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour

// ── Types ──────────────────────────────────────────────

export interface UpcomingStream {
  channelName: string;
  title: string;
  category: string;
  startTime: string; // ISO
  isRecurring: boolean;
}

export interface TwitchContext {
  username: string;
  followedChannels: Array<{ name: string; game?: string }>;
  liveNow: Array<{ name: string; game: string; title: string; viewers: number; started_at?: string }>;
  topGames: string[]; // derived from followed channels' categories
  upcomingStreams: UpcomingStream[];
}

interface TwitchToken {
  id: string;
  access_token: string;
  refresh_token: string;
  token_expires_at: string;
  twitch_user_id: string | null;
  twitch_username: string | null;
}

// ── Public API ─────────────────────────────────────────

export async function getTwitchContext(
  supabase: SupabaseClient,
  userId: string,
): Promise<TwitchContext | null> {
  try {
    // 1. Get token
    const { data: tokenData } = await supabase
      .from("twitch_tokens")
      .select("*")
      .eq("user_id", userId)
      .eq("is_active", true)
      .maybeSingle();

    if (!tokenData) return null;

    // 2. Check cache
    const { data: cached } = await supabase
      .from("twitch_context_cache")
      .select("context_json, fetched_at")
      .eq("user_id", userId)
      .maybeSingle();

    if (cached) {
      const age = Date.now() - new Date(cached.fetched_at).getTime();
      if (age < CACHE_TTL_MS) {
        return cached.context_json as TwitchContext;
      }
    }

    // 3. Ensure fresh token
    let accessToken = tokenData.access_token as string;
    const expiresAt = new Date(tokenData.token_expires_at).getTime();
    if (Date.now() > expiresAt - 60_000) {
      const refreshed = await refreshTwitchToken(
        supabase,
        tokenData as TwitchToken,
      );
      if (!refreshed) return null;
      accessToken = refreshed;
    }

    const twitchUserId = tokenData.twitch_user_id as string;
    if (!twitchUserId) return null;

    // 4. Fetch followed channels (max 100)
    const followed = await fetchFollowedChannels(accessToken, twitchUserId);
    console.log(`[twitch_context] Followed channels: ${followed.length}`);

    // 5. Fetch live streams from followed channels
    const live = await fetchFollowedStreams(accessToken, twitchUserId);
    console.log(`[twitch_context] Live followed streams: ${live.length}`);

    // 6. Fetch schedules for top followed channels (parallel, best-effort)
    const upcoming = await fetchUpcomingSchedules(accessToken, followed.slice(0, 8));
    console.log(`[twitch_context] Upcoming scheduled streams: ${upcoming.length}`);

    // 7. Derive top games from followed channels
    const gameCounts = new Map<string, number>();
    for (const stream of [...followed, ...live]) {
      // `stream` is `FollowedChannel | LiveStream`. FollowedChannel uses
      // an optional `.game`, LiveStream uses a required `.gameName`.
      // Discriminating on `"gameName" in stream` is reliable (gameName is
      // required on LiveStream, absent on FollowedChannel); discriminating
      // on `"game"` is not because it's optional and may be absent.
      const game = "gameName" in stream ? stream.gameName : stream.game;
      if (game) {
        gameCounts.set(game, (gameCounts.get(game) ?? 0) + 1);
      }
    }
    const topGames = [...gameCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([game]) => game);

    // 8. Build context
    const context: TwitchContext = {
      username: (tokenData.twitch_username as string) ?? "Unknown",
      followedChannels: followed.slice(0, 20).map((ch) => ({
        name: ch.name,
        game: ch.game,
      })),
      liveNow: live.slice(0, 10).map((s) => ({
        name: s.name,
        game: s.gameName,
        title: s.title,
        viewers: s.viewers,
        ...(s.startedAt ? { started_at: s.startedAt } : {}),
      })),
      topGames,
      upcomingStreams: upcoming,
    };

    // 9. Cache
    await supabase.from("twitch_context_cache").upsert(
      {
        user_id: userId,
        context_json: context,
        fetched_at: new Date().toISOString(),
      },
      { onConflict: "user_id" },
    );

    return context;
  } catch (err) {
    console.error("[twitch_context] Error:", err);
    return null;
  }
}

/**
 * Format Twitch context for system prompt.
 */
export function formatTwitchForPrompt(ctx: TwitchContext): string {
  const parts: string[] = [];

  if (ctx.liveNow.length > 0) {
    const streams = ctx.liveNow
      .slice(0, 3)
      .map((s) => `${s.name} playing ${s.game} ("${s.title.slice(0, 50)}")`)
      .join(", ");
    parts.push(`Currently live from followed: ${streams}`);
  }

  if (ctx.followedChannels.length > 0) {
    const names = ctx.followedChannels.slice(0, 10).map((ch) => ch.name).join(", ");
    parts.push(`Follows: ${names}`);
  }

  if (ctx.topGames.length > 0) {
    parts.push(`Top games/categories: ${ctx.topGames.join(", ")}`);
  }

  if (ctx.upcomingStreams?.length > 0) {
    const streams = ctx.upcomingStreams
      .slice(0, 3)
      .map((s) => `${s.channelName} — ${s.category || s.title} at ${s.startTime}`)
      .join(", ");
    parts.push(`Upcoming scheduled: ${streams}`);
  }

  return parts.join("\n");
}

// ── Token Refresh ──────────────────────────────────────

async function refreshTwitchToken(
  supabase: SupabaseClient,
  token: TwitchToken,
): Promise<string | null> {
  try {
    const res = await fetch("https://id.twitch.tv/oauth2/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: TWITCH_CLIENT_ID,
        client_secret: Deno.env.get("TWITCH_CLIENT_SECRET") ?? "",
        grant_type: "refresh_token",
        refresh_token: token.refresh_token,
      }),
    });

    const data = await res.json();
    if (data.error || !data.access_token) {
      console.error("[twitch_context] Token refresh error:", data);
      await supabase
        .from("twitch_tokens")
        .update({ is_active: false })
        .eq("id", token.id);
      return null;
    }

    await supabase
      .from("twitch_tokens")
      .update({
        access_token: data.access_token,
        refresh_token: data.refresh_token ?? token.refresh_token,
        token_expires_at: new Date(
          Date.now() + (data.expires_in || 3600) * 1000,
        ).toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq("id", token.id);

    return data.access_token;
  } catch (err) {
    console.error("[twitch_context] Token refresh failed:", err);
    return null;
  }
}

// ── Twitch API Helpers ─────────────────────────────────

interface FollowedChannel {
  name: string;
  broadcasterId: string;
  game?: string;
}

interface LiveStream {
  name: string;
  gameName: string;
  title: string;
  viewers: number;
  startedAt?: string;
}

async function fetchFollowedChannels(
  accessToken: string,
  twitchUserId: string,
): Promise<FollowedChannel[]> {
  const url =
    `https://api.twitch.tv/helix/channels/followed?user_id=${twitchUserId}&first=100`;

  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Client-Id": TWITCH_CLIENT_ID,
    },
  });

  if (!res.ok) {
    const err = await res.text();
    console.error(`[twitch_context] Followed channels error: ${res.status} ${err}`);
    return [];
  }

  const data = await res.json();
  return (data.data ?? []).map((ch: { broadcaster_id: string; broadcaster_name: string }) => ({
    name: ch.broadcaster_name,
    broadcasterId: ch.broadcaster_id,
  }));
}

async function fetchUpcomingSchedules(
  accessToken: string,
  channels: FollowedChannel[],
): Promise<UpcomingStream[]> {
  const now = new Date();
  const weekFromNow = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
  const results: UpcomingStream[] = [];

  // Fetch in parallel, best-effort (many streamers have no schedule)
  const fetches = channels.map(async (ch) => {
    try {
      const params = new URLSearchParams({
        broadcaster_id: ch.broadcasterId,
        start_time: now.toISOString(),
        first: "5",
      });
      const res = await fetch(
        `https://api.twitch.tv/helix/schedule?${params}`,
        {
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Client-Id": TWITCH_CLIENT_ID,
          },
        },
      );
      if (!res.ok) return; // 404 = no schedule set, that's fine

      const data = await res.json();
      const segments = data?.data?.segments ?? [];
      for (const seg of segments) {
        const start = new Date(seg.start_time);
        if (start > weekFromNow || seg.canceled_until) continue;
        results.push({
          channelName: ch.name,
          title: seg.title || "",
          category: seg.category?.name || "",
          startTime: seg.start_time,
          isRecurring: seg.is_recurring ?? false,
        });
      }
    } catch { /* skip */ }
  });

  await Promise.all(fetches);

  // Sort by start time, return top 5
  results.sort((a, b) => a.startTime.localeCompare(b.startTime));
  return results.slice(0, 5);
}

async function fetchFollowedStreams(
  accessToken: string,
  twitchUserId: string,
): Promise<LiveStream[]> {
  const url =
    `https://api.twitch.tv/helix/streams/followed?user_id=${twitchUserId}&first=20`;

  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Client-Id": TWITCH_CLIENT_ID,
    },
  });

  if (!res.ok) {
    const err = await res.text();
    console.error(`[twitch_context] Followed streams error: ${res.status} ${err}`);
    return [];
  }

  const data = await res.json();
  return (data.data ?? []).map(
    (s: { user_name: string; game_name: string; title: string; viewer_count: number; started_at?: string }) => ({
      name: s.user_name,
      gameName: s.game_name,
      title: s.title,
      viewers: s.viewer_count,
      startedAt: s.started_at,
    }),
  );
}
