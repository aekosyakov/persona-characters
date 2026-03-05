// supabase/functions/_shared/music_links.ts
// Resolves {{track:Song - Artist}} tags into clickable markdown links.
//
// Resolution chain:
// 1. Spotify Search → Odesli → user's preferred service direct link
// 2. iTunes Search API → direct Apple Music trackViewUrl (fallback)
// 3. Spotify URL directly (last resort)

const SPOTIFY_CLIENT_ID = Deno.env.get("SPOTIFY_CLIENT_ID") ?? "";
const SPOTIFY_CLIENT_SECRET = Deno.env.get("SPOTIFY_CLIENT_SECRET") ?? "";

// Odesli platform keys → our internal service names
const PLATFORM_MAP: Record<string, string> = {
  apple_music: "appleMusic",
  spotify: "spotify",
  youtube_music: "youtubeMusic",
  yandex_music: "yandex",
};

// --- Spotify Client Credentials Token ---
let cachedToken: { token: string; expiresAt: number } | null = null;

async function getSpotifyToken(): Promise<string | null> {
  if (!SPOTIFY_CLIENT_ID || !SPOTIFY_CLIENT_SECRET) return null;

  // Return cached token if still valid (with 60s buffer)
  if (cachedToken && Date.now() < cachedToken.expiresAt - 60_000) {
    return cachedToken.token;
  }

  try {
    const res = await fetch("https://accounts.spotify.com/api/token", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization:
          "Basic " + btoa(`${SPOTIFY_CLIENT_ID}:${SPOTIFY_CLIENT_SECRET}`),
      },
      body: "grant_type=client_credentials",
    });

    if (!res.ok) return null;

    const data = await res.json();
    cachedToken = {
      token: data.access_token,
      expiresAt: Date.now() + data.expires_in * 1000,
    };
    return cachedToken.token;
  } catch {
    return null;
  }
}

// --- Spotify Search ---
interface SpotifyTrack {
  name: string;
  artists: { name: string }[];
  external_urls: { spotify: string };
}

async function spotifySearch(
  query: string,
  token: string
): Promise<string | null> {
  try {
    const encoded = encodeURIComponent(query);
    const res = await fetch(
      `https://api.spotify.com/v1/search?q=${encoded}&type=track&limit=1`,
      { headers: { Authorization: `Bearer ${token}` } }
    );

    if (!res.ok) return null;

    const data = await res.json();
    const track = data.tracks?.items?.[0] as SpotifyTrack | undefined;
    return track?.external_urls?.spotify ?? null;
  } catch {
    return null;
  }
}

// --- Odesli (song.link) Cross-Platform Lookup ---
interface OdesliResponse {
  linksByPlatform: Record<string, { url: string }>;
}

async function odesliLookup(
  spotifyUrl: string,
  preferredPlatform: string
): Promise<string | null> {
  try {
    const encoded = encodeURIComponent(spotifyUrl);
    const res = await fetch(
      `https://api.song.link/v1-alpha.1/links?url=${encoded}`,
      { signal: AbortSignal.timeout(5000) }
    );

    if (!res.ok) return null;

    const data = (await res.json()) as OdesliResponse;
    const rawUrl = data.linksByPlatform?.[preferredPlatform]?.url ?? null;
    if (!rawUrl) return null;

    // Clean Apple Music URLs for proper Universal Link handling
    if (preferredPlatform === "appleMusic") {
      return cleanAppleMusicUrl(rawUrl);
    }
    return rawUrl;
  } catch {
    return null;
  }
}

/**
 * Cleans Odesli Apple Music URLs into proper Universal Links.
 *
 * Odesli returns: https://geo.music.apple.com/us/album/_/290340777?i=290340779&mt=1&app=music&...
 * Problem: geo.music.apple.com is NOT a registered Universal Link domain,
 * and /us/ won't match non-US users.
 *
 * Output: https://music.apple.com/album/_/290340777?i=290340779&app=music
 * - Uses music.apple.com (registered Universal Link domain)
 * - No region code (Apple auto-routes based on user's account)
 * - Only essential params (i=trackId, app=music)
 */
