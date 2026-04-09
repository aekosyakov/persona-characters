// supabase/functions/_shared/youtube_context.ts
//
// Server-side YouTube context provider.
// Fetches subscriptions + liked videos via YouTube Data API v3,
// derives interest categories, caches for 24 hours.

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

const GOOGLE_CLIENT_ID = Deno.env.get("GOOGLE_CLIENT_ID") ?? "";
const GOOGLE_CLIENT_SECRET = Deno.env.get("GOOGLE_CLIENT_SECRET") ?? "";

const CACHE_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

// ────────────────────────────────────────────
// Public types
// ────────────────────────────────────────────

export interface YouTubeContext {
  topCategories: string[];
  recentLiked: { title: string; channel: string }[];
  subscriptionHighlights: string[];
  subscriptionAvatars: { name: string; avatarUrl: string }[];
  totalSubscriptions: number;
  interestProfile: string;
}

// ────────────────────────────────────────────
// Main entry point
// ────────────────────────────────────────────

export async function getYouTubeContext(
  supabase: SupabaseClient,
  userId: string,
): Promise<YouTubeContext | null> {
  const _log = async (message: string, data?: Record<string, unknown>) => {
    try { await supabase.from("debug_log").insert({ tag: "YOUTUBE", message, data: data ?? null }); } catch { /* ignore */ }
  };

  try {
    await _log("ENTRY", { userId });

    // 1. Get the Google token that has YouTube scope.
    // User may have multiple Google accounts — find the one linked to youtube integration.
    const { data: integration, error: integrationErr } = await supabase
      .from("user_integrations")
      .select("google_email")
      .eq("user_id", userId)
      .eq("integration_type", "youtube")
      .eq("enabled", true)
      .maybeSingle();

    await _log("integration_lookup", {
      google_email: integration?.google_email ?? null,
      error: integrationErr?.message ?? null,
    });

    let tokenQuery = supabase
      .from("google_tokens")
      .select("*")
      .eq("user_id", userId)
      .eq("is_active", true);

    if (integration?.google_email) {
      tokenQuery = tokenQuery.eq("google_email", integration.google_email);
    }

    const { data: tokenRows, error: tokenErr } = await tokenQuery;

    await _log("token_query", {
      rowCount: (tokenRows ?? []).length,
      error: tokenErr?.message ?? null,
      emails: (tokenRows ?? []).map((t: { google_email?: string }) => t.google_email),
      scopes: (tokenRows ?? []).map((t: { google_email?: string; scopes?: string[] }) => ({ email: t.google_email, scopes: t.scopes })),
    });

    const tokenData = (tokenRows ?? []).find((t: { scopes: string[] }) =>
      (t.scopes ?? []).some((s: string) => s.includes("youtube")),
    );

    if (!tokenData) {
      await _log("NO_TOKEN", { userId, reason: "No token with youtube scope" });
      return null;
    }

    // 2. Check cache (24h)
    const { data: cached } = await supabase
      .from("youtube_context_cache")
      .select("context_json, fetched_at")
      .eq("user_id", userId)
      .single();

    if (cached) {
      const age = Date.now() - new Date(cached.fetched_at).getTime();
      if (age < CACHE_TTL_MS) {
        await _log("cache_hit", { ageMs: age });
        return cached.context_json as YouTubeContext;
      }
      await _log("cache_stale", { ageMs: age });
    } else {
      await _log("cache_miss", {});
    }

    // 3. Ensure fresh access token
    let accessToken = tokenData.access_token as string;
    const expiresAt = new Date(tokenData.token_expires_at).getTime();
    const needsRefresh = Date.now() > expiresAt - 60_000;
    await _log("token_check", {
      tokenId: tokenData.id,
      google_email: tokenData.google_email,
      expiresAt: tokenData.token_expires_at,
      needsRefresh,
    });

    if (needsRefresh) {
      const refreshed = await refreshYouTubeToken(
        supabase,
        tokenData.refresh_token,
        tokenData.id,
        userId,
        _log,
      );
      if (!refreshed) {
        await _log("token_refresh_failed", { userId });
        return null;
      }
      accessToken = refreshed;
      await _log("token_refreshed_ok", { userId });
    }

    // 4. Fetch subscriptions (paginated, max 200)
    const subs = await fetchAllSubscriptions(accessToken, _log);

    // 5. Fetch recently liked videos (last 50)
    const liked = await fetchLikedVideos(accessToken, 50, _log);

    await _log("api_results", { subsCount: subs.length, likedCount: liked.length });

    // Don't cache empty results (likely API error like 403 "API not enabled")
    if (subs.length === 0 && liked.length === 0) {
      await _log("SKIP_CACHE", { reason: "No data returned — possible API error" });
      return null;
    }

    // 6. Derive categories from subscription topics
    const categories = deriveCategories(subs);

    // 7. Build context
    const context: YouTubeContext = {
      topCategories: categories.slice(0, 5),
      recentLiked: liked.slice(0, 10).map((v) => ({
        title: v.snippet?.title ?? "Unknown",
        channel: v.snippet?.channelTitle ?? "Unknown",
      })),
      totalSubscriptions: subs.length,
      subscriptionHighlights: subs
        .slice(0, 20)
        .map((s) => s.snippet?.title ?? "Unknown"),
      subscriptionAvatars: subs
        .filter((s) => s.snippet?.thumbnails?.default?.url)
        .slice(0, 20)
        .map((s) => ({
          name: s.snippet?.title ?? "Unknown",
          avatarUrl: s.snippet!.thumbnails!.default!.url!,
        })),
      interestProfile: buildInterestSummary(categories, subs, liked),
    };

    // 8. Cache for 24h
    await supabase.from("youtube_context_cache").upsert(
      {
        user_id: userId,
        context_json: context,
        fetched_at: new Date().toISOString(),
      },
      { onConflict: "user_id" },
    );

    await _log("RETURN", {
      topCategories: context.topCategories,
      recentLikedCount: context.recentLiked.length,
      subscriptionCount: context.subscriptionHighlights.length,
      interestProfile: context.interestProfile,
    });
    return context;
  } catch (err) {
    await _log("ERROR", { error: String(err), stack: (err as Error)?.stack?.slice(0, 500) });
    console.error("[youtube_context] Error:", err);
    return null;
  }
}

