// supabase/functions/_shared/photo_gen_job.ts
//
// Photo generation job — extracted from generate-photo/index.ts so the
// chat-stream worker can run it inline via EdgeRuntime.waitUntil instead
// of making an HTTP roundtrip back through the Supabase router. The
// roundtrip path was causing 503s with deployment_id=null in 25ms (router
// dropped the request before reaching generate-photo) which left the
// "Sending photo..." placeholder pending forever.
//
// The work is the same either way:
//   1. gen image (Gemini) — selfie uses generateCharacterImage; place /
//      object / pet / workspace use generateSceneImage.
//   2. upload to storage.
//   3. UPDATE the placeholder messages row with image_url + metadata so
//      Realtime fires and the bubble swaps.
//   4. caption via Haiku vision (fire-and-forget; failure non-fatal).
//
// Both call sites (chat-stream inline and generate-photo HTTP wrapper)
// share this module — guarantees they can't drift on retry / failure /
// metadata-shape contracts.
//
// `log` is injected so the caller decides where the trace goes —
// chat-stream writes to debug_log via FIRE_PHOTO; generate-photo writes
// to console.log. Default is no-op.

import { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  generateCharacterImage,
  generateSceneImage,
  uploadGeneratedSelfie,
} from "./image_gen.ts";

const ANTHROPIC_API_KEY = Deno.env.get("ANTHROPIC_API_KEY") ?? "";

export interface PhotoJobInput {
  messageId: string;
  characterId: string;
  userId: string;
  conversationId: string;
  tier: string;
  generationId: string;
  photoTag: { tag: string; type: string; description: string };
  visualIdentity: Record<string, string> | null;
  subcategory: string | null;
  /** When true, the caller already atomically reserved one photo credit
   *  (via `spend_photo_credit`) BEFORE enqueuing this job — so the job must
   *  NOT debit again, and must REFUND the reservation if generation fails.
   *  The chat pipeline sets this; cron/HTTP callers leave it false and keep
   *  the legacy spend-on-success behavior. */
  preCharged?: boolean;
}

export interface PhotoJobResult {
  ok: boolean;
  reason?: string;
  imageUrl?: string;
  errorMessage?: string;
}

type LogFn = (msg: string, data?: Record<string, unknown>) => void;

/**
 * Run the full photo gen → upload → row update → caption pipeline.
 * Updates the placeholder `messages` row at `messageId` directly.
 * Returns a status object — the caller decides what to do with failures
 * (HTTP wrapper turns it into a JSON response; chat-stream just logs).
 */