function cleanAppleMusicUrl(url: string): string {
  try {
    const u = new URL(url);

    // Fix domain: geo.music.apple.com → music.apple.com
    u.hostname = "music.apple.com";

    // Remove region code from path: /us/album/... → /album/...
    u.pathname = u.pathname.replace(/^\/[a-z]{2}\//, "/");

    // Keep only essential query params
    const trackId = u.searchParams.get("i");
    const newParams = new URLSearchParams();
    if (trackId) newParams.set("i", trackId);
    newParams.set("app", "music");
    u.search = newParams.toString();

    return u.toString();
  } catch {
    // If URL parsing fails, just do basic string replacements
    return url
      .replace("geo.music.apple.com", "music.apple.com")
      .replace(/\/[a-z]{2}\/album/, "/album");
  }
}

// --- iTunes Search API (free, no auth) ---

interface ITunesTrack {
  trackViewUrl: string;
  trackName: string;
  artistName: string;
}

/**
 * Search iTunes for a track and return a clean direct Apple Music URL.
 * Returns URLs like: https://music.apple.com/album/track-name/albumId?i=trackId
 * These are Universal Links and open directly in the Music app on iOS.
 *
 * Rate limit: ~20 calls/min (Apple). Fine for 5-8 tracks per playlist.
 */
async function itunesSearch(query: string): Promise<string | null> {
  try {
    const encoded = encodeURIComponent(query);
    const res = await fetch(
      `https://itunes.apple.com/search?term=${encoded}&media=music&entity=song&limit=1`,
      { signal: AbortSignal.timeout(5000) }
    );

    if (!res.ok) return null;

    const data = await res.json();
    const track = data.results?.[0] as ITunesTrack | undefined;
    if (!track?.trackViewUrl) return null;

    // Clean the URL: remove uo=4 affiliate param, remove region code
    return cleanITunesUrl(track.trackViewUrl);
  } catch {
    return null;
  }
}

/**
 * Cleans iTunes trackViewUrl into a proper Universal Link.
 *
 * Input:  https://music.apple.com/us/album/track-name/1450122969?i=1450122974&uo=4
 * Output: https://music.apple.com/album/track-name/1450122969?i=1450122974&app=music
 */
function cleanITunesUrl(url: string): string {
  try {
    const u = new URL(url);
    u.hostname = "music.apple.com";
    // Remove region code: /us/album/... → /album/...
    u.pathname = u.pathname.replace(/^\/[a-z]{2}\//, "/");
    // Keep only track ID, add app=music
    const trackId = u.searchParams.get("i");
    const newParams = new URLSearchParams();
    if (trackId) newParams.set("i", trackId);
    newParams.set("app", "music");
    u.search = newParams.toString();
    return u.toString();
  } catch {
    return url;
  }
}

// --- Main: Resolve All Track Tags ---

/**
 * Replaces all {{track:Song - Artist}} tags with markdown links.
 *
 * Resolution order:
 * 1. Spotify search → Odesli → user's preferred service direct link
 * 2. iTunes Search API → direct Apple Music URL (fallback for Apple Music users)
 * 3. Spotify URL directly (last resort when Odesli has no match)
 *
 * @param text - The message text containing {{track:...}} tags
 * @param preferredService - User's preferred music service (apple_music, spotify, etc.)
 * @returns Text with tags replaced by markdown links
 */
export async function resolveTrackTags(
  text: string,
  preferredService: string = "apple_music"
): Promise<string> {
  const tagPattern = /\{\{track:\s*(.+?)\s*\}\}/g;
  const matches = [...text.matchAll(tagPattern)];

  if (matches.length === 0) return text;

  // Get Spotify token once for all lookups
  const spotifyToken = await getSpotifyToken();
  const odesliPlatform = PLATFORM_MAP[preferredService] ?? "appleMusic";

  // Resolve all tags in parallel
  const replacements = await Promise.all(
    matches.map(async (match) => {
      const fullMatch = match[0];
      const trackInfo = match[1].trim();

      // Try Spotify + Odesli path
      let spotifyUrl: string | null = null;
      if (spotifyToken) {
        spotifyUrl = await spotifySearch(trackInfo, spotifyToken);
        if (spotifyUrl) {
          // If user prefers Spotify, use the Spotify URL directly
          if (preferredService === "spotify") {
            return { fullMatch, link: `[${trackInfo}](${spotifyUrl})` };
          }
          // Otherwise, resolve via Odesli to preferred service
          const serviceUrl = await odesliLookup(spotifyUrl, odesliPlatform);
          if (serviceUrl) {
            return { fullMatch, link: `[${trackInfo}](${serviceUrl})` };
          }
        }
      }

      // Fallback for Apple Music users: iTunes Search API (free, no auth)
      // Returns direct track URLs that open in the Music app via Universal Links
      if (preferredService === "apple_music" || !spotifyUrl) {
        const itunesUrl = await itunesSearch(trackInfo);
        if (itunesUrl) {
          return { fullMatch, link: `[${trackInfo}](${itunesUrl})` };
        }
      }

      // Last resort: use Spotify URL if we have one
      if (spotifyUrl) {
        return { fullMatch, link: `[${trackInfo}](${spotifyUrl})` };
      }

      // Nothing worked — leave the tag as plain text (no broken link)
      return { fullMatch, link: trackInfo };
    })
  );

  // Apply replacements
  let result = text;
  for (const { fullMatch, link } of replacements) {
    result = result.replace(fullMatch, link);
  }
  return result;
}