// ────────────────────────────────────────────
// Token refresh (shared logic with Calendar)
// ────────────────────────────────────────────

async function refreshYouTubeToken(
  supabase: SupabaseClient,
  refreshTokenStr: string,
  tokenId: string,
  _userId: string,
  _log: (message: string, data?: Record<string, unknown>) => Promise<void>,
): Promise<string | null> {
  try {
    await _log("refresh_start", { tokenId, hasClientId: !!GOOGLE_CLIENT_ID, hasClientSecret: !!GOOGLE_CLIENT_SECRET });

    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: GOOGLE_CLIENT_ID,
        client_secret: GOOGLE_CLIENT_SECRET,
        refresh_token: refreshTokenStr,
        grant_type: "refresh_token",
      }),
    });

    const data = await res.json();
    if (data.error) {
      await _log("refresh_error", { error: data.error, description: data.error_description });
      console.error("[youtube_context] Token refresh error:", data.error);
      await supabase
        .from("google_tokens")
        .update({ is_active: false })
        .eq("id", tokenId);
      return null;
    }

    await _log("refresh_success", { expiresIn: data.expires_in, hasNewRefreshToken: !!data.refresh_token });

    const updateFields: Record<string, unknown> = {
      access_token: data.access_token,
      token_expires_at: new Date(
        Date.now() + (data.expires_in || 3600) * 1000,
      ).toISOString(),
      updated_at: new Date().toISOString(),
    };
    if (data.refresh_token) {
      updateFields.refresh_token = data.refresh_token;
    }

    await supabase
      .from("google_tokens")
      .update(updateFields)
      .eq("id", tokenId);

    return data.access_token;
  } catch (err) {
    await _log("refresh_exception", { error: String(err), stack: (err as Error)?.stack?.slice(0, 500) });
    console.error("[youtube_context] Token refresh failed:", err);
    return null;
  }
}

// ────────────────────────────────────────────
// YouTube API helpers
// ────────────────────────────────────────────

interface YouTubeItem {
  snippet?: {
    title?: string;
    channelTitle?: string;
    resourceId?: { channelId?: string };
    categoryId?: string;
    description?: string;
    thumbnails?: { default?: { url?: string }; medium?: { url?: string } };
  };
}

async function fetchAllSubscriptions(
  accessToken: string,
  _log: (message: string, data?: Record<string, unknown>) => Promise<void>,
): Promise<YouTubeItem[]> {
  const allSubs: YouTubeItem[] = [];
  let pageToken = "";
  let pageNum = 0;

  do {
    pageNum++;
    const url =
      "https://www.googleapis.com/youtube/v3/subscriptions" +
      "?part=snippet&mine=true&maxResults=50" +
      "&fields=items(snippet(title,resourceId,thumbnails/default)),nextPageToken" +
      (pageToken ? `&pageToken=${pageToken}` : "");

    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });

    if (!res.ok) {
      const errBody = await res.text();
      await _log("subs_api_error", { status: res.status, body: errBody.slice(0, 500), page: pageNum });
      console.error(`[youtube_context] Subs fetch error: ${res.status} ${errBody}`);
      break;
    }

    const data = await res.json();
    console.log(`[youtube_context] Subs page: ${(data.items ?? []).length} items, totalResults=${data.pageInfo?.totalResults}`);
    allSubs.push(...(data.items ?? []));
    pageToken = data.nextPageToken ?? "";
  } while (pageToken && allSubs.length < 200);

  await _log("subs_fetched", { totalSubs: allSubs.length, pages: pageNum });
  return allSubs;
}

