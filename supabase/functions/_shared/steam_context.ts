// supabase/functions/_shared/steam_context.ts
//
// Server-side Steam context provider.
// Fetches owned games, recently played, achievements via Steam Web API.
// Caches for 1 hour.

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

const STEAM_API_KEY = Deno.env.get("STEAM_API_KEY") ?? "";
const STEAM_API = "https://api.steampowered.com";

const CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour

// ────────────────────────────────────────────
// Public types
// ────────────────────────────────────────────

export interface SteamContext {
  currentlyPlaying: string | null;
  recentGames: { name: string; hours2weeks: number }[];
  topGames: { name: string; hoursTotal: number }[];
  totalGames: number;
  steamLevel: number;
  gamerProfile: string;
}

// ────────────────────────────────────────────
// Main entry point
// ────────────────────────────────────────────

export async function getSteamContext(
  supabase: SupabaseClient,
  userId: string,
): Promise<SteamContext | null> {
  if (!STEAM_API_KEY) return null;

  try {
    // 1. Get Steam ID
    const { data: conn } = await supabase
      .from("steam_connections")
      .select("steam_id")
      .eq("user_id", userId)
      .eq("is_active", true)
      .single();

    if (!conn) return null;

    // 2. Check cache (1 hour)
    const { data: cached } = await supabase
      .from("steam_context_cache")
      .select("context_json, fetched_at")
      .eq("user_id", userId)
      .single();

    if (cached) {
      const age = Date.now() - new Date(cached.fetched_at).getTime();
      if (age < CACHE_TTL_MS) {
        return cached.context_json as SteamContext;
      }
    }

    const sid = conn.steam_id;

    // 3. Parallel fetch
    const [summaryRes, ownedRes, recentRes, levelRes] = await Promise.all([
      fetchJSON(
        `${STEAM_API}/ISteamUser/GetPlayerSummaries/v2/?key=${STEAM_API_KEY}&steamids=${sid}`,
      ),
      fetchJSON(
        `${STEAM_API}/IPlayerService/GetOwnedGames/v1/?key=${STEAM_API_KEY}&steamid=${sid}&include_appinfo=true&include_played_free_games=true`,
      ),
      fetchJSON(
        `${STEAM_API}/IPlayerService/GetRecentlyPlayedGames/v1/?key=${STEAM_API_KEY}&steamid=${sid}&count=10`,
      ),
      fetchJSON(
        `${STEAM_API}/IPlayerService/GetSteamLevel/v1/?key=${STEAM_API_KEY}&steamid=${sid}`,
      ),
    ]);

    const player = summaryRes.response?.players?.[0];
    const games = ownedRes.response?.games ?? [];
    const recentGames = recentRes.response?.games ?? [];

    // 4. Check if profile went private
    if (player?.communityvisibilitystate !== 3) {
      await supabase
        .from("steam_connections")
        .update({ is_public: false })
        .eq("user_id", userId);
      return null;
    }

    // 5. Sort by playtime for top games
    const topGames = [...games]
      .sort(
        (a: Record<string, number>, b: Record<string, number>) =>
          (b.playtime_forever ?? 0) - (a.playtime_forever ?? 0),
      )
      .slice(0, 10);

    const context: SteamContext = {
      currentlyPlaying: player?.gameextrainfo ?? null,
      recentGames: recentGames.map((g: Record<string, unknown>) => ({
        name: g.name as string,
        hours2weeks: Math.round(((g.playtime_2weeks as number) ?? 0) / 60),
      })),
      topGames: topGames.map((g: Record<string, unknown>) => ({
        name: g.name as string,
        hoursTotal: Math.round(((g.playtime_forever as number) ?? 0) / 60),
      })),
      totalGames: games.length,
      steamLevel: levelRes.response?.player_level ?? 0,
      gamerProfile: buildGamerSummary(topGames, recentGames, games.length),
    };

    // 6. Cache
    await supabase.from("steam_context_cache").upsert(
      {
        user_id: userId,
        context_json: context,
        fetched_at: new Date().toISOString(),
      },
      { onConflict: "user_id" },
    );

    return context;
  } catch (err) {
    console.error("[steam_context] Error:", err);
    return null;
  }
}

// ────────────────────────────────────────────
// Gamer summary
// ────────────────────────────────────────────

function buildGamerSummary(
  topGames: Record<string, unknown>[],
  recentGames: Record<string, unknown>[],
  totalCount: number,
): string {
  const parts: string[] = [];

  if (totalCount > 100) parts.push("Large library collector");
  else if (totalCount > 30) parts.push("Moderate library");
  else parts.push("Focused gamer");

  const totalHours = topGames.reduce(
    (sum, g) => sum + Math.round(((g.playtime_forever as number) ?? 0) / 60),
    0,
  );
  if (totalHours > 5000) parts.push("dedicated player");

  if (recentGames.length > 0) {
    parts.push(`currently active in ${recentGames[0].name}`);
  }

  return parts.join(". ") + ".";
}

// ────────────────────────────────────────────
// Format for Claude prompt
// ────────────────────────────────────────────

export function formatSteamForPrompt(ctx: SteamContext): string {
  const lines: string[] = [];

  if (ctx.currentlyPlaying) {
    lines.push(`Currently playing: ${ctx.currentlyPlaying}`);
  }

  if (ctx.recentGames.length > 0) {
    const recent = ctx.recentGames
      .slice(0, 5)
      .map((g) => `${g.name} (${g.hours2weeks}h)`)
      .join(", ");
    lines.push(`Recent (2 weeks): ${recent}`);
  }

  if (ctx.topGames.length > 0) {
    const top = ctx.topGames
      .slice(0, 5)
      .map((g) => `${g.name} (${g.hoursTotal}h)`)
      .join(", ");
    lines.push(`Top all-time: ${top}`);
  }

  lines.push(
    `Total library: ${ctx.totalGames} games, Steam Level ${ctx.steamLevel}`,
  );

  lines.push(
    "Use gaming context for bonding. Notice patterns:",
    "- High hours = passion, mention warmly",
    "- New game in recent? Ask first impressions",
    '- Don\'t recite stats. Say "you really love X" not "you have 200 hours"',
  );

  return lines.join("\n");
}

// ────────────────────────────────────────────
// Helpers
// ────────────────────────────────────────────

async function fetchJSON(url: string) {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Steam API error: ${res.status}`);
  }
  return res.json();
}
