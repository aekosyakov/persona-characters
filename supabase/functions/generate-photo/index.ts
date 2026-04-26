// supabase/functions/generate-photo/index.ts
//
// Async photo generator. Heavy work (image gen ~30-70s + upload + caption)
// runs in this dedicated edge function so the chat-stream worker isn't held
// open for the entire duration. Flow:
//
//   1. chat-stream INSERTs a placeholder message row (status=pending, no image_url)
//      and fires this function via fetch (no await).
//   2. We do the actual work: image gen → upload → UPDATE the placeholder row
//      with image_url + generation_id + watermark flag → fire caption Haiku →
//      UPDATE again with caption text.
//   3. Client subscribes to messages via Realtime, sees the row update, swaps
//      the placeholder bubble for the real photo.
//
// Auth: service-role only (called by chat-stream).

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  generateCharacterImage,
  generateSceneImage,
  uploadGeneratedSelfie,
} from "../_shared/image_gen.ts";
import { createEdgeLogger } from "../_shared/edge_log.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANTHROPIC_API_KEY = Deno.env.get("ANTHROPIC_API_KEY")!;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function isServiceRole(req: Request): boolean {
  const authHeader = req.headers.get("Authorization") ?? "";
  if (authHeader === `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`) return true;
  const token = authHeader.replace("Bearer ", "");
  if (token) {
    try {
      const parts = token.split(".");
      if (parts.length === 3) {
        const payload = JSON.parse(atob(parts[1]));
        if (payload.role === "service_role") return true;
      }
    } catch { /* ignore */ }
  }
  return false;
}

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

interface PhotoJobRequest {
  message_id: string;
  character_id: string;
  user_id: string;
  conversation_id: string;
  tier: string;
  generation_id: string;
  photo_tag: { tag: string; type: string; description: string };
  visual_identity: Record<string, string> | null;
  photo_request_subcategory?: string | null;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  const edgeLog = createEdgeLogger("generate-photo", req);
  await edgeLog.entry();
  if (!isServiceRole(req)) {
    await edgeLog.log("AUTH_REJECT");
    await edgeLog.exit();
    return jsonResponse({ error: "Service role required" }, 403);
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
  const log = (msg: string, data?: Record<string, unknown>) => {
    console.log(`[GEN_PHOTO] ${msg}`, data ?? "");
  };

  let messageId: string | null = null;

  try {
    const body = (await req.json()) as PhotoJobRequest;
    messageId = body.message_id;
    const {
      character_id: characterId,
      user_id: userId,
      conversation_id: _conversationId,
      tier,
      generation_id: generationId,
      photo_tag: photoTag,
      visual_identity: visualIdentity,
      photo_request_subcategory: subcategory,
    } = body;

    if (!messageId || !characterId || !userId || !photoTag) {
      return jsonResponse({ error: "Missing required fields" }, 400);
    }

    log("START", {
      messageId,
      characterId,
      type: photoTag.type,
    });

    const t0 = Date.now();
    let imageBytes: Uint8Array | null = null;

    if (photoTag.type === "selfie") {
      imageBytes = await generateCharacterImage(
        characterId,
        photoTag.description,
        visualIdentity,
      );
    } else {
      imageBytes = await generateSceneImage(
        photoTag.description,
        photoTag.type,
        characterId,
      );
    }

    const t1 = Date.now();
    log("GEN_DONE", {
      seconds: ((t1 - t0) / 1000).toFixed(1),
      bytes: imageBytes?.length ?? null,
    });

    if (!imageBytes) {
      // Mark placeholder as failed so client can show error / hide it.
      await supabase
        .from("messages")
        .update({
          metadata: {
            type: "ai_generated",
            photo_type: photoTag.type,
            generation_id: generationId,
            failed: true,
            error: "image_gen_returned_null",
          },
        })
        .eq("id", messageId);
      return jsonResponse({ ok: false, reason: "image_gen_failed" });
    }

    const uploadResult = await uploadGeneratedSelfie(
      imageBytes,
      userId,
      characterId,
    );

    const t2 = Date.now();
    log("UPLOAD_DONE", {
      seconds: ((t2 - t1) / 1000).toFixed(1),
      total: ((t2 - t0) / 1000).toFixed(1),
    });

    if (!uploadResult) {
      await supabase
        .from("messages")
        .update({
          metadata: {
            type: "ai_generated",
            photo_type: photoTag.type,
            generation_id: generationId,
            failed: true,
            error: "upload_failed",
          },
        })
        .eq("id", messageId);
      return jsonResponse({ ok: false, reason: "upload_failed" });
    }

    // First UPDATE: stamp the row with image_url so client Realtime fires
    // and the photo appears in the chat. Caption follows in a second UPDATE
    // a few seconds later (Haiku is fast but not instant).
    await supabase
      .from("messages")
      .update({
        content: "[photo]",
        metadata: {
          type: "ai_generated",
          photo_type: photoTag.type,
          subcategory: subcategory ?? null,
          image_url: uploadResult.signedUrl,
          storage_path: uploadResult.storagePath,
          generation_id: generationId,
          share_data: {
            character_id: characterId,
            tagline: "sent me this today",
            cta: "Create your own AI friend",
            app_url: "https://persona.ai",
          },
          watermark: tier === "free",
        },
      })
      .eq("id", messageId);

    log("MESSAGE_UPDATED_WITH_IMAGE", {
      url: uploadResult.signedUrl.slice(0, 60),
    });

    // ── Caption (Haiku vision) — fire-and-forget; failure is non-fatal ──
    try {
      const charRow = await supabase
        .from("characters")
        .select("name, occupation")
        .eq("id", characterId)
        .maybeSingle();
      const charName = charRow?.data?.name ?? "a character";
      const charOcc = charRow?.data?.occupation ?? "a person";
      const captionPrompt =
        `You are ${charName}, ${charOcc}. You just took this photo and are sending it to a friend. Write a 1-sentence casual caption about what's in the photo, from YOUR perspective. Just the caption, nothing else.`;

      const captionRes = await fetch(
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
            max_tokens: 100,
            messages: [{
              role: "user",
              content: [
                {
                  type: "image",
                  source: {
                    type: "base64",
                    media_type: "image/jpeg",
                    data: btoa(
                      Array.from(imageBytes, (b) => String.fromCharCode(b))
                        .join(""),
                    ),
                  },
                },
                { type: "text", text: captionPrompt },
              ],
            }],
          }),
        },
      );

      if (captionRes.ok) {
        const captionData = await captionRes.json();
        const caption = captionData.content?.[0]?.text?.trim();
        if (caption && caption.length > 3) {
          await supabase
            .from("messages")
            .update({ content: caption })
            .eq("id", messageId);
          log("CAPTION_OK", { caption: caption.slice(0, 100) });
        }
      }
    } catch (captionErr) {
      console.error("[GEN_PHOTO] caption failed:", captionErr);
    }

    return jsonResponse({ ok: true, image_url: uploadResult.signedUrl });
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    await edgeLog.crash(err, { messageId });
    console.error(`[GEN_PHOTO] crashed for message ${messageId}:`, err);
    if (messageId) {
      await supabase
        .from("messages")
        .update({
          metadata: {
            type: "ai_generated",
            failed: true,
            error: errMsg.slice(0, 200),
          },
        })
        .eq("id", messageId);
    }
    return jsonResponse({ ok: false, reason: "exception", error: errMsg });
  } finally {
    await edgeLog.exit();
  }
});
