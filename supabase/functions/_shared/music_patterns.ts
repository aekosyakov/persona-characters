// supabase/functions/_shared/music_patterns.ts
//
// Music L3 pattern detection: analyzes 7 days of listening history
// to detect mood trends (spec C1, priority P2).
//
// Pattern detection is keyword/genre-based (no LLM call needed).
// Max 1 P2 signal per week.

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

// ── iTunes Artwork Lookup ─────────────────────────────

async function fetchItunesArtwork(artist: string, title: string): Promise<string | null> {
  try {
    const query = encodeURIComponent(`${artist} ${title}`);
    const res = await fetch(`https://itunes.apple.com/search?term=${query}&media=music&limit=1`);
    if (!res.ok) return null;
    const data = await res.json();
    const url = data.results?.[0]?.artworkUrl100 as string | undefined;
    // Upgrade to 300x300 for better quality
    return url ? url.replace("100x100", "300x300") : null;
  } catch {
    return null;
  }
}

// ── Types ──────────────────────────────────────────────

export interface MoodPattern {
  trend: string;           // 'melancholic' | 'energetic' | 'chill' | 'dark' | 'romantic' | 'nostalgic'
  confidence: number;      // 0-1
  artistExamples: string[]; // top 2-3 artists in the pattern
  durationDays: number;    // how many days the trend spans
}

interface HistoryRow {
  track_title: string;
  artist: string;
  mood_tags: string[];
  recorded_at: string;
}

// ── Mood Classification ────────────────────────────────

/** Known artists/keywords → mood mapping (no LLM needed). */
const MOOD_ARTIST_HINTS: [RegExp, string][] = [
  // Melancholic
  [/radiohead|bon iver|portishead|massive attack|sigur r[oó]s|lana del rey|billie eilish|daughter|the national|elliot smith/i, "melancholic"],
  // Energetic
  [/daft punk|the prodigy|run the jewels|rage against|acdc|ac\/dc|muse|foo fighters|green day|system of a down/i, "energetic"],
  // Chill
  [/khruangbin|tame impala|mac demarco|tycho|boards of canada|bonobo|nils frahm|four tet/i, "chill"],
  // Dark
  [/nine inch nails|marilyn manson|tool|opeth|deftones|type o negative|ghost|behemoth/i, "dark"],
  // Romantic
  [/frank sinatra|michael bubl[eé]|norah jones|sade|john legend|adele|alicia keys|diana krall/i, "romantic"],
  // Nostalgic
  [/queen|beatles|david bowie|led zeppelin|pink floyd|the doors|fleetwood mac|elton john/i, "nostalgic"],
];

/** Title keyword → mood hints. */
const MOOD_TITLE_HINTS: [RegExp, string][] = [
  [/sad|cry|tears|alone|lonely|broken|grief|rain|sorrow|грустн|слёз|одинок|печал/i, "melancholic"],
  [/energy|power|rage|fight|run|pump|fire|сил|энерги|огон|бег/i, "energetic"],
  [/chill|relax|dream|float|cloud|calm|спокойн|мечт|облак/i, "chill"],
  [/love|heart|kiss|baby|darling|honey|любов|серд|поцелу/i, "romantic"],
  [/dark|death|pain|blood|devil|night|тёмн|смерт|бол|кров|ноч/i, "dark"],
];

/**
 * Classify a single track into a mood category.
 * Uses existing mood_tags if available, otherwise keyword heuristics.
 */
function classifyTrackMood(track: HistoryRow): string | null {
  // Prefer pre-computed mood_tags
  if (track.mood_tags && track.mood_tags.length > 0) {
    return track.mood_tags[0];
  }

  // Artist-based hints
  for (const [pattern, mood] of MOOD_ARTIST_HINTS) {
    if (pattern.test(track.artist)) return mood;
  }

  // Title-based hints
  for (const [pattern, mood] of MOOD_TITLE_HINTS) {
    if (pattern.test(track.track_title)) return mood;
  }

  return null; // unclassifiable
}

// ── Public API ─────────────────────────────────────────

/**
 * Record a track to listening history. Keeps max 50 entries per user.
 */
export async function recordTrack(
  supabase: SupabaseClient,
  userId: string,
  track: { title: string; artist: string; album?: string; artworkUrl?: string },
): Promise<void> {
  // Dedup: skip if same track recorded in last 3 minutes
  const threeMinAgo = new Date(Date.now() - 3 * 60 * 1000).toISOString();
  const { count: recentSame } = await supabase
    .from("music_listening_history")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .eq("track_title", track.title)
    .eq("artist", track.artist)
    .gte("recorded_at", threeMinAgo);

  if ((recentSame ?? 0) > 0) return;

  // Resolve artwork: client-provided or iTunes Search API
  let artworkUrl = track.artworkUrl ?? null;
  if (!artworkUrl) {
    artworkUrl = await fetchItunesArtwork(track.artist, track.title);
  }

  // Insert new track
  await supabase.from("music_listening_history").insert({
    user_id: userId,
    track_title: track.title,
    artist: track.artist,
    album: track.album ?? null,
    artwork_url: artworkUrl,
  });

  // Cleanup: keep only 50 most recent (fire-and-forget).
  // Promise.resolve wrap: PostgrestBuilder doesn't expose `.catch()` in this
  // codebase's @supabase/postgrest-js version (see chat_core.ts:531, xp_engine.ts).
  Promise.resolve(supabase.rpc("cleanup_music_history_fn", { p_user_id: userId })).catch(() => {
    // Fallback: manual cleanup if RPC doesn't exist yet
    supabase
      .from("music_listening_history")
      .select("id, recorded_at")
      .eq("user_id", userId)
      .order("recorded_at", { ascending: false })
      .range(50, 999)
      .then(({ data }) => {
        if (data && data.length > 0) {
          const ids = data.map((r: { id: string }) => r.id);
          supabase.from("music_listening_history").delete().in("id", ids).then(() => {});
        }
      });
  });

  // Derive top_artists every 5th track (fire-and-forget)
  const { count: totalTracks } = await supabase
    .from("music_listening_history")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId);

  if ((totalTracks ?? 0) >= 5) {
    deriveTopArtists(supabase, userId).catch(() => { /* non-critical */ });
  }
}

