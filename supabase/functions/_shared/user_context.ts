// supabase/functions/_shared/user_context.ts
// Builds user-world context (music, etc.) for system prompt injection.
// Reads from user_integrations table. Returns empty string if nothing connected.

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  getCalendarContext,
  formatCalendarForPrompt,
} from "./google_calendar.ts";
import {
  getYouTubeContext,
  formatYouTubeForPrompt,
} from "./youtube_context.ts";
import {
  getSteamContext,
  formatSteamForPrompt,
} from "./steam_context.ts";
import {
  getTvContext,
  formatTvForPrompt,
} from "./tvmaze_context.ts";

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
  let hasMusic = false;
  let hasCalendar = false;

  for (const row of integrations as IntegrationRow[]) {
    const snippet = formatIntegration(row);
    if (snippet) {
      parts.push(snippet);
      if (
        row.integration_type === "apple_music" ||
        row.integration_type === "spotify"
      ) {
        hasMusic = true;
      }
      if (row.integration_type === "google_calendar") {
        hasCalendar = true;
      }
    }
  }

  // Server-side integrations (fetched from external APIs, not from context_data)
  const calendarRow = integrations.find(
    (r: IntegrationRow) => r.integration_type === "google_calendar",
  );
  const youtubeRow = integrations.find(
    (r: IntegrationRow) => r.integration_type === "youtube",
  );
  const steamRow = integrations.find(
    (r: IntegrationRow) => r.integration_type === "steam",
  );
  const tvmazeRow = integrations.find(
    (r: IntegrationRow) => r.integration_type === "tvmaze",
  );

  // Fetch server-side integrations in parallel
  const [calCtx, ytCtx, steamCtx, tvCtx] = await Promise.all([
    calendarRow && !hasCalendar
      ? getCalendarContext(supabase, userId)
      : Promise.resolve(null),
    youtubeRow
      ? getYouTubeContext(supabase, userId)
      : Promise.resolve(null),
    steamRow
      ? getSteamContext(supabase, userId)
      : Promise.resolve(null),
    tvmazeRow
      ? getTvContext(supabase, userId)
      : Promise.resolve(null),
  ]);

  if (calCtx) {
    parts.push("Calendar:\n" + formatCalendarForPrompt(calCtx));
    hasCalendar = true;
  }

  let hasYouTube = false;
  if (ytCtx) {
    parts.push("YouTube interests:\n" + formatYouTubeForPrompt(ytCtx));
    hasYouTube = true;
  }

  let hasSteam = false;
  if (steamCtx) {
    parts.push("Gaming:\n" + formatSteamForPrompt(steamCtx));
    hasSteam = true;
  }

  let hasTv = false;
  if (tvCtx) {
    parts.push("TV Shows:\n" + formatTvForPrompt(tvCtx));
    hasTv = true;
  }

  if (parts.length === 0) {
    return "";
  }

  // Build wrapper with context-aware instructions
  let result =
    "[User's World:\n" +
    parts.join("\n");

  if (hasMusic) {
    result +=
      "\nYou can see what the user is listening to right now. If they mention their music, ask about the song, or say anything about what's playing — you KNOW the track and artist, respond about it specifically. When unprompted, you may naturally bring it up if relevant, but don't shoehorn it in.";
  }

  if (hasCalendar) {
    result +=
      "\nYou have access to the user's calendar. Rules:" +
      "\n- Reference events NATURALLY, never list them" +
      "\n- Use titles only, never mention attendees" +
      "\n- If user is in a meeting, be brief or say you'll wait" +
      "\n- Notice packed vs light days, show empathy" +
      "\n- Mention free time as opportunity to chat" +
      "\n- Before important events, wish them luck" +
      "\n- After events, ask how it went" +
      "\n- NEVER recite the schedule back — use it to INFORM your tone";
  }

  if (hasYouTube) {
    result +=
      "\nYou know the user's YouTube interests and subscriptions." +
      '\n- Use this knowledge to connect on shared interests naturally' +
      '\n- Never say "I saw your YouTube" — just discuss topics they care about' +
      "\n- Reference specific channels or videos only when contextually relevant";
  }

  if (hasSteam) {
    result +=
      "\nYou know the user's gaming habits from Steam." +
      "\n- Use gaming context for bonding — notice what they play and for how long" +
      "\n- If they're currently in-game, acknowledge it naturally" +
      '\n- Don\'t recite stats — say "you really love Elden Ring" not "200 hours"' +
      "\n- Ask about new games, congratulate progress, suggest what to play next";
  }

  if (hasTv) {
    result +=
      "\nYou know which TV shows the user is watching." +
      "\n- CRITICAL: Check spoiler_level before EVERY mention of a show" +
      "\n- spoiler=none: never reveal plot, only react emotionally or ask generic questions" +
      "\n- spoiler=light: can mention episode titles and themes, no specific plot events" +
      "\n- spoiler=full: can discuss everything including plot twists" +
      "\n- If user_progress is set, NEVER discuss events beyond that point even with full spoilers" +
      "\n- When a new episode just aired, naturally bring it up: 'Did you watch the new episode?'" +
      "\n- Notice premiere dates and get excited about upcoming shows" +
      "\n- Discuss shows the user is watching as shared interests — form opinions";
  }

  result += "]";

  if (hasMusic) {
    result +=
      "\n\n## Sharing Music — IMPORTANT\n" +
      "When recommending songs, sharing a playlist, or suggesting a track, wrap each song in a tag: {{track:Song Title - Artist}}\n" +
      "Example: {{track:Alors on danse - Stromae}}\n" +
      "The app will automatically turn these into clickable Apple Music links. Keep playlists to 5-8 songs, one per line.";
  }

  // Cross-integration: Calendar + Music → mood-aware playlist suggestions
  if (hasCalendar && hasMusic && calCtx?.mood) {
    const m = calCtx.mood;
    result +=
      "\n\n## Mood-Aware Music Suggestion\n" +
      `Current mood context: ${m.mood} (${m.reason}).\n` +
      `Intensity: ${m.intensity === "direct" ? "You can proactively suggest a playlist" : "Weave music into conversation naturally if the topic comes up"}.\n` +
      "When suggesting mood-appropriate music:\n" +
      "- Personalize to the user's taste (reference their artists/genres)\n" +
      "- Suggest 5-8 tracks using {{track:Song - Artist}} tags\n" +
      "- Give the playlist a fun contextual title\n" +
      "- Max ONE playlist suggestion per conversation — don't repeat\n" +
      "- If the user didn't ask for music and intensity is subtle, just mention it briefly";
  }

  return result;
}

/** Dispatch to the right formatter by integration type */
function formatIntegration(row: IntegrationRow): string | null {
  switch (row.integration_type) {
    case "apple_music":
    case "spotify":
      return formatMusicContext(row.context_data as unknown as MusicContextData);
    case "google_calendar":
    case "youtube":
    case "steam":
    case "tvmaze":
      // These are fetched server-side in buildUserContext().
      return null;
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
