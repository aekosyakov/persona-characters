// supabase/functions/generate-integration-insights/index.ts
//
// Generates Claude-powered insights for integration popups.
// Called lazily (user opens popup) or daily by cron.
//
// POST { user_id, character_id, integration_type, force? }
// Returns: { take, cards[], whisper, stats[] }

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANTHROPIC_API_KEY = Deno.env.get("ANTHROPIC_API_KEY")!;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// ── Helpers ────────────────────────────────────────────

async function hashData(data: unknown): Promise<string> {
  const encoder = new TextEncoder();
  const hashBuffer = await crypto.subtle.digest("SHA-256", encoder.encode(JSON.stringify(data)));
  return Array.from(new Uint8Array(hashBuffer)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

// ── Data Fetching (real tables) ────────────────────────

// deno-lint-ignore no-explicit-any
type Supabase = any;

async function getIntegrationData(supabase: Supabase, userId: string, type: string): Promise<unknown> {
  switch (type) {
    case "music": {
      const { data: history } = await supabase
        .from("music_listening_history")
        .select("track_title, artist, album, mood_tags, recorded_at")
        .eq("user_id", userId)
        .order("recorded_at", { ascending: false })
        .limit(50);

      const { data: musicInt } = await supabase
        .from("user_integrations")
        .select("context_data")
        .eq("user_id", userId)
        .eq("integration_type", "apple_music")
        .maybeSingle();

      const ctx = (musicInt?.context_data ?? {}) as Record<string, unknown>;
      return {
        tracks: history ?? [],
        top_artists: ctx.top_artists ?? [],
        now_playing: ctx.now_playing ?? null,
      };
    }

    case "youtube": {
      const { data: cache } = await supabase
        .from("youtube_context_cache")
        .select("context_json")
        .eq("user_id", userId)
        .maybeSingle();
      return cache?.context_json ?? null;
    }

    case "reminders": {
      const { data: int } = await supabase
        .from("user_integrations")
        .select("context_data")
        .eq("user_id", userId)
        .eq("integration_type", "apple_reminders")
        .maybeSingle();
      return int?.context_data ?? null;
    }

    case "twitch": {
      const { data: cache } = await supabase
        .from("twitch_context_cache")
        .select("context_json")
        .eq("user_id", userId)
        .order("fetched_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      return cache?.context_json ?? null;
    }

    case "tv_shows": {
      const { data: shows } = await supabase
        .from("user_watchlist")
        .select("show_name, show_status, genres, network")
        .eq("user_id", userId)
        .eq("is_active", true);
      return shows ?? [];
    }

    case "events": {
      const { findNearbyEvents } = await import("../_shared/concert_context.ts");
      return await findNearbyEvents(supabase, userId, 100);
    }

    default:
      return null;
  }
}

// ── Type-Specific JSON Schema ──────────────────────────

function getTypeSpecificSchema(type: string): string {
  switch (type) {
    case "music":
      return `EXTRA FIELDS for music (add to root JSON):
"listening_bars": [{"hour": "06", "value": 5}, {"hour": "09", "value": 10}, ...] — 8 bars for hours 06,09,12,15,18,21,00,03. Value = estimated % of listening at that hour based on recorded_at timestamps. Highlight peak hours.
"day_mood": "1 word mood summary of their recent listening (e.g. nostalgic, chaotic, chill, intense)"
"recommendations": [{"track": "song name", "artist": "artist name", "why": "3-5 words why"}] — 5-8 tracks YOU would recommend based on their taste. Real songs only. MINIMUM 5.`;

    case "youtube":
      return `EXTRA FIELDS for youtube (add to root JSON):
"worlds": [{"label": "category name", "count": number, "pct": number, "color": "hex"}] — group subscriptions into 4-5 thematic worlds. pct must sum to 100. Colors: tech=#FF0000, history=#E8A838, music=#E84393, russian=#8B5CF6, other=rgba(255,255,255,0.15).
"language_split": {"primary": "english", "primary_pct": 70, "secondary": "russian", "secondary_pct": 30} — estimate from channel names/content.
"recommendations": [{"name": "channel name", "why": "3-5 words"}] — 3-5 channels they'd like. MINIMUM 3.`;

    case "tv_shows":
      return `EXTRA FIELDS for tv_shows (add to root JSON):
"groups": [{"emoji": "one emoji", "title": "2-3 words", "shows": ["show1", "show2"]}] — group shows into 2-3 thematic clusters (e.g. dark, comfort, guilty pleasure). Each show appears in exactly one group.
"genres": [{"label": "genre", "count": number, "color": "hex"}] — aggregate genres from data. Colors: crime=#EF4444, comedy=#34D399, history=#E8A838, romance=#E84393.
"recommendations": [{"name": "show name", "why": "3-5 words"}] — 3-5 shows they'd like. MINIMUM 3.`;

    case "twitch":
      return `EXTRA FIELDS for twitch (add to root JSON):
"recommendations": [{"name": "streamer name", "why": "3-5 words"}] — 3-5 streamers they'd like. MINIMUM 3.`;

    case "reminders":
      return `EXTRA FIELDS for reminders (add to root JSON):
"overdue_count": number — count of items past their due date.
"completion_rate": "X/Y" — completed vs total.`;

    case "events":
      return `EXTRA FIELDS for events (add to root JSON):
"pick": {"name": "event name", "date": "date", "venue": "venue", "why": "1 sentence why YOU chose this for them"} — your personal recommendation from the events list.
"recommendations": [{"name": "event", "date": "date", "venue": "venue"}] — 3-5 other events nearby. MINIMUM 3.`;

    default:
      return "";
  }
}

// ── Prompt Builder ─────────────────────────────────────

function buildPrompt(opts: {
  rawData: unknown;
  characterName: string;
  systemPrompt: string;
  level: number;
  mode: string;
  integrationType: string;
  language: string;
  version: number;
  previousInsights: unknown;
  feedback: { reaction: string; insight_title: string }[];
}): string {
  const { rawData, characterName, systemPrompt, level, mode, integrationType, language, version, previousInsights, feedback } = opts;

  const charCtx = `You are ${characterName}.\n${(systemPrompt ?? "").slice(0, 400)}\nCommunication style: casual, lowercase, intimate. You're a companion, not an assistant.`;

  const relCtx = `Relationship level: ${level}/100. Mode: ${mode}.\n${level > 30 ? "You know this person well. Be direct and personal." : "You're still getting to know them. Be curious, not presumptuous."}`;

  const prevCtx = previousInsights
    ? `Your previous insights (DO NOT repeat):\n${JSON.stringify((previousInsights as Record<string, unknown>).cards ?? [], null, 2).slice(0, 500)}\n${version > 1 ? `This is version ${version}. Reference previous: "я уже замечала...", "помнишь, я говорила про..."` : ""}`
    : "This is your FIRST time seeing their data. Be curious and exploratory.";

  const feedbackCtx = feedback.length > 0
    ? `User reactions:\n${feedback.map((f) => `- "${f.insight_title}": ${f.reaction === "hit" ? "accurate" : "missed"}`).join("\n")}\n${feedback.some((f) => f.reaction === "miss") ? "Some theories were wrong. Be less certain, more curious." : "Your observations landed well."}`
    : "";

  return `${charCtx}

${relCtx}

Here is the user's ${integrationType} data:
${JSON.stringify(rawData, null, 2)}

${prevCtx}

${feedbackCtx}

Language: ${language}

Analyze this data and respond ONLY with valid JSON (no markdown, no backticks).

BASE FIELDS (always include):
{
  "take": "1 sentence. casual, punchy, in character.",
  "cards": [{"emoji": "one emoji", "title": "2-4 words", "body": "2 lines separated by \\n, max 25 words each"}],
  "whisper": "1 sentence. ends with ?",
  "stats": [{"value": "number or 1 word", "label": "max 2 words"}],
  "chat_hook": {"question": "a provocative question about the data that invites discussion", "options": ["option1", "option2", "option3"]},
  "cta_text": "contextual call-to-action for the chat button, e.g. 'расскажи мне про свой ночной плейлист'"
}

${getTypeSpecificSchema(integrationType)}

HARD LIMITS:
- Exactly 2 cards. Card body: 2 lines, max 25 words each.
- Stats: exactly 3. Label max 2 words.
- Take: 1 sentence. Whisper: 1 sentence.
- chat_hook.question: provocative, personal, about a contrast or choice you noticed. 2-3 short options.
- cta_text: specific to what you found interesting, not generic. Max 6 words.
- All text in ${language}. Casual, lowercase.
- ${mode === "flirt" ? "Subtle romantic undertone." : ""}
- Cards about WHO the user is, not WHAT the data says.
- Each card: DIFFERENT observation angle.

BANNED: "я могу ошибаться", "у меня есть теория", "у меня ощущение", "похоже ты из тех"

TONE — vary across take/cards/whisper/chat_hook: teasing, conspiratorial, direct, playful, tender`.trim();
}

// ── Main Handler ───────────────────────────────────────

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const { user_id, character_id, integration_type, force } = await req.json();

    if (!user_id || !character_id || !integration_type) {
      return jsonResponse({ error: "Missing required fields" }, 400);
    }

    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

    // ── 1. Check cache ──
    const { data: cached } = await supabase
      .from("integration_insights")
      .select("id, insights_json, generated_at, expires_at, data_hash, version, previous_insights_json")
      .eq("user_id", user_id)
      .eq("character_id", character_id)
      .eq("integration_type", integration_type)
      .maybeSingle();

    if (!force && cached && new Date(cached.expires_at) > new Date()) {
      return jsonResponse(cached.insights_json);
    }

    // ── 2. Get raw data ──
    const rawData = await getIntegrationData(supabase, user_id, integration_type);
    if (!rawData || (Array.isArray(rawData) && rawData.length === 0)) {
      return jsonResponse({ error: "No data for this integration" }, 404);
    }

    // ── 3. Check data hash — skip if unchanged ──
    const dataHash = await hashData(rawData);
    if (!force && cached?.data_hash === dataHash) {
      await supabase
        .from("integration_insights")
        .update({ expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString() })
        .eq("id", cached.id);
      return jsonResponse(cached.insights_json);
    }

    // ── 4. Load character + relationship ──
    const { data: character } = await supabase
      .from("characters")
      .select("name, system_prompt")
      .eq("id", character_id)
      .single();

    if (!character) return jsonResponse({ error: "Character not found" }, 404);

    const { data: relationship } = await supabase
      .from("relationship_levels")
      .select("level, mode")
      .eq("user_id", user_id)
      .eq("character_id", character_id)
      .maybeSingle();

    // ── 5. Detect language ──
    const { data: convs } = await supabase
      .from("conversations")
      .select("id")
      .eq("user_id", user_id)
      .eq("character_id", character_id)
      .limit(1)
      .maybeSingle();

    let language = "en";
    if (convs?.id) {
      const { data: msgs } = await supabase
        .from("messages")
        .select("content")
        .eq("conversation_id", convs.id)
        .eq("role", "user")
        .order("created_at", { ascending: false })
        .limit(3);
      const text = (msgs ?? []).map((m: { content: string }) => m.content).join(" ");
      if (/[а-яА-ЯёЁ]/.test(text)) language = "ru";
    }

    // ── 6. Get feedback on previous insights ──
    const feedback: { reaction: string; insight_title: string }[] = [];
    if (cached?.id) {
      const { data: fb } = await supabase
        .from("integration_feedback")
        .select("reaction, insight_title")
        .eq("insight_id", cached.id)
        .order("created_at", { ascending: false })
        .limit(10);
      if (fb) feedback.push(...fb);
    }

    // ── 7. Build prompt + call Claude ──
    const prompt = buildPrompt({
      rawData,
      characterName: character.name,
      systemPrompt: character.system_prompt ?? "",
      level: relationship?.level ?? 1,
      mode: relationship?.mode ?? "friend",
      integrationType: integration_type,
      language,
      version: (cached?.version ?? 0) + 1,
      previousInsights: cached?.previous_insights_json ?? cached?.insights_json ?? null,
      feedback,
    });

    const claudeRes = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: "claude-sonnet-4-6",
        max_tokens: 1200,
        messages: [{ role: "user", content: prompt }],
      }),
    });

    if (!claudeRes.ok) {
      const err = await claudeRes.text();
      console.error("Claude API error:", err);
      // Return stale cache if available
      if (cached?.insights_json) return jsonResponse(cached.insights_json);
      return jsonResponse({ error: "Generation failed" }, 500);
    }

    const claudeResult = await claudeRes.json();
    const responseText = claudeResult.content?.[0]?.text ?? "";

    // ── 8. Parse + validate ──
    let insights;
    try {
      const clean = responseText.replace(/```json\n?|```\n?/g, "").trim();
      insights = JSON.parse(clean);
    } catch {
      console.error("Parse error:", responseText.slice(0, 300));
      if (cached?.insights_json) return jsonResponse(cached.insights_json);
      return jsonResponse({ error: "Parse error" }, 500);
    }

    if (!insights.take || !insights.cards || !insights.whisper || !insights.stats) {
      console.error("Invalid structure:", JSON.stringify(insights).slice(0, 300));
      if (cached?.insights_json) return jsonResponse(cached.insights_json);
      return jsonResponse({ error: "Invalid structure" }, 500);
    }

    // ── 9. Cache ──
    const newVersion = (cached?.version ?? 0) + 1;

    await supabase
      .from("integration_insights")
      .upsert({
        user_id,
        character_id,
        integration_type,
        insights_json: insights,
        data_hash: dataHash,
        version: newVersion,
        previous_insights_json: cached?.insights_json ?? null,
        generated_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      }, {
        onConflict: "user_id,character_id,integration_type",
      });

    return jsonResponse(insights);
  } catch (err) {
    console.error("Unhandled error:", err);
    return jsonResponse({ error: "Internal error" }, 500);
  }
});
