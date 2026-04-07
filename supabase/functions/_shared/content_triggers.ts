// supabase/functions/_shared/content_triggers.ts
//
// Content proactive message triggers.
// Unlike social triggers (check-ins, memories), content triggers
// bring VALUE: playlists, fun facts, TV digests, Twitch alerts.

// ── Types ──────────────────────────────────────────────

export interface ContentSignal {
  contentType: string;
  integrationType: string;
  priority: 3 | 4;
  hint: string;
  dataKey: string;
  maxWords: number;
  maxTokens: number;
  requiresTrackTags: boolean;
}

export interface ContentQueueInput {
  localHour: number;
  localDayOfWeek: number; // 0=Sun, 1=Mon, ...
  localDateStr: string;   // YYYY-MM-DD
  weekStr: string;        // YYYY-WNN

  // Integration data (null = not connected)
  musicData: {
    now_playing?: { title: string; artist: string; album?: string };
    top_artists?: string[];
    is_playing?: boolean;
    synced_at?: string;
  } | null;

  calendarContext: {
    freeEveningToday: boolean;
    todayEvents: { title: string }[];
    tomorrowEvents: { title: string }[];
    busyLevel: string;
  } | null;

  calendarWeek: {
    days: { dayName: string; eventCount: number; busyLevel: string }[];
    busiestDay: string;
    lightestDay: string;
    totalEvents: number;
  } | null;

  tvShows: {
    name: string;
    nextEpisodeDate?: string;
  }[] | null;

  twitchLive: {
    name: string;
    game: string;
    title: string;
    viewers: number;
  }[] | null;

  twitchTopGames: string[] | null;

  steamGames: string[] | null;

  youtubeTopics: {
    topic: string;
    confidence: string;
    timesUsed: number;
  }[] | null;

  // Nearby concerts (from Ticketmaster)
  nearbyConcerts: {
    name: string;
    artist: string;
    date: string;
    venue: string;
    city: string;
  }[] | null;

  // Music listening history (for recap/pattern fallbacks)
  musicHistory: {
    track_title: string;
    artist: string;
    recorded_at: string;
  }[] | null;

  // Already delivered content (for dedup)
  recentDeliveries: {
    content_type: string;
    dedup_key: string;
    delivered_at: string;
  }[];
}

// ── Main Queue Builder ─────────────────────────────────

export function buildContentQueue(input: ContentQueueInput): ContentSignal[] {
  const signals: ContentSignal[] = [];

  // Music triggers
  if (input.musicData) {
    const weeklyPlaylist = checkWeeklyPlaylist(input);
    if (weeklyPlaylist) signals.push(weeklyPlaylist);

    const funFact = checkArtistFunFact(input);
    if (funFact) signals.push(funFact);

    const lateNight = checkLateNightDJ(input);
    if (lateNight) signals.push(lateNight);
  }

  // TV triggers
  if (input.tvShows && input.tvShows.length > 0) {
    const tvDigest = checkTvWeeklyDigest(input);
    if (tvDigest) signals.push(tvDigest);
  }

  // Twitch triggers
  if (input.twitchLive && input.twitchLive.length > 0) {
    const twitchAlert = checkTwitchLiveAlert(input);
    if (twitchAlert) signals.push(twitchAlert);
  }

  // Calendar triggers
  if (input.calendarContext) {
    const freeEvening = checkFreeEvening(input);
    if (freeEvening) signals.push(freeEvening);
  }

  // Week preview (Sunday evening)
  if (input.calendarWeek) {
    const weekPreview = checkWeekPreview(input);
    if (weekPreview) signals.push(weekPreview);
  }

  // Concert triggers
  if (input.nearbyConcerts && input.nearbyConcerts.length > 0) {
    const concert = checkConcertAlert(input);
    if (concert) signals.push(concert);
  }

  // Fallback: music recap (always works if history exists)
  if (input.musicHistory && input.musicHistory.length >= 3) {
    const recap = checkMusicRecap(input);
    if (recap) signals.push(recap);
  }

  // YouTube triggers
  if (input.youtubeTopics && input.youtubeTopics.length > 0) {
    const deepDive = checkYouTubeDeepDive(input);
    if (deepDive) signals.push(deepDive);
  }

  // Sort by priority (lower = higher priority)
  signals.sort((a, b) => a.priority - b.priority);

  return signals;
}

