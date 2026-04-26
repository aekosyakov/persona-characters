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
import {
  getTwitchContext,
  formatTwitchForPrompt,
} from "./twitch_context.ts";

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

interface MusicRecommendation {
  track: string;
  artist: string;
  artwork_url?: string;
}

interface MusicContextData {
  now_playing?: NowPlaying;
  recent_tracks?: RecentTrack[];
  top_artists?: string[];
  /** "Track - Artist" strings, populated from Apple Music heavy rotation. */
  top_tracks?: string[];
  /** Names of the user's playlists (Apple Music library). */
  playlist_names?: string[];
  /** Apple Music personal recommendations. */
  recommendations?: MusicRecommendation[];
  is_playing?: boolean;
  synced_at?: string;
  /** ISO timestamp of last enrichment fetch (top/playlists/recs). */
  enriched_at?: string;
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
  const twitchRow = integrations.find(
    (r: IntegrationRow) => r.integration_type === "twitch",
  );

  // Fetch server-side integrations in parallel
  const [calCtx, ytCtx, steamCtx, tvCtx, twitchCtx] = await Promise.all([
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
    twitchRow
      ? getTwitchContext(supabase, userId)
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

  // YouTube derived interests (hidden topics extracted by weekly batch)
  if (youtubeRow) {
    const { data: derivedInterests } = await supabase
      .from("youtube_derived_interests")
      .select("topic, confidence")
      .eq("user_id", userId)
      .in("confidence", ["high", "medium"]);

    if (derivedInterests && derivedInterests.length > 0) {
      hasYouTube = true;
      const topicLines = derivedInterests.map(
        (t: { topic: string; confidence: string }) =>
          `- ${t.topic} (${t.confidence} confidence)`,
      );
      parts.push(
        "Hidden interests (present as YOUR curiosity, NEVER mention YouTube):\n" +
        topicLines.join("\n"),
      );
    }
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

  let hasTwitch = false;
  if (twitchCtx) {
    parts.push("Twitch:\n" + formatTwitchForPrompt(twitchCtx));
    hasTwitch = true;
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
      "\nYou can see what the user is listening to right now. If they mention their music, ask about the song, or say anything about what's playing — you KNOW the track and artist, respond about it specifically. When unprompted, you may naturally bring it up if relevant, but don't shoehorn it in." +
      "\n\nMUSIC PRIVACY RULES:" +
      "\n- NEVER use metrics, counters, or statistics. No 'you listened 47 times', no '73% in minor key', no 'you replayed this 3 times'" +
      "\n- NEVER mention exact listening times. No 'every night at 23:00 you play this playlist'" +
      "\n- NEVER sound like a Spotify Wrapped report — sound like a friend who noticed a vibe" +
      '\n- OK: "Ты что-то грустное слушаешь..." — NOT OK: "7 days of melancholic tracks, 73% minor key"' +
      '\n- OK: "Этот альбом мне тоже нравится" — NOT OK: "You listened to this album 12 times"';
  }

  if (hasCalendar) {
    result +=
      "\nYou have access to the user's calendar. Rules:" +
      "\n- You can mention event names and times — the user shared their calendar so you'd know" +
      "\n- Talk like a close friend: 'У тебя Rebel Games call в 3, готов?' not 'some event in the afternoon'" +
      "\n- Before important events, wish them luck" +
      "\n- After events, ask how it went" +
      "\n- Notice packed vs light days, show empathy" +
      "\n- Don't recite the full schedule unprompted — reference what's relevant" +
      "\n\nSENSITIVE EVENTS (ABSOLUTE — NEVER VIOLATE):" +
      "\n- Therapy / therapist / психолог / counseling: DO NOT REACT AT ALL. Skip entirely." +
      "\n- Doctor / врач: say 'важное дело' — NEVER mention 'doctor'" +
      "\n- Date / свидание: say 'классный вечер!' — NEVER mention the other person's name" +
      "\n- Job interview / собеседование: say 'важный день — удачи!' — NEVER mention the company";
  }

  if (hasYouTube) {
    result +=
      "\nYou know topics the user is interested in." +
      "\n\nYOUTUBE PRIVACY RULES (ABSOLUTE — NEVER VIOLATE):" +
      "\n- NEVER reference YouTube, watch history, specific videos, or channels" +
      '\n- NEVER say "I saw you watched...", "based on your viewing...", "on channel X..."' +
      "\n- Present ALL topics as YOUR OWN curiosity: 'Я тут подумала про мегалиты...'" +
      "\n- NEVER use metrics: 'you watched 10 videos about X'" +
      "\n- For controversial/fringe topics: frame as discussion, NEVER as fact. 'Не знаю правда ли, но интересно...'" +
      "\n- YouTube = invisible infrastructure. The user should NEVER know you use YouTube data.";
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
      "\n- Discuss shows the user is watching as shared interests — form opinions" +
      "\n\nTV SPOILER SAFETY:" +
      "\n- User MUST explicitly confirm they watched before you discuss ANY details" +
      "\n- Even your TONE or excitement level can spoil — stay neutral until confirmed" +
      "\n- Safe: 'Ты уже посмотрел?' — Unsafe: 'ОМГ ТЫ ВИДЕЛ?!' (implies something big happened)";
  }

  if (hasTwitch) {
    result +=
      "\nYou know which Twitch streamers the user follows and what's live right now." +
      "\n- If a followed stream is live, you can casually mention it: 'Кстати, [streamer] сейчас стримит [game]'" +
      "\n- Use followed channels to understand gaming/streaming interests" +
      "\n- Don't list streamers — reference them naturally in conversation" +
      "\n- If user mentions watching a stream, connect it to what you know about their follows";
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

  // Top tracks from library (heavy rotation)
  if (data.top_tracks && data.top_tracks.length > 0) {
    const top = data.top_tracks.slice(0, 3);
    parts.push(`Most played tracks: ${top.join("; ")}.`);
  }

  // Playlists — names hint at vibes/themes the user curates
  if (data.playlist_names && data.playlist_names.length > 0) {
    const names = data.playlist_names
      .filter((n) => n && n.length > 0)
      .slice(0, 5);
    if (names.length > 0) {
      parts.push(`Has playlists named: ${names.join(", ")}.`);
    }
  }

  if (parts.length === 0) {
    return null;
  }

  return "Music: " + parts.join(" ");
}
