// supabase/functions/get-music-opinion/index.ts
// Returns a character's opinion about the user's current track + similar track suggestions.
// Single Haiku call, structured JSON output.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANTHROPIC_API_KEY = Deno.env.get("ANTHROPIC_API_KEY")!;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

interface OpinionRequest {
  characterId: string;
  trackTitle: string;
  trackArtist: string;
  trackAlbum?: string;
  /** ISO 639-1 code detected from the user's recent chat messages. */
  language?: string;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function errorResponse(error: string, status: number): Response {
  return jsonResponse({ error }, status);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    // --- 1. JWT verification ---
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return errorResponse("Missing authorization header", 401);
    }

    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    const token = authHeader.replace("Bearer ", "");
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser(token);

    if (authError || !user) {
      return errorResponse("Invalid or expired token", 401);
    }

    // --- 2. Parse request ---
    const body = (await req.json()) as OpinionRequest;
    const { characterId, trackTitle, trackArtist, trackAlbum, language } = body;

    if (!characterId || !trackTitle || !trackArtist) {
      return errorResponse(
        "characterId, trackTitle, and trackArtist are required",
        400
      );
    }

    // --- 3. Load character data ---
    const { data: character, error: charError } = await supabase
      .from("characters")
      .select("name, occupation, voice_style, personality")
      .eq("id", characterId)
      .single();

    if (charError || !character) {
      return errorResponse("Character not found", 404);
    }

    const personalityTraits =
      (character.personality as { core_traits?: string[] } | null)
        ?.core_traits ?? [];

    // --- 3b. Load communication style (if active) ---
    let styleInstruction = "";
    try {
      const { data: userStyle } = await supabase
        .from("user_character_styles")
        .select("style_id")
        .eq("user_id", user.id)
        .eq("character_id", characterId)
        .maybeSingle();
      if (userStyle?.style_id) {
        const { data: style } = await supabase
          .from("communication_styles")
          .select("name, description, examples")
          .eq("id", userStyle.style_id)
          .eq("is_active", true)
          .maybeSingle();
        if (style) {
          const examples = style.examples as Record<string, string[]> | null;
          const langKey = (language === "ru" ? "ru_f" : "en");
          const pool = examples?.[langKey] ?? examples?.["en"] ?? [];
          const sampled = [...pool].sort(() => Math.random() - 0.5).slice(0, 6);
          if (sampled.length > 0) {
            styleInstruction = `\n\nCOMMUNICATION STYLE: ${style.name} — ${style.description}. Your opinion MUST sound like these examples:\n${sampled.map(e => `- "${e}"`).join("\n")}\nWrite the opinion in this style.`;
          }
        }
      }
    } catch { /* non-critical */ }

    // --- 3c. Load Apple Music enrichment context (top artists, recent tracks,
    //         playlists, recommendations) so the opinion can reference the
    //         user's broader taste, not just react in isolation.
    let tasteContext = "";
    try {
      const { data: musicInt } = await supabase
        .from("user_integrations")
        .select("context_data")
        .eq("user_id", user.id)
        .eq("integration_type", "apple_music")
        .maybeSingle();

      const ctx = (musicInt?.context_data ?? {}) as Record<string, unknown>;
      const topArtists = (ctx.top_artists as string[] | undefined) ?? [];
      const topTracks = (ctx.top_tracks as string[] | undefined) ?? [];
      const playlistNames = (ctx.playlist_names as string[] | undefined) ?? [];
      const recentTracks =
        (ctx.recent_tracks as Array<{ title?: string; artist?: string }> | undefined) ?? [];
      const recommendations =
        (ctx.recommendations as Array<{ track?: string; artist?: string }> | undefined) ?? [];

      const parts: string[] = [];
      if (topArtists.length > 0) {
        parts.push(`Their top artists overall: ${topArtists.slice(0, 6).join(", ")}.`);
      }
      if (topTracks.length > 0) {
        parts.push(`Most-played tracks: ${topTracks.slice(0, 4).join("; ")}.`);
      }
      if (recentTracks.length > 0) {
        const recentArtists = [
          ...new Set(recentTracks.map((t) => t.artist).filter(Boolean)),
        ].slice(0, 5);
        if (recentArtists.length > 0) {
          parts.push(`Recently played a lot of ${recentArtists.join(", ")}.`);
        }
      }
      if (playlistNames.length > 0) {
        const named = playlistNames.filter((n) => n && n.length > 0).slice(0, 5);
        if (named.length > 0) {
          parts.push(`Has playlists named: ${named.map((n) => `"${n}"`).join(", ")}.`);
        }
      }
      if (recommendations.length > 0) {
        const recs = recommendations
          .slice(0, 3)
          .map((r) => `${r.track ?? "?"} by ${r.artist ?? "?"}`)
          .join("; ");
        parts.push(`Apple Music currently recommends them: ${recs}.`);
      }

      if (parts.length > 0) {
        tasteContext =
          `\n\nUSER'S MUSIC TASTE CONTEXT (use this to make your opinion personal — reference how this track fits or contrasts with their broader taste):\n${parts.join(" ")}`;
      }
    } catch (e) {
      console.warn("[get-music-opinion] taste context fetch failed:", e);
    }

