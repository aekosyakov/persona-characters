// supabase/functions/chat-stream/index.ts
// SSE streaming chat endpoint for Persona AI.
// Thin wrapper around _shared/chat_core.ts — handles JWT auth, CORS, and SSE framing.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  processChatStreaming,
  ChatCoreError,
  type ChatCoreStreamResult,
} from "../_shared/chat_core.ts";
import { createEdgeLogger } from "../_shared/edge_log.ts";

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
  /** When the user tapped a typed suggestion chip (photo/music/tv/etc),
   *  this carries the chip's action type. Server uses it to add a one-line
   *  hint to the system prompt so the model fills the matching structured
   *  field reliably (currently consumed only for chip_type === "photo" →
   *  nudges the model to fill photo.subject from the chip text). */
  chip_type?: string;
  pickup?: boolean;
  /** Active app locale at send time. Authoritative override for the
   *  language used in chips, system-prompt instruction, and personality/
   *  style example pools — see ChatCoreRequest.appLanguage. Optional;
   *  the server falls back to a Cyrillic-regex on the message text. */
  app_language?: "en" | "ru";
  /** Client-issued idempotency key (UUID v4). Minted once per send
   *  action; passed by both this request and the parallel direct
   *  saveUserMessage insert path the client uses during streaming. Server
   *  routes it into safeInsertUserMessage which dedups via partial
   *  UNIQUE (conversation_id, client_message_id). Optional — older
   *  clients fall back to the content-window dedup. */
  client_message_id?: string;
  /** Wall-clock time the user tapped Send (ISO 8601 UTC). When set, the
   *  server stamps the user-row's `created_at` with this value so rapid
   *  sequential taps preserve order across DB reloads even when Postgres
   *  `now()` collapses them into the same microsecond. Mirrors the
   *  `createdAt: tapTime` the client already passes to its direct
   *  saveUserMessage path. */
  client_created_at?: string;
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

  const edgeLog = createEdgeLogger("chat-stream", req);
  await edgeLog.entry();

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
      chip_type: chipType,
      pickup,
      app_language: appLanguage,
      client_message_id: clientMessageId,
      client_created_at: clientCreatedAt,
    } = (await req.json()) as ChatRequest;

    if ((!content || content.trim().length === 0) && !imageUrl && !trigger && !pickup) {
      return errorResponse(400, { error: "Message content or image is required" });
    }

    if (content && content.length > 10000) {
      return errorResponse(400, { error: "Message too long (max 10,000 characters)" });
    }

    // Visibility log: capture what the client sent for the photo path so
    // mismatches between content (free-text) and photoRequest (menu pick)
    // are debuggable. Triggered the 2026-05-07 selfie-misclassification
    // investigation: client was sending photo_request for free-text taps
    // and the server bypassed the LLM classifier silently.
    void Promise.resolve(supabase.from("debug_log").insert({
      tag: "CHAT_REQ",
      message: `content="${(content ?? "").slice(0, 80)}" pr=${photoRequest ? `${photoRequest.category}/${photoRequest.subcategory}` : "—"} chipType=${chipType ?? "—"} trigger=${trigger ?? "—"}`,
      data: {
        user: user.id.slice(0, 8),
        char: character_id,
        content_len: (content ?? "").length,
        has_image: !!imageUrl,
        photoRequest: photoRequest ?? null,
        chipType: chipType ?? null,
        trigger: trigger ?? null,
      },
    })).catch(() => {});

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
      chipType: chipType,
      pickup: pickup ?? false,
      appLanguage: appLanguage,
      clientMessageId: clientMessageId,
      clientCreatedAt: clientCreatedAt,
    });

    // --- 4. Build SSE response stream ---
    const encoder = new TextEncoder();

    const sseStream = new ReadableStream({
      async start(controller) {
        let closed = false;

        /** Safe enqueue — no-op if controller already closed */
        function send(data: Uint8Array) {
          if (closed) return;
          try { controller.enqueue(data); } catch { closed = true; }
        }
        /** Safe close */
        function finish() {
          if (closed) return;
          closed = true;
          try { controller.close(); } catch { /* already closed */ }
        }

        try {
          // Send conversation_id as first event
          send(encoder.encode(
            `data: ${JSON.stringify({ type: "conversation_id", conversation_id: streamResult.conversationId })}\n\n`
          ));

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
                  send(encoder.encode(
                    `data: ${JSON.stringify({ type: "text", text: event.delta.text })}\n\n`
                  ));
                }
              } catch {
                // Skip unparseable lines
              }
            }
          }

          // Wait for post-processing to complete
          const result = await streamResult.postProcess;

          // Send done event with all metadata
          send(encoder.encode(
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
              unlocked_features: result.unlockedFeatures.length > 0 ? result.unlockedFeatures : undefined,
              streak_days: result.streakDays,
              best_streak_days: result.bestStreakDays,
              processed_text: result.processedText,
              suggestions: result.suggestions.length > 0 ? result.suggestions : undefined,
              // Image generation fields
              image_generating: result.imageGenerating || undefined,
              // ID of the placeholder messages row that will receive the
              // image_url via UPDATE once generate-photo finishes. Client
              // subscribes to messages via Realtime and swaps the bubble.
              pending_message_id: result.pendingMessageId ?? undefined,
              pending_generation_id: result.pendingGenerationId ?? undefined,
              image_quota_remaining: result.imageQuotaRemaining,
              image_quota_limit: result.imageQuotaLimit,
              // Photo credits granted as part of a level-up that fired this
              // turn (drip / milestone). Authoritative new_balance from the
              // grant RPC — already reflected in `image_quota_remaining`.
              // Surfaced separately so the client can show a "+N photo
              // credits" toast tied to the level-up celebration.
              photo_credits_granted: result.photoCreditsGranted
                ? {
                  delta: result.photoCreditsGranted.delta,
                  reason: result.photoCreditsGranted.reason,
                  new_balance: result.photoCreditsGranted.newBalance,
                }
                : undefined,
              // Integration discovery suggestions (branded bubbles for unconnected services)
              discovery_suggestions: result.discoverySuggestions.length > 0 ? result.discoverySuggestions : undefined,
              // Inline CTA card for integration connection (after discovery bubble tap)
              cta_card: result.ctaCard ?? undefined,
              // City extracted from conversation (one-time, for client confirmation)
              city_extracted: result.cityExtracted ?? undefined,
              // Spoiler check prompt (show name + state for quick-reply buttons)
              spoiler_check: result.spoilerCheck ?? undefined,
              // Structured card payload (events/music/youtube/twitch/tv) —
              // attached when the user tapped an integration action chip.
              inline_card: result.inlineCard ?? undefined,
              // Canonical id+timestamp of the assistant `messages` row that
              // this turn persisted. Client uses these to dedup an
              // SSE-replayed bubble against a Realtime-delivered row by id
              // instead of substring-matching the content (the band-aid
              // that's currently shipped client-side). `null` when the
              // assistant message was empty (e.g. photo-only reply).
              assistant_message_id: result.assistantMessageId ?? undefined,
              assistant_created_at: result.assistantCreatedAt ?? undefined,
              // Pre-flight budget signals — client opens the paywall locally
              // when the relevant counter hits 0 instead of round-tripping
              // the server. Mutually exclusive: free uses demo_remaining,
              // paid tiers use daily_remaining; the other is omitted.
              demo_remaining: result.demoRemaining ?? undefined,
              daily_remaining: result.dailyRemaining ?? undefined,
            })}\n\n`
          ));

          // Photo generation is decoupled — generate-photo runs on its own
          // worker and UPDATEs the placeholder messages row when done. Client
          // is subscribed to messages via Realtime and swaps the bubble in
          // place. We simply log + close the stream; no `await` here keeps
          // this worker free for the next chat request.
          console.log(
            `[STREAM] imageGenerating=${result.imageGenerating}, ` +
            `pendingMessageId=${result.pendingMessageId ?? "none"}`,
          );

          finish();
        } catch (err) {
          console.error("Stream error:", err);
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
          send(encoder.encode(
            `data: ${JSON.stringify({ type: "error", error: "Stream interrupted" })}\n\n`
          ));
          finish();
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
      await edgeLog.log("CHAT_CORE_ERROR", { status: err.status, body: err.body });
      return errorResponse(err.status, err.body);
    }
    await edgeLog.crash(err);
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
  } finally {
    await edgeLog.exit();
  }
});
