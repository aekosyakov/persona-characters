// supabase/functions/home-feed/index.ts
// Unified home feed endpoint — returns pre-assembled home data in a single call.
// Supports: returning user (with active conversations) and new user flows.
// Optional ?mood= filter for mood-bar filtering.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function errorResponse(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

interface CharacterCard {
  id: string;
  name: string;
  tagline: string | null;
  cta_text: string | null;
  accent_color: string | null;
  avatar_url: string;
  mood_categories: string[];
  personality_type: string | null;
  tags: string[];
  live_status: { text: string; type: string } | null;
  level: number | null;
  unread_count: number | null;
  likes_count: number | null;
  chatters_count: number;
  creator: { display_name: string; avatar_url: string | null } | null;
}

/** Pick a random status from pool, cached for ~1 hour by character */
const statusCache = new Map<string, { status: { text: string; type: string }; expires: number }>();

async function getLiveStatus(
  supabase: ReturnType<typeof createClient>,
  characterId: string,
): Promise<{ text: string; type: string } | null> {
  const now = Date.now();
  const cached = statusCache.get(characterId);
  if (cached && cached.expires > now) {
    return cached.status;
  }

  const { data: pool } = await supabase
    .from("character_status_pool")
    .select("status_text, status_type")
    .eq("character_id", characterId);

  if (!pool || pool.length === 0) return null;

  const pick = pool[Math.floor(Math.random() * pool.length)];
  const status = { text: pick.status_text, type: pick.status_type };

  // Cache for 30-90 minutes (random per character for stagger)
  const ttl = (30 + Math.floor(Math.random() * 60)) * 60 * 1000;
  statusCache.set(characterId, { status, expires: now + ttl });

  return status;
}

function buildAvatarUrl(characterId: string, source?: string, avatarUrl?: string | null): string {
  // Use DB avatar_url if present (UGC characters with custom avatars)
  if (avatarUrl) return avatarUrl;
  // Construct URL only for UGC characters (curated ones use local gallery system)
  if (source === "ugc") {
    return `${SUPABASE_URL}/storage/v1/object/public/ugc-avatars/${characterId}/selected.png`;
  }
  // Curated characters: return empty — Flutter uses GalleryNetworkImage
  return "";
}