    // --- 4. Call Haiku ---
    const trackDesc = trackAlbum
      ? `"${trackTitle}" by ${trackArtist} (album: ${trackAlbum})`
      : `"${trackTitle}" by ${trackArtist}`;

    const langCode = language && language !== "en" ? language : null;
    const langInstruction = langCode
      ? `\n\nIMPORTANT: Write your opinion in ${langCode === "ru" ? "Russian" : langCode}. Track titles and artist names in "similar" stay in their original language.`
      : "";

    const systemPrompt = `You are ${character.name}, a ${character.occupation ?? "creative person"}.
Voice: ${character.voice_style ?? "casual and warm"}. Traits: ${personalityTraits.join(", ") || "friendly"}.${styleInstruction}${tasteContext}

Track: ${trackDesc}

Return valid JSON only. No markdown.

{
  "opinion": "Your genuine take on this track — max 2 short sentences, under 200 characters total. Reference the artist's style, era, or vibe. Be specific, opinionated, passionate. Stay in character. No emojis, no filler like 'oh nice choice'.",
  "similar": [
    {"title": "...", "artist": "..."},
    {"title": "...", "artist": "..."},
    {"title": "...", "artist": "..."},
    {"title": "...", "artist": "..."},
    {"title": "...", "artist": "..."}
  ]
}

"similar" = 5 tracks the user would like based on this track. Same vibe/genre/era, different artists preferred. Real tracks only.${langInstruction}`;

    console.log(
      `[get-music-opinion] char=${characterId} track="${trackTitle}" by "${trackArtist}" lang=${language ?? "en"}`
    );

    const anthropicResponse = await fetch(
      "https://api.anthropic.com/v1/messages",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": ANTHROPIC_API_KEY,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model: "claude-haiku-4-5-20251001",
          max_tokens: 500,
          messages: [
            {
              role: "user",
              content: "React to this track and suggest similar ones.",
            },
          ],
          system: systemPrompt,
        }),
      }
    );

    if (!anthropicResponse.ok) {
      const errBody = await anthropicResponse.text();
      console.error("[get-music-opinion] Anthropic API error:", errBody);
      return errorResponse("AI service error", 502);
    }

    const anthropicData = await anthropicResponse.json();
    const rawText = anthropicData.content?.[0]?.text?.trim() ?? "{}";

    // --- 5. Parse JSON response ---
    let parsed: { opinion?: string; similar?: { title: string; artist: string }[] };
    try {
      const cleaned = rawText
        .replace(/```json?\n?/g, "")
        .replace(/```\n?/g, "")
        .trim();
      parsed = JSON.parse(cleaned);
    } catch (parseError) {
      console.error("[get-music-opinion] JSON parse failed:", parseError, "Raw:", rawText);
      // Fallback: treat entire response as opinion text
      parsed = { opinion: rawText.slice(0, 100), similar: [] };
    }

    const rawOpinion = typeof parsed.opinion === "string"
      ? parsed.opinion.slice(0, 500)
      : "";
    // Truncate at the last sentence boundary to avoid mid-word cuts.
    const opinion = rawOpinion.length >= 500
      ? (rawOpinion.slice(0, rawOpinion.lastIndexOf(". ") + 1) || rawOpinion)
      : rawOpinion;

    const similar = Array.isArray(parsed.similar)
      ? parsed.similar
          .filter((s) => s && typeof s.title === "string" && typeof s.artist === "string")
          .slice(0, 5)
          .map((s) => ({
            title: String(s.title).slice(0, 100),
            artist: String(s.artist).slice(0, 100),
          }))
      : [];

    if (!opinion) {
      return errorResponse("Empty AI response", 502);
    }

    console.log(
      `[get-music-opinion] Success: opinion=${opinion.length}ch, similar=${similar.length}`
    );

    return jsonResponse({
      opinion,
      similar,
      characterName: character.name,
    });
  } catch (err) {
    console.error("[get-music-opinion] Unhandled error:", err);
    return errorResponse("Internal server error", 500);
  }
});
