// supabase/functions/community-feed/index.ts
// Paginated community feed for UGC characters.
// Filters: trending (popularity_score), new (created_at), followed.
// Cursor-based pagination. Optional auth for follow state.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

function errorResponse(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

interface FeedRequest {
  filter?: "trending" | "new" | "followed";
  cursor?: string;
  limit?: number;
  style?: string;
  mood?: string;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

    // Optional auth — unauthenticated users can browse, but can't see follow state
    let userId: string | null = null;
    const authHeader = req.headers.get("Authorization");
    if (authHeader) {
      const token = authHeader.replace("Bearer ", "");
      const { data: { user } } = await supabase.auth.getUser(token);
      userId = user?.id ?? null;
    }

    // Parse request (support both GET query params and POST body)
    let params: FeedRequest;
    if (req.method === "GET") {
      const url = new URL(req.url);
      params = {
        filter: (url.searchParams.get("filter") as FeedRequest["filter"]) || "trending",
        cursor: url.searchParams.get("cursor") || undefined,
        limit: parseInt(url.searchParams.get("limit") || "20", 10),
        style: url.searchParams.get("style") || undefined,
        mood: url.searchParams.get("mood") || undefined,
      };
    } else {
      params = await req.json();
    }

    const filter = params.filter || "trending";
    const limit = Math.min(params.limit || 20, 50);
    const cursor = params.cursor || null;

    // --- Build query ---
    // We query public UGC characters directly (not through the view, to have more control)
    let query = supabase
      .from("characters")
      .select(`
        id, name, age, gender, generation_style,
        bio_short, interests, accent_color, chip_palette,
        followers_count, likes_count, popularity_score, created_at,
        creator_id, personality_traits, personality_type, tags,
        mood_categories, cta_text
      `)
      .eq("source", "ugc")
      .eq("is_public", true)
      .eq("moderation_status", "approved")
      .eq("visible", true)
      .limit(limit + 1); // +1 to check if there's a next page

    // Style filter
    if (params.style) {
      query = query.eq("generation_style", params.style);
    }

    // Mood filter
    if (params.mood) {
      query = query.contains("mood_categories", [params.mood]);
    }

    // Filter-specific logic
    if (filter === "followed") {
      if (!userId) {
        return errorResponse(401, { error: "Authentication required for 'followed' filter" });
      }

      // Get followed character IDs first
      const { data: follows } = await supabase
        .from("character_follows")
        .select("character_id")
        .eq("user_id", userId);

      const followedIds = (follows || []).map((f) => f.character_id);

      if (followedIds.length === 0) {
        return jsonResponse({ characters: [], next_cursor: null, filter });
      }

      query = query.in("id", followedIds);
      query = query.order("created_at", { ascending: false });

      if (cursor) {
        query = query.lt("created_at", cursor);
      }
    } else if (filter === "new") {
      query = query.order("created_at", { ascending: false });
      if (cursor) {
        query = query.lt("created_at", cursor);
      }
    } else {
      // trending (default)
      query = query.order("popularity_score", { ascending: false });
      if (cursor) {
        query = query.lt("popularity_score", parseFloat(cursor));
      }
    }

    const { data: characters, error: queryError } = await query;

    if (queryError) {
      console.error("Feed query error:", queryError);
      return errorResponse(500, { error: "Failed to load feed" });
    }

    // Determine next cursor
    const hasMore = (characters?.length ?? 0) > limit;
    const pageCharacters = (characters || []).slice(0, limit);

    let nextCursor: string | null = null;
    if (hasMore && pageCharacters.length > 0) {
      const last = pageCharacters[pageCharacters.length - 1];
      nextCursor = filter === "new" || filter === "followed"
        ? last.created_at
        : String(last.popularity_score);
    }

    // Enrich with follow state, like state, and creator info
    let followedSet = new Set<string>();
    let likedSet = new Set<string>();
    if (userId && pageCharacters.length > 0) {
      const charIds = pageCharacters.map((c) => c.id);
      const [{ data: userFollows }, { data: userLikes }] = await Promise.all([
        supabase
          .from("character_follows")
          .select("character_id")
          .eq("user_id", userId)
          .in("character_id", charIds),
        supabase
          .from("character_likes")
          .select("character_id")
          .eq("user_id", userId)
          .in("character_id", charIds),
      ]);

      followedSet = new Set((userFollows || []).map((f) => f.character_id));
      likedSet = new Set((userLikes || []).map((l) => l.character_id));
    }

    // Get creator profiles (display_name, avatar_url)
    const creatorIds = [...new Set(pageCharacters.map((c) => c.creator_id).filter(Boolean))];
    const creatorMap: Record<string, { display_name: string; avatar_url: string | null }> = {};

    if (creatorIds.length > 0) {
      const { data: creators } = await supabase
        .from("profiles")
        .select("id, display_name, avatar_url")
        .in("id", creatorIds);

      for (const c of creators || []) {
        creatorMap[c.id] = {
          display_name: c.display_name || "Anonymous",
          avatar_url: c.avatar_url,
        };
      }
    }

    // Build response
    const enrichedCharacters = pageCharacters.map((c) => {
      // Parse JSON fields if they're strings
      let interests = c.interests;
      let personalityTraits = c.personality_traits;
      try {
        if (typeof interests === "string") interests = JSON.parse(interests);
        if (typeof personalityTraits === "string") personalityTraits = JSON.parse(personalityTraits);
      } catch { /* keep as-is */ }

      // Build avatar URL for UGC characters
      const avatarUrl = `${SUPABASE_URL}/storage/v1/object/public/ugc-avatars/${c.id}/selected.png`;

      return {
        id: c.id,
        name: c.name,
        age: c.age,
        gender: c.gender,
        style: c.generation_style,
        bio_short: c.bio_short,
        interests,
        accent_color: c.accent_color,
        chip_palette: c.chip_palette,
        personality_traits: personalityTraits,
        tags: c.tags,
        mood_categories: c.mood_categories,
        cta_text: c.cta_text,
        followers_count: c.followers_count,
        likes_count: c.likes_count,
        popularity_score: c.popularity_score,
        avatar_url: avatarUrl,
        is_followed: followedSet.has(c.id),
        is_liked: likedSet.has(c.id),
        creator: c.creator_id ? (creatorMap[c.creator_id] || { display_name: "Anonymous", avatar_url: null }) : null,
        created_at: c.created_at,
      };
    });

    return jsonResponse({
      characters: enrichedCharacters,
      next_cursor: nextCursor,
      filter,
      count: enrichedCharacters.length,
    });
  } catch (err) {
    console.error("community-feed error:", err);
    return errorResponse(500, { error: "Internal server error" });
  }
});
