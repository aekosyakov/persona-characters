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

export interface TwitchContext {
  username: string;
  followedChannels: Array<{ name: string; game?: string }>;
  liveNow: Array<{ name: string; game: string; title: string; viewers: number }>;
  topGames: string[]; // derived from followed channels' categories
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

    // 6. Derive top games from followed channels
    const gameCounts = new Map<string, number>();
    for (const stream of [...followed, ...live]) {
      const game = stream.game || stream.gameName;
      if (game) {
        gameCounts.set(game, (gameCounts.get(game) ?? 0) + 1);
      }
    }
    const topGames = [...gameCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([game]) => game);

    // 7. Build context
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
      })),
      topGames,
    };

    // 8. Cache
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
  game?: string;
}

interface LiveStream {
  name: string;
  gameName: string;
  title: string;
  viewers: number;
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
  return (data.data ?? []).map((ch: { broadcaster_name: string }) => ({
    name: ch.broadcaster_name,
  }));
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
    (s: { user_name: string; game_name: string; title: string; viewer_count: number }) => ({
      name: s.user_name,
      gameName: s.game_name,
      title: s.title,
      viewers: s.viewer_count,
    }),
  );
}
