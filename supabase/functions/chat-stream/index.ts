// supabase/functions/chat-stream/index.ts
// SSE streaming chat endpoint for Persona AI.
// Thin wrapper around _shared/chat_core.ts — handles JWT auth, CORS, and SSE framing.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  processChatStreaming,
  ChatCoreError,
  type ChatCoreStreamResult,
} from "../_shared/chat_core.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

interface ChatRequest {
  conversation_id?: string;
  character_id?: string;
  content: string;
  image_url?: string;
  trigger?: string;
  trigger_context?: Record<string, string>;
  suppress_selfie?: boolean;
  integration_context?: { type: string; data: string };
  photo_request?: { category: string; subcategory: string; scene_hint: string };
}

function errorResponse(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req: Request) => {
  // Handle CORS preflight
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    // --- 1. JWT verification ---
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return errorResponse(401, { error: "Missing authorization header" });
    }

    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    const token = authHeader.replace("Bearer ", "");
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser(token);

    if (authError || !user) {
      return errorResponse(401, { error: "Invalid or expired token" });
    }

    // --- 2. Parse request body ---
    const {
      conversation_id,
      character_id,
      content,
      image_url: imageUrl,
      trigger,
      trigger_context: triggerContext,
      suppress_selfie: suppressSelfie,
      integration_context: integrationContext,
      photo_request: photoRequest,
    } = (await req.json()) as ChatRequest;

    if ((!content || content.trim().length === 0) && !imageUrl && !trigger) {
      return errorResponse(400, { error: "Message content or image is required" });
    }

    if (content && content.length > 10000) {
      return errorResponse(400, { error: "Message too long (max 10,000 characters)" });
    }

    // --- 3. Process chat via core module (streaming) ---
    const streamResult: ChatCoreStreamResult = await processChatStreaming({
      userId: user.id,
      characterId: character_id,
      conversationId: conversation_id,
      content: content || "",
      imageUrl,
      trigger,
      triggerContext,
      platform: "app",
      streaming: true,
      authHeader,
      suppressSelfie: suppressSelfie ?? false,
      integrationContext: integrationContext,
      photoRequest: photoRequest,
    });

    // --- 4. Build SSE response stream ---
    const encoder = new TextEncoder();

    const sseStream = new ReadableStream({
      async start(controller) {
        try {
          // Send conversation_id as first event
          controller.enqueue(
            encoder.encode(
              `data: ${JSON.stringify({ type: "conversation_id", conversation_id: streamResult.conversationId })}\n\n`
            )
          );

          // Read the Anthropic stream and relay text deltas as SSE events
          const reader = streamResult.anthropicStream.getReader();
          const decoder = new TextDecoder();
          let buffer = "";

          while (true) {
            const { done, value } = await reader.read();
            if (done) break;

            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split("\n");
            buffer = lines.pop() ?? "";

            for (const line of lines) {
              if (!line.startsWith("data: ")) continue;
              const data = line.slice(6).trim();
              if (data === "[DONE]") continue;

              try {
                const event = JSON.parse(data);
                if (
                  event.type === "content_block_delta" &&
                  event.delta?.type === "text_delta"
                ) {
                  controller.enqueue(
                    encoder.encode(
                      `data: ${JSON.stringify({ type: "text", text: event.delta.text })}\n\n`
                    )
                  );
                }
              } catch {
                // Skip unparseable lines
              }
            }
          }

          // Wait for post-processing to complete
          const result = await streamResult.postProcess;

          // Send done event with all metadata
          controller.enqueue(
            encoder.encode(
              `data: ${JSON.stringify({
                type: "done",
                tokens_used: result.tokensUsed,
                message_count: result.messageCount,
                xp: result.xp,
                level: result.level,
                level_cap: result.levelCap,
                new_level: result.newLevel,
                milestone: result.milestone,
                daily_count: result.dailyCount,
                daily_limit: result.dailyLimit,
                memory_count: result.memoryCount,
                memory_cap: result.memoryCap,
                memory_nudge: result.memoryNudge,
                quest_hint: result.questHint,
                quest_hint_xp: result.questHintXp || undefined,
                quest_name: result.questName,
                quest_completed: result.questCompleted,
                quest_bonus_xp: result.questBonusXp,
                unlocked_features: result.unlockedFeatures.length > 0 ? result.unlockedFeatures : undefined,
                streak_days: result.streakDays,
                best_streak_days: result.bestStreakDays,
                processed_text: result.processedText,
                suggestions: result.suggestions.length > 0 ? result.suggestions : undefined,
                // Image generation fields
                image_generating: result.imageGenerating || undefined,
                image_quota_remaining: result.imageQuotaRemaining,
                image_quota_limit: result.imageQuotaLimit,
                // Integration discovery suggestions (branded bubbles for unconnected services)
                discovery_suggestions: result.discoverySuggestions.length > 0 ? result.discoverySuggestions : undefined,
                // Inline CTA card for integration connection (after discovery bubble tap)
                cta_card: result.ctaCard ?? undefined,
                // City extracted from conversation (one-time, for client confirmation)
                city_extracted: result.cityExtracted ?? undefined,
                // Spoiler check prompt (show name + state for quick-reply buttons)
                spoiler_check: result.spoilerCheck ?? undefined,
              })}\n\n`
            )
          );

          // If image generation is pending, keep the stream open
          console.log(`[STREAM] imageGenerating=${result.imageGenerating}, hasPromise=${!!result.imagePromise}`); // keep console too
          if (result.imageGenerating && result.imagePromise) {
            try {
              console.log(`[STREAM] waiting for image promise...`); // keep console too
              const imageResult = await result.imagePromise;
              console.log(`[STREAM] image promise resolved: ${imageResult ? 'OK' : 'NULL'}`); // keep console too
              if (imageResult) {
                controller.enqueue(
                  encoder.encode(
                    `data: ${JSON.stringify({
                      type: "image_ready",
                      image_url: imageResult.imageUrl,
                      generation_id: imageResult.generationId,
                    })}\n\n`
                  )
                );
              } else {
                controller.enqueue(
                  encoder.encode(
                    `data: ${JSON.stringify({
                      type: "image_error",
                      error: "Image generation failed",
                    })}\n\n`
                  )
                );
              }
            } catch (imgErr) {
              console.error("Image generation error:", imgErr);
              controller.enqueue(
                encoder.encode(
                  `data: ${JSON.stringify({
                    type: "image_error",
                    error: "Image generation failed",
                  })}\n\n`
                )
              );
            }
          }

          controller.close();
        } catch (err) {
          console.error("Stream error:", err);
          // Log to DB so we can actually see the error
          try {
            const sb = (await import("https://esm.sh/@supabase/supabase-js@2")).createClient(
              Deno.env.get("SUPABASE_URL")!,
              Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
            );
            await sb.from("debug_log").insert({
              tag: "STREAM_CRASH",
              message: String(err),
              data: { stack: (err as Error)?.stack?.slice(0, 500) ?? null },
            });
          } catch { /* logging itself failed */ }
          controller.enqueue(
            encoder.encode(
              `data: ${JSON.stringify({ type: "error", error: "Stream interrupted" })}\n\n`
            )
          );
          controller.close();
        }
      },
    });

    return new Response(sseStream, {
      headers: {
        ...corsHeaders,
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      },
    });
  } catch (err) {
    if (err instanceof ChatCoreError) {
      return errorResponse(err.status, err.body);
    }
    console.error("Unhandled error:", err);
    try {
      const sb = (await import("https://esm.sh/@supabase/supabase-js@2")).createClient(
        Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
      );
      await sb.from("debug_log").insert({
        tag: "UNHANDLED_500",
        message: String(err),
        data: { stack: (err as Error)?.stack?.slice(0, 500) ?? null },
      });
    } catch { /* never fail on logging */ }
    return errorResponse(500, { error: "Internal server error" });
  }
});