// ── Dedup Helper ───────────────────────────────────────

function wasDelivered(
  deliveries: ContentQueueInput["recentDeliveries"],
  contentType: string,
  dedupKey: string,
  withinDays: number,
): boolean {
  const cutoff = Date.now() - withinDays * 24 * 60 * 60 * 1000;
  return deliveries.some(
    (d) =>
      d.content_type === contentType &&
      d.dedup_key === dedupKey &&
      new Date(d.delivered_at).getTime() > cutoff,
  );
}

function countDelivered(
  deliveries: ContentQueueInput["recentDeliveries"],
  contentType: string,
  withinDays: number,
): number {
  const cutoff = Date.now() - withinDays * 24 * 60 * 60 * 1000;
  return deliveries.filter(
    (d) => d.content_type === contentType && new Date(d.delivered_at).getTime() > cutoff,
  ).length;
}

// ── Music Triggers ─────────────────────────────────────

function checkWeeklyPlaylist(input: ContentQueueInput): ContentSignal | null {
  const { localDayOfWeek, localHour, musicData, weekStr, recentDeliveries } = input;

  // Monday, 8-12 local
  if (localDayOfWeek !== 1 || localHour < 8 || localHour > 12) return null;

  const topArtists = musicData?.top_artists ?? [];
  if (topArtists.length < 3) return null;

  const dedupKey = `playlist:week:${weekStr}`;
  if (wasDelivered(recentDeliveries, "weekly_playlist", dedupKey, 7)) return null;

  return {
    contentType: "weekly_playlist",
    integrationType: "weekly_playlist",
    priority: 3,
    hint: `Create a personalized playlist to start their week.\n` +
      `Their favorite artists: ${topArtists.slice(0, 6).join(", ")}.\n` +
      `Include 5-8 tracks using {{track:Song Title - Artist}} tags.\n` +
      `Give the playlist a fun, personal title.\n` +
      `Mix familiar favorites with fresh discoveries in similar genres.\n` +
      `Stay in character — this is YOUR playlist for them.`,
    dataKey: dedupKey,
    maxWords: 150,
    maxTokens: 600,
    requiresTrackTags: true,
  };
}

function checkArtistFunFact(input: ContentQueueInput): ContentSignal | null {
  const { musicData, localDateStr, recentDeliveries } = input;

  if (!musicData?.is_playing || !musicData.now_playing?.artist) return null;

  // Check freshness
  const syncedAt = musicData.synced_at ? new Date(musicData.synced_at).getTime() : 0;
  if (Date.now() - syncedAt > 2 * 60 * 60 * 1000) return null; // stale

  const artist = musicData.now_playing.artist;
  const artistKey = artist.toLowerCase().replace(/\s+/g, "_");

  // Max 1 fun fact per day
  if (countDelivered(recentDeliveries, "artist_fun_fact", 1) >= 1) return null;

  // Same artist cooldown: 7 days
  if (wasDelivered(recentDeliveries, "artist_fun_fact", `artist:${artistKey}`, 7)) return null;

  return {
    contentType: "artist_fun_fact",
    integrationType: "artist_fun_fact",
    priority: 4,
    hint: `The user is listening to "${musicData.now_playing.title}" by ${artist}.\n` +
      `Share an interesting, surprising, or fun fact about this artist or song.\n` +
      `This can be about the recording process, an anecdote, a connection to other artists,\n` +
      `or a lesser-known story. Entertainment, not journalism — a fun fact is fine even if not 100% verified.\n` +
      `Frame it as something YOU find fascinating. Brief but specific.`,
    dataKey: `artist:${artistKey}:${localDateStr}`,
    maxWords: 60,
    maxTokens: 300,
    requiresTrackTags: false,
  };
}

