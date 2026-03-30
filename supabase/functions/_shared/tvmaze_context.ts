// supabase/functions/_shared/tvmaze_context.ts
//
// Builds TV show context for Claude system prompt from user's watchlist.
// No external API calls — reads from user_watchlist + show_episodes_cache.

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { formatSpoilerForPrompt, type SpoilerState } from "./spoiler_state.ts";

interface WatchlistShow {
  tvmaze_show_id: number;
  show_name: string;
  show_status: string;
  network: string | null;
  genres: string[];
  current_season: number | null;
  current_episode: number | null;
  spoiler_level: string;
  spoiler_state: SpoilerState;
}

interface EpisodeCache {
  tvmaze_show_id: number;
  next_episode_date: string | null;
  last_episode_date: string | null;
  episodes_json: Array<{
    id: number;
    name: string;
    season: number;
    number: number;
    airdate: string;
  }>;
}

export interface TvContext {
  shows: Array<{
    name: string;
    status: string;
    network: string | null;
    genres: string[];
    spoiler_level: string;
    spoiler_state: SpoilerState;
    user_progress: string | null;
    next_episode: string | null;
    last_aired: string | null;
  }>;
}

/**
 * Fetch TV watchlist context for a user.
 * Reads from local DB only — no external API calls.
 */
export async function getTvContext(
  supabase: SupabaseClient,
  userId: string,
): Promise<TvContext | null> {
  const { data: watchlist } = await supabase
    .from("user_watchlist")
    .select(
      "tvmaze_show_id, show_name, show_status, network, genres, current_season, current_episode, spoiler_level, spoiler_state",
    )
    .eq("user_id", userId)
    .eq("is_active", true);

  if (!watchlist || watchlist.length === 0) return null;

  // Fetch episode caches for all watched shows
  const showIds = watchlist.map((w: WatchlistShow) => w.tvmaze_show_id);
  const { data: caches } = await supabase
    .from("show_episodes_cache")
    .select("tvmaze_show_id, next_episode_date, last_episode_date, episodes_json")
    .in("tvmaze_show_id", showIds);

  const cacheMap = new Map<number, EpisodeCache>();
  if (caches) {
    for (const c of caches as EpisodeCache[]) {
      cacheMap.set(c.tvmaze_show_id, c);
    }
  }

  const today = new Date().toISOString().split("T")[0];

  const shows = watchlist.map((w: WatchlistShow) => {
    const cache = cacheMap.get(w.tvmaze_show_id);

    let nextEpisode: string | null = null;
    let lastAired: string | null = null;

    if (cache) {
      // Find next upcoming episode
      if (cache.next_episode_date && cache.episodes_json) {
        const nextEp = cache.episodes_json.find(
          (ep) => ep.airdate && ep.airdate >= today,
        );
        if (nextEp) {
          const daysUntil = daysBetween(today, nextEp.airdate);
          const when =
            daysUntil === 0
              ? "today"
              : daysUntil === 1
                ? "tomorrow"
                : `in ${daysUntil} days`;
          nextEpisode = `S${nextEp.season}E${nextEp.number} "${nextEp.name}" airs ${when}`;
        }
      }

      // Find most recently aired episode
      if (cache.episodes_json) {
        const aired = cache.episodes_json.filter(
          (ep) => ep.airdate && ep.airdate <= today,
        );
        if (aired.length > 0) {
          const latest = aired[aired.length - 1];
          const daysAgo = daysBetween(latest.airdate, today);
          if (daysAgo <= 3) {
            lastAired = `S${latest.season}E${latest.number} "${latest.name}" aired ${daysAgo === 0 ? "today" : daysAgo === 1 ? "yesterday" : `${daysAgo} days ago`}`;
          }
        }
      }
    }

    let userProgress: string | null = null;
    if (w.current_season && w.current_episode) {
      userProgress = `S${w.current_season}E${w.current_episode}`;
    } else if (w.current_season) {
      userProgress = `Season ${w.current_season}`;
    }

    return {
      name: w.show_name,
      status: w.show_status,
      network: w.network,
      genres: w.genres,
      spoiler_level: w.spoiler_level,
      spoiler_state: (w.spoiler_state as SpoilerState) ?? "released",
      user_progress: userProgress,
      next_episode: nextEpisode,
      last_aired: lastAired,
    };
  });

  return { shows };
}

/**
 * Format TV context into natural language for Claude prompt.
 */
export function formatTvForPrompt(ctx: TvContext): string {
  if (ctx.shows.length === 0) return "";

  const lines: string[] = [];

  for (const show of ctx.shows) {
    let line = `${show.name}`;
    if (show.network) line += ` (${show.network})`;
    line += ` — ${show.status}`;
    if (show.user_progress) line += `, user at ${show.user_progress}`;
    line += `, spoilers: ${show.spoiler_level}`;
    lines.push(line);

    if (show.next_episode) {
      lines.push(`  → ${show.next_episode}`);
    }
    if (show.last_aired) {
      lines.push(`  → ${show.last_aired}`);
    }

    // Spoiler state machine instructions (critical for trust)
    lines.push(`  ⚠ ${formatSpoilerForPrompt(show.name, show.spoiler_state)}`);
  }

  return lines.join("\n");
}

function daysBetween(dateA: string, dateB: string): number {
  const a = new Date(dateA).getTime();
  const b = new Date(dateB).getTime();
  return Math.round(Math.abs(b - a) / (1000 * 60 * 60 * 24));
}