export async function runPhotoGenJob(
  supabase: SupabaseClient,
  job: PhotoJobInput,
  log: LogFn = () => {},
): Promise<PhotoJobResult> {
  const {
    messageId,
    characterId,
    userId,
    tier,
    generationId,
    photoTag,
    visualIdentity,
    subcategory,
  } = job;

  const preCharged = job.preCharged ?? false;
  let success = false;

  try {
    log("START", { messageId, characterId, type: photoTag.type });

    const t0 = Date.now();
    let imageBytes: Uint8Array | null = null;

    if (photoTag.type === "selfie") {
      imageBytes = await generateCharacterImage(
        characterId,
        photoTag.description,
        visualIdentity,
      );
    } else {
      // Cast: photoTag.type may be a wider string in the wire shape, but
      // generateSceneImage's enum is the authoritative set.
      imageBytes = await generateSceneImage(
        photoTag.description,
        photoTag.type as "pov" | "pet" | "atmosphere" | "workspace" | "selfie",
        characterId,
      );
    }

    const t1 = Date.now();
    log("GEN_DONE", {
      seconds: ((t1 - t0) / 1000).toFixed(1),
      bytes: imageBytes?.length ?? null,
    });

    if (!imageBytes) {
      await markFailed(supabase, messageId, photoTag.type, generationId, "image_gen_returned_null");
      return { ok: false, reason: "image_gen_failed" };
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
      await markFailed(supabase, messageId, photoTag.type, generationId, "upload_failed");
      return { ok: false, reason: "upload_failed" };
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
    runCaption(supabase, characterId, messageId, imageBytes, log).catch(() => {});

    // Credit accounting.
    //   preCharged: the chat pipeline already reserved the credit atomically
    //     via spend_photo_credit() before enqueuing — do NOT debit again.
    //   otherwise (cron / HTTP callers): debit one credit on success via the
    //     atomic spend RPC, keyed on messageId so retries can't double-charge.
    if (!preCharged) {
      const { data: newBalance, error: spendErr } = await supabase.rpc("spend_photo_credit", {
        p_user_id: userId,
        p_reference_id: messageId,
      });
      if (spendErr) log("CREDIT_SPEND_FAILED", { error: spendErr.message });
      else log("CREDIT_SPENT", { newBalance });
    }

    success = true;
    return { ok: true, imageUrl: uploadResult.signedUrl };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    log("CRASH", { err: errMsg.slice(0, 200) });
    await markFailed(supabase, job.messageId, job.photoTag.type, job.generationId, errMsg.slice(0, 200));
    return { ok: false, reason: "exception", errorMessage: errMsg };
  } finally {
    // Refund a pre-charged reservation if generation did not succeed, so a
    // failed selfie never costs the user a credit. Distinct reference_id +
    // 'admin' reason so it never collides with the spend idempotency index.
    if (preCharged && !success) {
      await supabase.rpc("grant_photo_credits", {
        p_user_id: userId,
        p_delta: 1,
        p_reason: "admin",
        p_reference_id: `${messageId}:refund`,
      }).then(
        () => log("CREDIT_REFUNDED", { messageId }),
        (err: unknown) => log("CREDIT_REFUND_FAILED", { error: String(err) }),
      );
    }
  }
}

async function markFailed(
  supabase: SupabaseClient,
  messageId: string,
  photoType: string,
  generationId: string,
  errorMessage: string,
): Promise<void> {
  try {
    await supabase
      .from("messages")
      .update({
        metadata: {
          type: "ai_generated",
          photo_type: photoType,
          generation_id: generationId,
          failed: true,
          error: errorMessage,
        },
      })
      .eq("id", messageId);
  } catch { /* swallow — caller already logged */ }
}

/**
 * Detect the image MIME type from the file's magic bytes. Used by
 * runCaption to set Anthropic's `source.media_type` correctly — a
 * mismatch (e.g. PNG bytes labeled as image/jpeg) triggers status 400
 * with no recovery.
 *
 * Recognised: JPEG (FF D8 FF), PNG (89 50 4E 47), WebP (RIFF…WEBP),
 * GIF (47 49 46 38). Falls back to image/jpeg — same default the
 * upstream image-gen pipeline uploads as, so a fallthrough still
 * matches the storage bucket's content-type in the common case.
 */
function sniffImageMime(bytes: Uint8Array): "image/jpeg" | "image/png" | "image/webp" | "image/gif" {
  if (bytes.length < 4) return "image/jpeg";
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  // PNG: 89 50 4E 47
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  // WebP: 52 49 46 46 ?? ?? ?? ?? 57 45 42 50 ("RIFF....WEBP")
  if (bytes.length >= 12
      && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
      && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
    return "image/webp";
  }
  // GIF: 47 49 46 38 ("GIF8")
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) return "image/gif";
  return "image/jpeg";
}

async function runCaption(
  supabase: SupabaseClient,
  characterId: string,
  messageId: string,
  imageBytes: Uint8Array,
  log: LogFn,
): Promise<void> {
  if (!ANTHROPIC_API_KEY) return;

  const charRow = await supabase
    .from("characters")
    .select("name, occupation")
    .eq("id", characterId)
    .maybeSingle();
  const charName = charRow?.data?.name ?? "a character";
  const charOcc = charRow?.data?.occupation ?? "a person";
  const captionPrompt =
    `You are ${charName}, ${charOcc}. You just took this photo and are sending it to a friend. Write a 1-sentence casual caption about what's in the photo, from YOUR perspective. Just the caption, nothing else.`;

  // Sniff the actual image MIME from magic bytes — generateCharacterImage /
  // generateSceneImage can return PNG, JPEG, or WebP depending on the
  // upstream provider. Pre-fix the media_type was hardcoded to image/jpeg
  // and Anthropic rejected every PNG with status 400 (100 % CAPTION_FAIL
  // rate observed in debug_log on 2026-05-07). Falls back to JPEG when
  // unrecognized so existing behavior holds for the common case.
  const mediaType = sniffImageMime(imageBytes);

  // Chunked base64 encode — same pattern as chat_core.ts:1005. Avoids
  // allocating a 500 KB Array<string> for typical generated images and is
  // safe against the giant-call-stack issue that String.fromCharCode(...)
  // hits on large arrays.
  let binary = "";
  for (let i = 0; i < imageBytes.length; i += 8192) {
    binary += String.fromCharCode(...imageBytes.subarray(i, i + 8192));
  }
  const imageBase64 = btoa(binary);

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
                media_type: mediaType,
                data: imageBase64,
              },
            },
            { type: "text", text: captionPrompt },
          ],
        }],
      }),
    },
  );

  if (!captionRes.ok) {
    const errBody = await captionRes.text().catch(() => "");
    log("CAPTION_FAIL", {
      status: captionRes.status,
      body: errBody.slice(0, 300),
      mediaType,
      bytes: imageBytes.length,
    });
    return;
  }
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