/**
 * Derive top artists from listening history and update user_integrations.context_data.
 * Called after recording a track. Only updates if history has 5+ tracks.
 * Returns the top artists list (or null if not enough data).
 */
export async function deriveTopArtists(
  supabase: SupabaseClient,
  userId: string,
): Promise<string[] | null> {
  const _log = async (msg: string, data?: Record<string, unknown>) => {
    try { await supabase.from("debug_log").insert({ tag: "MUSIC", message: msg, data: data ?? null }); } catch { /* ignore */ }
  };

  try {
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();

    const { data: history, error: histErr } = await supabase
      .from("music_listening_history")
      .select("artist")
      .eq("user_id", userId)
      .gte("recorded_at", thirtyDaysAgo)
      .order("recorded_at", { ascending: false })
      .limit(50);

    await _log("derive_history", { user: userId.slice(0, 8), count: history?.length ?? 0, error: histErr?.message ?? null });

    if (!history || history.length < 5) return null;

    // Count artist frequency
    const counts = new Map<string, number>();
    for (const row of history) {
      const artist = (row as { artist: string }).artist;
      counts.set(artist, (counts.get(artist) ?? 0) + 1);
    }

    // Sort by frequency, take top 8
    const topArtists = [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([artist]) => artist);

    await _log("derive_top", { user: userId.slice(0, 8), topArtists });

    // Update context_data with top_artists on each music integration row
    const { data: musicRows, error: intErr } = await supabase
      .from("user_integrations")
      .select("id, context_data")
      .eq("user_id", userId)
      .eq("integration_type", "apple_music");

    await _log("derive_rows", { user: userId.slice(0, 8), rowCount: musicRows?.length ?? 0, error: intErr?.message ?? null });

    for (const row of musicRows ?? []) {
      const ctx = ((row as { context_data: unknown }).context_data ?? {}) as Record<string, unknown>;
      ctx.top_artists = topArtists;
      const { error: updErr } = await supabase
        .from("user_integrations")
        .update({ context_data: ctx })
        .eq("id", (row as { id: string }).id);
      await _log("derive_update", { user: userId.slice(0, 8), rowId: (row as { id: string }).id, error: updErr?.message ?? null });
    }

    return topArtists;
  } catch (err) {
    await _log("derive_ERROR", { user: userId.slice(0, 8), error: err instanceof Error ? err.message : String(err) });
    return null;
  }
}

/**
 * Detect mood patterns in the last 7 days of listening history.
 * Returns null if no clear pattern (>= 50% of classifiable tracks share a mood).
 */
export async function detectMoodPattern(
  supabase: SupabaseClient,
  userId: string,
): Promise<MoodPattern | null> {
  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

  const { data: history } = await supabase
    .from("music_listening_history")
    .select("track_title, artist, mood_tags, recorded_at")
    .eq("user_id", userId)
    .gte("recorded_at", sevenDaysAgo)
    .order("recorded_at", { ascending: false })
    .limit(50);

  if (!history || history.length < 5) return null; // not enough data

  // Classify each track
  const moodCounts = new Map<string, { count: number; artists: Set<string> }>();
  let classifiedCount = 0;

  for (const track of history as HistoryRow[]) {
    const mood = classifyTrackMood(track);
    if (!mood) continue;

    classifiedCount++;
    const entry = moodCounts.get(mood) ?? { count: 0, artists: new Set() };
    entry.count++;
    entry.artists.add(track.artist);
    moodCounts.set(mood, entry);
  }

  if (classifiedCount < 4) return null; // not enough classifiable tracks

  // Find dominant mood
  let topMood: string | null = null;
  let topCount = 0;
  for (const [mood, { count }] of moodCounts) {
    if (count > topCount) {
      topMood = mood;
      topCount = count;
    }
  }

  if (!topMood) return null;

  const confidence = topCount / classifiedCount;
  if (confidence < 0.5) return null; // no clear pattern

  const entry = moodCounts.get(topMood)!;
  const artistExamples = [...entry.artists].slice(0, 3);

  // Calculate duration: days between oldest and newest classified track
  const dates = (history as HistoryRow[])
    .filter((t) => classifyTrackMood(t) === topMood)
    .map((t) => new Date(t.recorded_at).getTime());
  const durationMs = Math.max(...dates) - Math.min(...dates);
  const durationDays = Math.max(1, Math.round(durationMs / (24 * 60 * 60 * 1000)));

  return {
    trend: topMood,
    confidence,
    artistExamples,
    durationDays,
  };
}

/**
 * Check if a P2 music pattern signal was sent this week.
 */
export async function wasP2SentThisWeek(
  supabase: SupabaseClient,
  userId: string,
): Promise<boolean> {
  const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

  const { count } = await supabase
    .from("proactive_message_log")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .eq("integration_type", "music_pattern")
    .gte("sent_at", weekAgo);

  return (count ?? 0) > 0;
}