async function fetchLikedVideos(
  accessToken: string,
  limit: number,
  _log: (message: string, data?: Record<string, unknown>) => Promise<void>,
): Promise<YouTubeItem[]> {
  const url =
    "https://www.googleapis.com/youtube/v3/videos" +
    `?part=snippet&myRating=like&maxResults=${limit}` +
    "&fields=items(id,snippet(title,channelTitle,categoryId))";

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (!res.ok) {
    const errBody = await res.text();
    await _log("liked_api_error", { status: res.status, body: errBody.slice(0, 500) });
    console.error(`[youtube_context] Liked fetch error: ${res.status} ${errBody}`);
    return [];
  }

  const data = await res.json();
  await _log("liked_fetched", { count: (data.items ?? []).length });
  console.log(`[youtube_context] Liked videos: ${(data.items ?? []).length} items, totalResults=${data.pageInfo?.totalResults}`);
  return data.items ?? [];
}

// ────────────────────────────────────────────
// Category derivation
// ────────────────────────────────────────────

// YouTube category IDs → human-readable labels
const _CATEGORY_MAP: Record<string, string> = {
  "1": "Film & Animation",
  "2": "Autos & Vehicles",
  "10": "Music",
  "15": "Pets & Animals",
  "17": "Sports",
  "19": "Travel & Events",
  "20": "Gaming",
  "22": "People & Blogs",
  "23": "Comedy",
  "24": "Entertainment",
  "25": "News & Politics",
  "26": "Howto & Style",
  "27": "Education",
  "28": "Science & Technology",
  "29": "Nonprofits & Activism",
};

function deriveCategories(subs: YouTubeItem[]): string[] {
  // Keyword-based category inference from subscription titles
  const categoryScores = new Map<string, number>();

  const keywords: Record<string, string[]> = {
    Gaming: ["game", "gaming", "gamer", "play", "esport", "speedrun"],
    Cooking: ["cook", "recipe", "food", "baking", "kitchen", "chef", "cuisine"],
    Science: ["science", "physics", "biology", "chemistry", "research", "space"],
    Technology: ["tech", "programming", "code", "developer", "software", "ai"],
    Music: ["music", "song", "band", "guitar", "piano", "dj", "remix"],
    Education: ["learn", "education", "tutorial", "lesson", "academy", "course"],
    Fitness: ["fitness", "workout", "gym", "yoga", "health", "exercise"],
    Art: ["art", "draw", "paint", "design", "creative", "illustration"],
    Comedy: ["comedy", "funny", "humor", "sketch", "standup"],
    News: ["news", "politics", "journal", "report"],
    Travel: ["travel", "explore", "adventure", "destination", "vlog"],
    Philosophy: ["philosophy", "think", "mind", "consciousness", "debate"],
  };

  for (const sub of subs) {
    const title = (sub.snippet?.title ?? "").toLowerCase();
    for (const [category, words] of Object.entries(keywords)) {
      if (words.some((w) => title.includes(w))) {
        categoryScores.set(
          category,
          (categoryScores.get(category) ?? 0) + 1,
        );
      }
    }
  }

  return [...categoryScores.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([cat]) => cat);
}

function buildInterestSummary(
  categories: string[],
  subs: YouTubeItem[],
  liked: YouTubeItem[],
): string {
  const parts: string[] = [];

  if (categories.length > 0) {
    parts.push(`Interests: ${categories.slice(0, 4).join(", ")}`);
  }

  if (subs.length > 0) {
    parts.push(`${subs.length} subscriptions`);
  }

  if (liked.length > 0) {
    parts.push(`${liked.length} recently liked videos`);
  }

  return parts.join(". ") + ".";
}

// ────────────────────────────────────────────
// Format for Claude prompt
// ────────────────────────────────────────────

export function formatYouTubeForPrompt(ctx: YouTubeContext): string {
  const lines: string[] = [];

  if (ctx.topCategories.length > 0) {
    lines.push(`Interest categories: ${ctx.topCategories.join(", ")}`);
  }

  if (ctx.recentLiked.length > 0) {
    const likedStr = ctx.recentLiked
      .slice(0, 5)
      .map((v) => `"${v.title}" (${v.channel})`)
      .join(", ");
    lines.push(`Recent liked: ${likedStr}`);
  }

  if (ctx.subscriptionHighlights.length > 0) {
    lines.push(
      `Subscriptions include: ${ctx.subscriptionHighlights.slice(0, 10).join(", ")}`,
    );
  }

  lines.push(
    'Use this to understand user interests. Discuss topics naturally.',
    'Never say "I saw your YouTube". Instead: "Do you like cooking?" or reference specific interests.',
  );

  return lines.join("\n");
}
