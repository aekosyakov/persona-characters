// supabase/functions/youtube-batch/index.ts
//
// Weekly batch job: extract hidden interests from YouTube watch history.
//
// Algorithm (spec C1 YouTube):
// 1. For each user with YouTube connected:
//    a. Fetch liked videos + subscriptions from youtube_context_cache
//    b. Cluster by channel → topic keywords
//    c. Filter: <3 videos = noise, >5 = sustained interest
//    d. LLM (Haiku) extracts top 5 topics as 2-3 word labels
//    e. Confidence: >10/month = HIGH, 5-10 = MEDIUM, <5 = LOW
// 2. Upsert into youtube_derived_interests (max 5 per user)
//
// Trigger: cron (weekly, e.g. Sunday 3am UTC)
// Auth: service_role only

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { isServiceRole } from "../_shared/is_service_role.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANTHROPIC_API_KEY = Deno.env.get("ANTHROPIC_API_KEY")!;

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

Deno.serve(async (req) => {
  // Only allow POST (cron trigger) or GET (health check)
  if (req.method === "GET") {
    return new Response(JSON.stringify({ status: "ok", function: "youtube-batch" }), {
      headers: { "Content-Type": "application/json" },
    });
  }

  // Auth: cron-only. Reject anything not carrying the service-role key so the
  // full-population YouTube refresh (Claude + YouTube quota) can't be triggered
  // by anonymous callers.
  if (!isServiceRole(req)) {
    return new Response(JSON.stringify({ error: "Forbidden: internal use only" }), {
      status: 403,
      headers: { "Content-Type": "application/json" },
    });
  }

  try {
    const results = await processAllUsers();
    return new Response(JSON.stringify({ processed: results.processed, errors: results.errors }), {
      headers: { "Content-Type": "application/json" },
    });
  } catch (error) {
    console.error("youtube-batch error:", error);
    return new Response(JSON.stringify({ error: String(error) }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
});

// ── Main processing ────────────────────────────────────

interface ProcessResult {
  processed: number;
  errors: number;
}

async function processAllUsers(): Promise<ProcessResult> {
  // Find users with YouTube connected
  const { data: youtubeUsers } = await supabase
    .from("user_integrations")
    .select("user_id")
    .eq("integration_type", "youtube")
    .eq("enabled", true);

  if (!youtubeUsers || youtubeUsers.length === 0) {
    return { processed: 0, errors: 0 };
  }

  let processed = 0;
  let errors = 0;

  for (const row of youtubeUsers) {
    try {
      await processUser(row.user_id);
      processed++;
    } catch (error) {
      console.error(`youtube-batch error for user ${row.user_id}:`, error);
      errors++;
    }
  }

  return { processed, errors };
}

async function processUser(userId: string): Promise<void> {
  // 1. Read cached YouTube data
  const { data: cache } = await supabase
    .from("youtube_context_cache")
    .select("context_json")
    .eq("user_id", userId)
    .maybeSingle();

  if (!cache?.context_json) return;

  const ctx = cache.context_json as {
    subscriptions?: Array<{ title: string; description?: string }>;
    recentLiked?: Array<{ title: string; channelTitle?: string }>;
    categories?: string[];
  };

  // 2. Build channel → video clusters
  const channelVideos = new Map<string, string[]>();
  const allTitles: string[] = [];

  if (ctx.recentLiked) {
    for (const video of ctx.recentLiked) {
      const channel = video.channelTitle ?? "unknown";
      const existing = channelVideos.get(channel) ?? [];
      existing.push(video.title);
      channelVideos.set(channel, existing);
      allTitles.push(`${video.title} [${channel}]`);
    }
  }

  // Include subscription titles as signals
  if (ctx.subscriptions) {
    for (const sub of ctx.subscriptions) {
      allTitles.push(`[Subscribed: ${sub.title}] ${sub.description ?? ""}`);
    }
  }

  if (allTitles.length < 5) return; // not enough data

  // 3. Filter clusters: <3 videos per channel = noise
  const significantChannels: string[] = [];
  for (const [channel, videos] of channelVideos) {
    if (videos.length >= 3) {
      significantChannels.push(`${channel} (${videos.length} videos): ${videos.slice(0, 5).join(", ")}`);
    }
  }

  // 4. LLM topic extraction
  const topics = await extractTopics(allTitles, significantChannels, ctx.categories ?? []);
  if (topics.length === 0) return;

  // 5. Upsert into youtube_derived_interests (max 5)
  for (const topic of topics.slice(0, 5)) {
    await supabase
      .from("youtube_derived_interests")
      .upsert(
        {
          user_id: userId,
          topic: topic.topic,
          topic_en: topic.topicEn,
          confidence: topic.confidence,
          video_count: topic.videoCount,
          last_updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id,topic" },
      );
  }

  // 6. Remove old topics beyond top 5
  const { data: allTopics } = await supabase
    .from("youtube_derived_interests")
    .select("id, last_updated_at")
    .eq("user_id", userId)
    .order("last_updated_at", { ascending: false });

  if (allTopics && allTopics.length > 5) {
    const toDelete = allTopics.slice(5).map((t: { id: string }) => t.id);
    await supabase.from("youtube_derived_interests").delete().in("id", toDelete);
  }
}

// ── LLM Topic Extraction ──────────────────────────────

interface ExtractedTopic {
  topic: string;
  topicEn: string;
  confidence: "high" | "medium" | "low";
  videoCount: number;
}

async function extractTopics(
  allTitles: string[],
  significantChannels: string[],
  categories: string[],
): Promise<ExtractedTopic[]> {
  const prompt = `Analyze this YouTube activity and extract 3-5 hidden interests — topics the user is genuinely curious about but might not discuss openly.

Video titles and channels:
${allTitles.slice(0, 40).join("\n")}

Significant channels (3+ videos):
${significantChannels.join("\n") || "None"}

YouTube categories: ${categories.join(", ") || "Unknown"}

Rules:
- Extract TOPICS, not channel names. "Ancient civilizations" not "History Channel".
- Focus on HIDDEN/niche interests — things the user probably doesn't discuss with everyone.
- Skip generic categories like "music videos", "comedy", "news" — everyone watches those.
- Each topic should be 2-4 words, specific enough to start a conversation.
- For controversial topics (conspiracy theories, etc.), note them but mark low confidence.

Return ONLY valid JSON array, no markdown:
[{"topic": "topic in user's likely language", "topic_en": "english version", "video_count": estimated_number, "confidence": "high|medium|low"}]

Confidence rules:
- high: >10 videos clearly about this topic, consistent pattern
- medium: 5-10 videos, or pattern is recent (<2 weeks)
- low: <5 videos, or topic is controversial/speculative`;

  try {
    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: "claude-haiku-4-5-20251001",
        max_tokens: 500,
        messages: [{ role: "user", content: prompt }],
      }),
    });

    if (!response.ok) {
      console.error(`Anthropic API error: ${response.status}`);
      return [];
    }

    const result = await response.json();
    const text = result.content?.[0]?.text?.trim();
    if (!text) return [];

    // Parse JSON — handle potential markdown wrapping
    const jsonStr = text.replace(/^```json?\n?/, "").replace(/\n?```$/, "").trim();
    const parsed = JSON.parse(jsonStr) as Array<{
      topic: string;
      topic_en: string;
      video_count: number;
      confidence: string;
    }>;

    return parsed
      .filter((t) => t.topic && t.confidence)
      .map((t) => ({
        topic: t.topic,
        topicEn: t.topic_en ?? t.topic,
        videoCount: t.video_count ?? 0,
        confidence: (["high", "medium", "low"].includes(t.confidence)
          ? t.confidence
          : "low") as "high" | "medium" | "low",
      }));
  } catch (error) {
    console.error("Topic extraction failed:", error);
    return [];
  }
}
