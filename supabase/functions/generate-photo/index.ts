// supabase/functions/generate-photo/index.ts
//
// HTTP wrapper around runPhotoGenJob (lives in _shared/photo_gen_job.ts).
// Kept as its own edge function for callers that can't run inline:
//   - deliver-photos cron
//   - any future external trigger that writes a placeholder row separately
//
// chat-stream NO LONGER calls this — the inline waitUntil path in
// photo_pipeline.ts runs the same shared runPhotoGenJob in the chat-stream
// instance, dodging the Supabase router altogether (avoids the 503-with-
// deployment_id=null drops we were getting).
//
// Auth: service-role only.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { runPhotoGenJob, type PhotoJobInput } from "../_shared/photo_gen_job.ts";
import { createEdgeLogger } from "../_shared/edge_log.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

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

  try {
    const body = (await req.json()) as PhotoJobRequest;

    if (!body.message_id || !body.character_id || !body.user_id || !body.photo_tag) {
      return jsonResponse({ error: "Missing required fields" }, 400);
    }

    const job: PhotoJobInput = {
      messageId: body.message_id,
      characterId: body.character_id,
      userId: body.user_id,
      conversationId: body.conversation_id,
      tier: body.tier,
      generationId: body.generation_id,
      photoTag: body.photo_tag,
      visualIdentity: body.visual_identity,
      subcategory: body.photo_request_subcategory ?? null,
    };

    const result = await runPhotoGenJob(supabase, job, (msg, data) => {
      console.log(`[GEN_PHOTO] ${msg}`, data ?? "");
    });

    if (!result.ok) {
      return jsonResponse({ ok: false, reason: result.reason, error: result.errorMessage });
    }
    return jsonResponse({ ok: true, image_url: result.imageUrl });
  } catch (err) {
    await edgeLog.crash(err);
    const errMsg = err instanceof Error ? err.message : String(err);
    console.error(`[GEN_PHOTO] crashed:`, err);
    return jsonResponse({ ok: false, reason: "exception", error: errMsg }, 500);
  } finally {
    await edgeLog.exit();
  }
});