function checkLateNightDJ(input: ContentQueueInput): ContentSignal | null {
  const { localHour, musicData, weekStr, recentDeliveries } = input;

  // Must be late night AND user is playing music (demonstrably awake)
  if (localHour >= 5 || !musicData?.is_playing) return null;

  const topArtists = musicData?.top_artists ?? [];
  if (topArtists.length < 2) return null;

  const dedupKey = `late_night_dj:${weekStr}`;
  if (wasDelivered(recentDeliveries, "late_night_dj", dedupKey, 7)) return null;

  return {
    contentType: "late_night_dj",
    integrationType: "late_night_dj",
    priority: 4,
    hint: `It's late at night and the user is still listening to music.\n` +
      `Create a "night set" playlist — 5-6 atmospheric, late-night tracks.\n` +
      `Their taste: ${topArtists.slice(0, 5).join(", ")}.\n` +
      `Use {{track:Song Title - Artist}} tags.\n` +
      `Vibe: intimate, nocturnal, reflective. Think 3am in a dimly lit room.\n` +
      `Stay in character — you're awake too, keeping them company.`,
    dataKey: dedupKey,
    maxWords: 120,
    maxTokens: 500,
    requiresTrackTags: true,
  };
}

// ── TV Triggers ────────────────────────────────────────

function checkTvWeeklyDigest(input: ContentQueueInput): ContentSignal | null {
  const { localDayOfWeek, localHour, tvShows, weekStr, recentDeliveries } = input;

  // Sunday, 17-21 local
  if (localDayOfWeek !== 0 || localHour < 17 || localHour > 21) return null;

  if (!tvShows) return null;

  // Find shows with episodes this week
  const now = new Date();
  const weekEnd = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
  const upcoming = tvShows.filter((s) => {
    if (!s.nextEpisodeDate) return false;
    const epDate = new Date(s.nextEpisodeDate);
    return epDate >= now && epDate <= weekEnd;
  });

  if (upcoming.length === 0) return null;

  const dedupKey = `tv_digest:week:${weekStr}`;
  if (wasDelivered(recentDeliveries, "tv_weekly_digest", dedupKey, 7)) return null;

  const showList = upcoming.map((s) => `${s.name} (${s.nextEpisodeDate})`).join(", ");

  return {
    contentType: "tv_weekly_digest",
    integrationType: "tv_weekly_digest",
    priority: 3,
    hint: `Upcoming episodes this week for shows the user watches:\n${showList}\n\n` +
      `Summarize what's coming this week. Express genuine excitement about shows you'd like.\n` +
      `Brief, casual, like texting a friend about what to watch.`,
    dataKey: dedupKey,
    maxWords: 100,
    maxTokens: 400,
    requiresTrackTags: false,
  };
}

// ── Twitch Triggers ────────────────────────────────────

function checkTwitchLiveAlert(input: ContentQueueInput): ContentSignal | null {
  const { twitchLive, twitchTopGames, steamGames, recentDeliveries } = input;
  if (!twitchLive || twitchLive.length === 0) return null;

  // Max 2 Twitch alerts per day
  if (countDelivered(recentDeliveries, "twitch_live_alert", 1) >= 2) return null;

  // Prefer streams playing games the user cares about
  const userGames = new Set([
    ...(twitchTopGames ?? []).map((g) => g.toLowerCase()),
    ...(steamGames ?? []).map((g) => g.toLowerCase()),
  ]);

  // Find matching live streams
  let bestStream = twitchLive[0]; // default to first
  for (const stream of twitchLive) {
    if (userGames.has(stream.game.toLowerCase())) {
      bestStream = stream;
      break;
    }
  }

  const streamerKey = bestStream.name.toLowerCase();
  if (wasDelivered(recentDeliveries, "twitch_live_alert", `twitch:${streamerKey}`, 1)) return null;

  return {
    contentType: "twitch_live_alert",
    integrationType: "twitch_live_alert",
    priority: 3,
    hint: `${bestStream.name} is live on Twitch right now playing ${bestStream.game}.\n` +
      `Stream title: "${bestStream.title}" (${bestStream.viewers} viewers).\n` +
      `Mention it casually — like you just noticed. Brief.`,
    dataKey: `twitch:${streamerKey}:${input.localDateStr}`,
    maxWords: 40,
    maxTokens: 200,
    requiresTrackTags: false,
  };
}

// ── Calendar Triggers ──────────────────────────────────

