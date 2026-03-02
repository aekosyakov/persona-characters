// supabase/functions/_shared/user_context.ts
// Builds user-world context (music, etc.) for system prompt injection.
// Reads from user_integrations table. Returns empty string if nothing connected.

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

/** How old synced_at can be before we downgrade to past tense */
const STALE_THRESHOLD_MS = 2 * 60 * 60 * 1000; // 2 hours

interface NowPlaying {
  title: string;
  artist: string;
  album?: string;
}

interface RecentTrack {
  title: string;
  artist: string;
  played_at?: string;
}

interface MusicContextData {
  now_playing?: NowPlaying;
  recent_tracks?: RecentTrack[];
  top_artists?: string[];
  is_playing?: boolean;
  synced_at?: string;
}

interface IntegrationRow {
  integration_type: string;
  context_data: Record<string, unknown>;
  updated_at: string;
}

/**
 * Build a natural language context block from the user's connected integrations.
 * Returns empty string if no integrations are enabled or no context available.
 */
export async function buildUserContext(
  supabase: SupabaseClient,
  userId: string,
): Promise<string> {
  const { data: integrations, error } = await supabase
    .from("user_integrations")
    .select("integration_type, context_data, updated_at")
    .eq("user_id", userId)
    .eq("enabled", true);

  if (error || !integrations || integrations.length === 0) {
    return "";
  }

  const parts: string[] = [];

  for (const row of integrations as IntegrationRow[]) {
    const snippet = formatIntegration(row);
    if (snippet) {
      parts.push(snippet);
    }
  }

  if (parts.length === 0) {
    return "";
  }

  return (
    "[User's World:\n" +
    parts.join("\n") +
    "\nYou can see what the user is listening to right now. If they mention their music, ask about the song, or say anything about what's playing — you KNOW the track and artist, respond about it specifically. When unprompted, you may naturally bring it up if relevant, but don't shoehorn it in.]\n\n" +
    "## Sharing Music — IMPORTANT\n" +
    "When recommending songs, sharing a playlist, or suggesting a track, wrap each song in a tag: {{track:Song Title - Artist}}\n" +
    "Example: {{track:Alors on danse - Stromae}}\n" +
    "The app will automatically turn these into clickable Apple Music links. Keep playlists to 5-8 songs, one per line."
  );
}

/** Dispatch to the right formatter by integration type */
function formatIntegration(row: IntegrationRow): string | null {
  switch (row.integration_type) {
    case "apple_music":
    case "spotify":
      return formatMusicContext(row.context_data as unknown as MusicContextData);
    // Future: case "calendar": return formatCalendarContext(row.context_data);
    // Future: case "health": return formatHealthContext(row.context_data);
    default:
      return null;
  }
}

/** Format music context into a natural language snippet */
function formatMusicContext(data: MusicContextData): string | null {
  const parts: string[] = [];
  const syncedAt = data.synced_at ? new Date(data.synced_at).getTime() : 0;
  const isStale = Date.now() - syncedAt > STALE_THRESHOLD_MS;

  // Now playing
  if (data.now_playing?.title && data.now_playing?.artist) {
    const track = `"${data.now_playing.title}" by ${data.now_playing.artist}`;
    if (isStale) {
      parts.push(`Was recently listening to ${track}.`);
    } else if (data.is_playing) {
      parts.push(`Currently listening to ${track}.`);
    } else {
      parts.push(`Has ${track} paused right now — if they mention "this song" or music, they mean THIS track.`);
    }
  }

  // Recent tracks — summarize by artist frequency
  if (data.recent_tracks && data.recent_tracks.length > 0) {
    const artistCounts = new Map<string, number>();
    for (const t of data.recent_tracks) {
      if (t.artist) {
        artistCounts.set(t.artist, (artistCounts.get(t.artist) ?? 0) + 1);
      }
    }
    const sorted = [...artistCounts.entries()].sort((a, b) => b[1] - a[1]);
    const topRecent = sorted.slice(0, 3).map(([artist]) => artist);
    if (topRecent.length > 0) {
      parts.push(`Recently played a lot of ${topRecent.join(", ")}.`);
    }
  }

  // Top artists (longer-term taste)
  if (data.top_artists && data.top_artists.length > 0) {
    const top = data.top_artists.slice(0, 4);
    parts.push(`Favorite artists include ${top.join(", ")}.`);
  }

  if (parts.length === 0) {
    return null;
  }

  return "Music: " + parts.join(" ");
}