async function buildCard(
  supabase: ReturnType<typeof createClient>,
  char: Record<string, unknown>,
  userRelationship?: { level: number; unread_count: number } | null,
  creator?: { display_name: string; avatar_url: string | null } | null,
): Promise<CharacterCard> {
  const liveStatus = await getLiveStatus(supabase, char.id as string);

  return {
    id: char.id as string,
    name: char.name as string,
    tagline: (char.tagline as string) || null,
    cta_text: (char.cta_text as string) || null,
    accent_color: (char.accent_color as string) || (char.color_primary as string) || null,
    avatar_url: buildAvatarUrl(char.id as string, char.source as string, char.avatar_url as string | null),
    mood_categories: (char.mood_categories as string[]) || [],
    personality_type: (char.personality_type as string) || null,
    tags: (char.tags as string[]) || [],
    live_status: liveStatus,
    level: userRelationship?.level ?? null,
    unread_count: userRelationship?.unread_count ?? null,
    likes_count: (char.likes_count as number) ?? null,
    chatters_count: (char.chatters_count as number) ?? 0,
    creator: creator ?? null,
  };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

    // Parse auth (optional — new users may not be logged in)
    let userId: string | null = null;
    const authHeader = req.headers.get("Authorization");
    if (authHeader) {
      const token = authHeader.replace("Bearer ", "");
      const { data: { user } } = await supabase.auth.getUser(token);
      userId = user?.id ?? null;
    }

    // Parse query params + POST body
    const url = new URL(req.url);
    let moodFilter = url.searchParams.get("mood");

    // Also accept mood from POST body (Supabase functions.invoke sends POST)
    if (!moodFilter && req.method === "POST") {
      try {
        const body = await req.json();
        if (body.mood) moodFilter = body.mood;
      } catch {
        // No body or invalid JSON — continue without mood filter
      }
    }

    // --- Determine if returning user ---
    let isReturningUser = false;
    const userRelationships: Record<string, { level: number; unread_count: number }> = {};

    if (userId) {
      const { data: rels } = await supabase
        .from("relationship_levels")
        .select("character_id, level")
        .eq("user_id", userId);

      if (rels && rels.length > 0) {
        isReturningUser = true;
        for (const r of rels) {
          userRelationships[r.character_id] = {
            level: r.level ?? 1,
            unread_count: 0,
          };
        }
      }
    }

    // --- Load curated characters ---
    const charQuery = supabase
      .from("characters")
      .select("id, name, tagline, cta_text, accent_color, color_primary, avatar_url, mood_categories, personality_type, chatters_count, tags, source, is_featured, category, visible, display_order")
      .eq("visible", true)
      .or("source.is.null,source.neq.ugc")
      .order("display_order", { ascending: true });

    const { data: curatedChars, error: charError } = await charQuery;

    if (charError) {
      console.error("Failed to load characters:", charError);
      return errorResponse(500, { error: "Failed to load characters" });
    }

    const allChars = curatedChars || [];

    // --- Build sections ---

    // Waiting for you: characters with active conversations (has unread or recent messages)
    const waitingForYou: CharacterCard[] = [];
    if (isReturningUser) {
      const activeCharIds = Object.entries(userRelationships)
        .filter(([_, rel]) => rel.unread_count > 0 || rel.level > 1)
        .sort((a, b) => (b[1].unread_count || 0) - (a[1].unread_count || 0))
        .slice(0, 10)
        .map(([id]) => id);

      // Collect IDs not found in curated chars (UGC characters)
      const missingIds = activeCharIds.filter((id) => !allChars.find((c) => c.id === id));

      // Fetch missing UGC characters separately (still respect visible flag)
      const ugcCharsMap: Record<string, Record<string, unknown>> = {};
      if (missingIds.length > 0) {
        const { data: ugcChars } = await supabase
          .from("characters")
          .select("id, name, tagline, cta_text, accent_color, color_primary, avatar_url, mood_categories, personality_type, chatters_count, tags, source, visible")
          .in("id", missingIds)
          .eq("visible", true);
        for (const c of ugcChars || []) {
          ugcCharsMap[c.id as string] = c;
        }
      }

      for (const charId of activeCharIds) {
        const char = allChars.find((c) => c.id === charId) ?? ugcCharsMap[charId];
        if (char) {
          waitingForYou.push(await buildCard(supabase, char, userRelationships[charId]));
        }
      }
    }

    // Featured: apply mood filter if specified
    let featuredChars = allChars.filter((c) => {
      const cats = (c.category as string[]) || [];
      return c.is_featured || cats.includes("featured");
    });

    // If no explicit featured, take first 6 by display_order
    if (featuredChars.length === 0) {
      featuredChars = allChars.slice(0, 6);
    }

    // Apply mood filter
    if (moodFilter) {
      const moodFiltered = allChars.filter((c) => {
        const moods = (c.mood_categories as string[]) || [];
        return moods.includes(moodFilter);
      });
      if (moodFiltered.length > 0) {
        featuredChars = moodFiltered;
      }
    }

    const featured: CharacterCard[] = [];
    for (const char of featuredChars.slice(0, 12)) {
      featured.push(await buildCard(supabase, char, userRelationships[char.id as string]));
    }

    // Trending: characters with most followers/engagement (UGC)
    const { data: trendingChars } = await supabase
      .from("characters")
      .select("id, name, tagline, cta_text, accent_color, color_primary, avatar_url, mood_categories, personality_type, chatters_count, tags, source, visible, likes_count, creator_id")
      .eq("source", "ugc")
      .eq("is_public", true)
      .eq("moderation_status", "approved")
      .eq("visible", true)
      .order("popularity_score", { ascending: false })
      .limit(6);

    // Resolve creator profiles for trending characters
    const trendingCreatorIds = [...new Set(
      (trendingChars || []).map((c) => c.creator_id).filter(Boolean)
    )];
    const trendingCreatorMap: Record<string, { display_name: string; avatar_url: string | null }> = {};
    if (trendingCreatorIds.length > 0) {
      const { data: creators } = await supabase
        .from("profiles")
        .select("id, display_name, avatar_url")
        .in("id", trendingCreatorIds);
      for (const c of creators || []) {
        trendingCreatorMap[c.id] = {
          display_name: c.display_name || "Anonymous",
          avatar_url: c.avatar_url,
        };
      }
    }

    const trending: CharacterCard[] = [];
    for (const char of trendingChars || []) {
      const creator = char.creator_id
        ? (trendingCreatorMap[char.creator_id] || { display_name: "Anonymous", avatar_url: null })
        : null;
      trending.push(await buildCard(supabase, char, null, creator));
    }

    // New characters: recently added
    const { data: newChars } = await supabase
      .from("characters")
      .select("id, name, tagline, cta_text, accent_color, color_primary, avatar_url, mood_categories, personality_type, chatters_count, tags, source, visible")
      .eq("visible", true)
      .or("source.is.null,source.neq.ugc")
      .order("created_at", { ascending: false })
      .limit(6);

    const newCharacters: CharacterCard[] = [];
    for (const char of newChars || []) {
      newCharacters.push(await buildCard(supabase, char, userRelationships[(char.id as string)]));
    }

    // My characters (UGC by this user)
    const myCharacters: CharacterCard[] = [];
    if (userId) {
      const { data: myChars } = await supabase
        .from("characters")
        .select("id, name, tagline, cta_text, accent_color, color_primary, avatar_url, mood_categories, personality_type, chatters_count, tags, source, visible")
        .eq("creator_id", userId)
        .eq("source", "ugc")
        .order("created_at", { ascending: false })
        .limit(10);

      for (const char of myChars || []) {
        myCharacters.push(await buildCard(supabase, char));
      }
    }

    // Weekly challenge
    const { data: challenge } = await supabase
      .from("weekly_challenges")
      .select("id, character_id, title, description, challenge_type, clues, xp_reward, starts_at, ends_at")
      .lte("starts_at", new Date().toISOString())
      .gte("ends_at", new Date().toISOString())
      .order("starts_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    return jsonResponse({
      is_returning_user: isReturningUser,
      waiting_for_you: waitingForYou,
      featured,
      trending,
      new_characters: newCharacters,
      my_characters: myCharacters,
      weekly_challenge: challenge,
    });
  } catch (err) {
    console.error("home-feed error:", err);
    return errorResponse(500, { error: "Internal server error" });
  }
});