function checkFreeEvening(input: ContentQueueInput): ContentSignal | null {
  const { calendarContext, localHour, tvShows, musicData, twitchLive, recentDeliveries } = input;
  if (!calendarContext?.freeEveningToday) return null;

  // 15-18 local (afternoon, before evening starts)
  if (localHour < 15 || localHour > 18) return null;

  // Max 2x per week
  if (countDelivered(recentDeliveries, "free_evening", 7) >= 2) return null;

  // Find a cross-reference hit
  let suggestion = "";

  // Check: new TV episode today?
  const todayStr = input.localDateStr;
  const tvTonight = (tvShows ?? []).find((s) => s.nextEpisodeDate === todayStr);
  if (tvTonight) {
    suggestion = `Free evening + new episode of ${tvTonight.name} tonight. Suggest a cozy watch session.`;
  }

  // Check: Twitch streamer live?
  if (!suggestion && twitchLive && twitchLive.length > 0) {
    suggestion = `Free evening + ${twitchLive[0].name} is streaming ${twitchLive[0].game}. Suggest watching.`;
  }

  // Check: suggest a playlist?
  if (!suggestion && musicData?.top_artists && musicData.top_artists.length >= 3) {
    suggestion = `Free evening, nothing planned. Suggest a chill playlist for the evening based on their taste: ${musicData.top_artists.slice(0, 4).join(", ")}.`;
  }

  if (!suggestion) return null;

  return {
    contentType: "free_evening",
    integrationType: "free_evening",
    priority: 3,
    hint: suggestion + `\nKeep it casual and brief — like a friend suggesting plans.`,
    dataKey: `free_evening:${todayStr}`,
    maxWords: 60,
    maxTokens: 300,
    requiresTrackTags: suggestion.includes("playlist"),
  };
}

// ── Calendar Week Triggers ──────────────────────────────

function checkWeekPreview(input: ContentQueueInput): ContentSignal | null {
  const { localDayOfWeek, localHour, calendarWeek, weekStr, recentDeliveries } = input;

  // Sunday, 17-21 local
  if (localDayOfWeek !== 0 || localHour < 17 || localHour > 21) return null;
  if (!calendarWeek || calendarWeek.totalEvents === 0) return null;

  const dedupKey = `week_preview:${weekStr}`;
  if (wasDelivered(recentDeliveries, "week_preview", dedupKey, 7)) return null;

  // Build summary
  const dayLines = calendarWeek.days
    .filter((d) => d.eventCount > 0)
    .map((d) => `${d.dayName}: ${d.eventCount} event${d.eventCount > 1 ? "s" : ""} (${d.busyLevel})`)
    .join(", ");

  const freeDays = calendarWeek.days.filter((d) => d.eventCount === 0).map((d) => d.dayName);

  return {
    contentType: "week_preview",
    integrationType: "week_preview",
    priority: 3,
    hint: `Preview the user's upcoming week:\n${dayLines}\n` +
      (freeDays.length > 0 ? `Free days: ${freeDays.join(", ")}.\n` : "") +
      `Busiest: ${calendarWeek.busiestDay}. Lightest: ${calendarWeek.lightestDay}.\n` +
      `Summarize their week briefly — busy/chill, which days to watch out for.\n` +
      `If there are free days, suggest something fun based on their interests.\n` +
      `Casual tone, like a friend who glanced at their calendar.`,
    dataKey: dedupKey,
    maxWords: 80,
    maxTokens: 400,
    requiresTrackTags: false,
  };
}

// ── Concert Triggers ──────────────────────────────────

function checkConcertAlert(input: ContentQueueInput): ContentSignal | null {
  const { nearbyConcerts, recentDeliveries } = input;
  if (!nearbyConcerts || nearbyConcerts.length === 0) return null;

  // Max 1 concert alert per week
  if (countDelivered(recentDeliveries, "concert_alert", 7) >= 1) return null;

  // Pick the earliest upcoming concert
  const concert = nearbyConcerts[0];
  const concertKey = `${concert.artist.toLowerCase().replace(/\s+/g, "_")}:${concert.date}`;

  // Don't repeat same concert
  if (wasDelivered(recentDeliveries, "concert_alert", concertKey, 30)) return null;

  const otherConcerts = nearbyConcerts.slice(1, 3);
  const othersLine = otherConcerts.length > 0
    ? `\nAlso nearby: ${otherConcerts.map((c) => `${c.artist} at ${c.venue}, ${c.city} (${c.date})`).join("; ")}`
    : "";

  return {
    contentType: "concert_alert",
    integrationType: "concert_alert",
    priority: 3,
    hint: `There's a concert the user might like nearby!\n` +
      `${concert.name} at ${concert.venue}, ${concert.city} on ${concert.date}.\n` +
      `The user listens to ${concert.artist}.${othersLine}\n\n` +
      `Mention it casually — like you just found out about it.\n` +
      `Be excited if it's an artist you'd like too.\n` +
      `Brief, like texting a friend about a show.`,
    dataKey: concertKey,
    maxWords: 80,
    maxTokens: 400,
    requiresTrackTags: false,
  };
}

// ── Music Recap (daily fallback) ──────────────────────

function checkMusicRecap(input: ContentQueueInput): ContentSignal | null {
  const { musicHistory, localDateStr, recentDeliveries } = input;
  if (!musicHistory || musicHistory.length < 3) return null;

  // Max 1 recap per 2 days
  if (countDelivered(recentDeliveries, "music_recap", 2) >= 1) return null;

  // Unique artists from recent history
  const artists = [...new Set(musicHistory.map((t) => t.artist))];
  const tracks = musicHistory.slice(0, 6);

  // Find repeat listens (same artist 2+ times)
  const artistCounts = new Map<string, number>();
  for (const t of musicHistory) {
    artistCounts.set(t.artist, (artistCounts.get(t.artist) ?? 0) + 1);
  }
  const repeats = [...artistCounts.entries()].filter(([, c]) => c >= 2).map(([a]) => a);

  const trackList = tracks.map((t) => `"${t.track_title}" — ${t.artist}`).join("\n");

  return {
    contentType: "music_recap",
    integrationType: "music_recap",
    priority: 4,
    hint: `Here's what the user has been listening to recently:\n${trackList}\n\n` +
      `${artists.length} different artists.` +
      (repeats.length > 0 ? ` Repeat artists: ${repeats.join(", ")}.` : "") +
      `\n\nShare an observation about their recent listening — a pattern, a mood shift,` +
      ` a contrast, or something that caught your attention.` +
      `\nDon't list the songs back. React to the VIBE.` +
      `\nBrief, personal, like you've been paying attention.`,
    dataKey: `music_recap:${localDateStr}`,
    maxWords: 60,
    maxTokens: 300,
    requiresTrackTags: false,
  };
}

// ── YouTube Triggers ───────────────────────────────────

function checkYouTubeDeepDive(input: ContentQueueInput): ContentSignal | null {
  const { youtubeTopics, localDateStr, recentDeliveries } = input;
  if (!youtubeTopics || youtubeTopics.length === 0) return null;

  // Max 1 per day
  if (countDelivered(recentDeliveries, "youtube_deep_dive", 1) >= 1) return null;

  // Pick high-confidence topic with lowest times_used
  const highConf = youtubeTopics
    .filter((t) => t.confidence === "high")
    .sort((a, b) => a.timesUsed - b.timesUsed);

  if (highConf.length === 0) return null;

  const topic = highConf[0];
  const topicKey = topic.topic.toLowerCase().replace(/\s+/g, "_");

  // 7-day cooldown per topic
  if (wasDelivered(recentDeliveries, "youtube_deep_dive", `topic:${topicKey}`, 7)) return null;

  return {
    contentType: "youtube_deep_dive",
    integrationType: "youtube_deep_dive",
    priority: 4,
    hint: `Share something fascinating about "${topic.topic}".\n` +
      `A specific fact, a recent development, a surprising connection to another field.\n` +
      `Frame it as YOUR discovery — "I just found out..." or "Did you know..."\n` +
      `One specific detail, not a general overview. Make them curious.\n` +
      `NEVER mention YouTube, videos, or channels. Present as your own curiosity.`,
    dataKey: `topic:${topicKey}:${localDateStr}`,
    maxWords: 60,
    maxTokens: 300,
    requiresTrackTags: false,
  };
}
