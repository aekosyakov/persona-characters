// supabase/functions/_shared/image_gen.ts
// Generates character selfie images using Gemini's image generation API.
// Uses the SAME proven approach as generate_gallery.py:
//   1. Reference image (first gallery photo) drives face consistency
//   2. Strict reference instructions: match face, hair COLOR, eyes, skin — ignore outfit/bg
//   3. Scene description provides only the new setting/outfit/pose
//   4. NO Claude refinement — text should NOT override the reference image

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { IMAGE_GEN } from "./config.ts";

const GEMINI_API_KEY = Deno.env.get("GEMINI_API_KEY")!;
const ATLAS_API_KEY = Deno.env.get("ATLAS_API_KEY") ?? "";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const GEMINI_MODEL = IMAGE_GEN.GEMINI_MODEL;
const GEMINI_API_URL = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;
const GENERATION_TIMEOUT_MS = IMAGE_GEN.GENERATION_TIMEOUT_MS;
const MAX_RETRIES = IMAGE_GEN.MAX_RETRIES;

import {
  PIXAR_STYLE_SUFFIX,
  STYLE_DIRECTIVES as UGC_STYLES,
  SAFETY_SUFFIX as _SAFETY_SUFFIX,
} from "./avatar_prompts.ts";

/** Default style directive for curated characters */
const STYLE_SHORT = PIXAR_STYLE_SUFFIX;

interface VisualIdentity {
  physical_description?: string;
  signature_look?: string;
  colors?: { primary?: string; secondary?: string; accent?: string };
  accent_color?: string; // from characters.accent_color — the REAL signature color
}

/** Random camera angle/pose for variety — injected into every selfie prompt */
const CAMERA_ANGLES: string[] = [
  // Classic selfie angles
  "front-facing selfie, looking at camera, warm smile",
  "three-quarter view, slight head tilt, soft expression",
  "looking over shoulder, back partially to camera, playful glance",
  "side profile, looking into the distance, contemplative",
  "from slightly below, looking down at camera with a smile",
  "mirror selfie, phone visible, casual stance",
  // Candid/natural moments
  "candid shot, caught mid-laugh, natural moment",
  "caught off-guard, turning toward camera, surprised smile",
  "eyes closed, peaceful expression, candid moment",
  "looking at something off-camera, amused expression, candid",
  // Poses with body language
  "leaning against a wall, relaxed pose, slight smirk",
  "sitting pose, knees up, camera at eye level",
  "walking toward camera, mid-stride, confident",
  "lying down, camera above, looking up with soft eyes",
  "arms crossed, confident stance, direct eye contact",
  "hand in hair, casual and relaxed, soft expression",
  "chin resting on hand, thoughtful, warm lighting",
  "stretching arms above head, relaxed, natural light",
  "leaning forward on elbows, interested expression, close-up",
  "sitting cross-legged on floor, casual and cozy",
  // Dynamic / movement
  "wind blowing hair, mid-motion, energetic",
  "twirling or spinning, motion blur background, joyful",
  "jumping or mid-leap, carefree, outdoor light",
  // Framing variety
  "close-up portrait, shoulders and face only, soft bokeh",
  "full body shot from the side, looking back at camera",
  "looking away from camera, profile view, contemplative",
  "shot from behind, looking over shoulder, mysterious",
  "extreme close-up, just eyes and nose, intimate",
  "wide shot, small figure in large scenic background",
];

function getRandomAngle(): string {
  return CAMERA_ANGLES[Math.floor(Math.random() * CAMERA_ANGLES.length)];
}

/**
 * Reference instruction — IDENTICAL to the proven generate_gallery.py approach.
 * This is the critical text that makes Gemini actually follow the reference image.
 */
const REFERENCE_INSTRUCTION =
  "This is a reference photo of the character. " +
  "Match the face, hair color, eyes, skin tone, and body type from the reference. " +
  "The hair color and eye color in the reference are the TRUE colors — use them, ignore any colors mentioned in the text. " +
  "Do NOT copy the outfit or background from the reference — those come from the scene description. " +
  "Pixar-style 3D character — warm, attractive, clean skin, correct anatomy. " +
  "Create a vivid scene with atmospheric lighting, like a still from a Pixar movie. " +
  "SINGLE CHARACTER ONLY. Do NOT generate duplicate figures, multiple copies, or split compositions. " +
  "Correct human anatomy: exactly 2 arms, 2 legs, 5 fingers per hand. No extra limbs, no missing limbs, no fused fingers. " +
  "Clean skin: no tattoos, no scars, no birthmarks, no moles, no blemishes, no body hair. " +
  "No piercings except simple ear studs. No glasses unless specified. " +
  "No text, no watermarks, no UI elements, no logos, no signatures in the image. " +
  "Generate this character in the following new scene: ";

/**
 * Builds the scene prompt from visual_identity + scene description.
 * Physical identity (face, body, features) comes from character data — always included.
 * Outfit/clothing comes from the scene description (written by Claude) — NOT from signature_look.
 * This ensures outfit variety while maintaining face/body consistency.
 */
function buildScenePrompt(
  sceneDescription: string,
  visualIdentity: VisualIdentity | null,
  styleOverride?: string | null,
): string {
  const phys = visualIdentity?.physical_description ?? "";

  // Physical identity: age, ethnicity, eyes, skin, body type — always from character data
  // Hair COLOR handled by reference image, not text (to avoid conflicts)
  let identityStr = "";
  if (phys) {
    identityStr = phys;
  }

  // Outfit comes from sceneDescription (built server-side from PHOTO_MENU
  // pool + outfit_pools by photo_pipeline / chat_core). We do NOT inject
  // signature_look — that caused the "always same outfit" problem.
  // Random camera angle for pose variety
  const angle = getRandomAngle();

  // Signature color — loaded from DB accent_color in generateCharacterImage
  const colorHint = visualIdentity?.accent_color
    ? `Character's signature color is ${visualIdentity.accent_color} — subtly feature it in outfit or accessories`
    : "";

  const parts = [
    identityStr,
    sceneDescription,
    angle,
    colorHint,
    styleOverride || STYLE_SHORT,
  ].filter(Boolean);

  return parts.join(". ");
}

/**
 * Generates a character selfie image using Gemini.
 * Uses the first gallery image as reference (same approach as generate_gallery.py).
 */
export async function generateCharacterImage(
  characterId: string,
  sceneDescription: string,
  visualIdentity: VisualIdentity | null,
): Promise<Uint8Array | null> {
  // Load accent_color for all characters
  try {
    const sb = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    const { data: acRow } = await sb.from("characters").select("accent_color").eq("id", characterId).maybeSingle();
    if (acRow?.accent_color && visualIdentity) {
      (visualIdentity as Record<string, unknown>).accent_color = acRow.accent_color;
    }
  } catch { /* non-critical */ }

  // For UGC characters, fetch generation_style + build visual_identity from ugc_params
  let styleOverride: string | null = null;
  if (characterId.includes("-")) {
    try {
      const sb = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
      const { data } = await sb.from("characters").select("generation_style, ugc_params").eq("id", characterId).maybeSingle();
      const gs = data?.generation_style as string | null;
      if (gs && UGC_STYLES[gs]) styleOverride = UGC_STYLES[gs];

      // Build physical_description from ugc_params if visual_identity is missing
      if (!visualIdentity && data?.ugc_params) {
        const p = data.ugc_params as Record<string, unknown>;
        const parts: string[] = [];

        // v3 params — DON'T add physical description text, let reference image drive appearance.
        // Text like "male, elegant" overrides the reference and produces wrong ethnicity/skin.
        // Only pass detail (glasses, tattoo etc) which Qwen might miss from reference.
        if (p.age_vibe || p.visual_vibe) {
          if (p.detail) parts.push(`${p.detail}`);
        } else {
          // Legacy v2 params (appearance object with hair/eye/skin)
          if (p.age) parts.push(`${p.age}`);
          if (p.gender) parts.push(`${p.gender}`);
          const appearance = p.appearance as Record<string, string> | null;
          if (appearance) {
            const appParts = Object.entries(appearance)
              .filter(([_, v]) => v)
              .map(([k, v]) => `${v} ${k}`);
            if (appParts.length) parts.push(appParts.join(", "));
          }
        }

        if (parts.length > 0) {
          visualIdentity = { physical_description: parts.join(", ") + "." };
          console.log(`[IMAGE_GEN] Built UGC physical_description: ${visualIdentity.physical_description}`);
        }
      }
    } catch { /* use default */ }
  }

  // Fetch the BEST reference image — try first gallery image, then avatar
  const referenceImage = await fetchBestReferenceImage(characterId);

  if (!referenceImage) {
    console.warn(`[IMAGE_GEN] No reference image found for ${characterId} — generation quality will suffer`);
  }

  // Build scene prompt (identity + scene, NO hair description to avoid conflicts)
  const scenePrompt = buildScenePrompt(sceneDescription, visualIdentity, styleOverride);

  // Combine reference instruction + scene prompt (same structure as generate_gallery.py)
  const fullPrompt = referenceImage
    ? REFERENCE_INSTRUCTION + scenePrompt
    : scenePrompt; // Without reference, just use scene prompt directly

  const provider = IMAGE_GEN.PROVIDER;
  const actualModel = provider === "qwen" ? IMAGE_GEN.QWEN_MODEL : GEMINI_MODEL;

  console.log(`Image gen for ${characterId} (provider: ${provider}, ref: ${referenceImage ? `yes` : 'NO'}): ${scenePrompt.slice(0, 150)}...`);

  // Log full prompt to debug_log for inspection
  try {
    const sb = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    await sb.from("debug_log").insert({
      tag: "IMAGE_PROMPT",
      message: characterId,
      data: {
        full_prompt: fullPrompt,
        scene_description: sceneDescription,
        physical_description: visualIdentity?.physical_description ?? null,
        style_override: styleOverride ?? null,
        has_reference: !!referenceImage,
        ref_mime: referenceImage?.mimeType ?? null,
        model: actualModel,
        provider,
      },
    });
  } catch { /* non-critical */ }

  // Try primary provider, fallback to other
  const result = provider === "qwen"
    ? await callQwenImageGen(fullPrompt, referenceImage) ?? await callGeminiWithRetry(fullPrompt, referenceImage)
    : await callGeminiWithRetry(fullPrompt, referenceImage) ?? await callQwenImageGen(fullPrompt, referenceImage);

  return result;
}

async function callGeminiWithRetry(prompt: string, ref: ReferenceImage | null): Promise<Uint8Array | null> {
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      const result = await callGeminiImageGen(prompt, ref);
      if (result) return result;
    } catch (err) {
      const errStr = String(err);
      if (errStr.includes("429") || errStr.includes("RESOURCE_EXHAUSTED")) {
        if (attempt < MAX_RETRIES) {
          console.log(`Gemini rate limited, retrying in 5s...`);
          await new Promise((r) => setTimeout(r, 5000));
          continue;
        }
      }
      console.error(`Gemini failed (attempt ${attempt + 1}):`, err);
    }
  }
  return null;
}

/**
 * Generates a scene-only image — NO character in frame.
 * For POV shots, pet photos, atmosphere, workspace scenes.
 * Uses Gemini without reference image.
 */
export async function generateSceneImage(
  sceneDescription: string,
  sceneType: "pov" | "pet" | "atmosphere" | "workspace" | "selfie",
  characterId?: string,
): Promise<Uint8Array | null> {
  // For selfie type, delegate to existing character image gen
  if (sceneType === "selfie" && characterId) {
    return generateCharacterImage(characterId, sceneDescription, null);
  }

  const noPeopleClause = sceneType === "pet"
    ? "no humans in frame, focus on the animal, cute and detailed"
    : "absolutely no people, no characters, no figures in frame — only environment";

  const prompt = [
    `STYLE: Pixar 3D animated render — NOT a photo, NOT realistic`,
    sceneDescription,
    `Stylized 3D environment like a scene from a Pixar movie. Rounded soft shapes, slightly exaggerated proportions, painterly textures, warm cinematic lighting, rich saturated colors, soft bokeh depth of field`,
    noPeopleClause,
    `No text, no watermarks, no UI elements, no logos`,
    `3:4 portrait orientation. This MUST look like a frame from an animated film — vibrant, stylized, NOT photographic`,
  ].join(". ");

  const sceneModel = IMAGE_GEN.SCENE_MODEL;
  console.log(`Scene image gen (${sceneType}, model: ${sceneModel}): ${prompt.slice(0, 150)}...`);

  // Log to debug_log
  try {
    const sb = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    await sb.from("debug_log").insert({
      tag: "IMAGE_PROMPT",
      message: characterId ?? "scene",
      data: { full_prompt: prompt, scene_type: sceneType, provider: "scene", model: sceneModel, has_reference: false },
    });
  } catch { /* non-critical */ }

  // Scene images use SCENE_MODEL (nano-banana), fallback to Gemini
  const result = await callSceneImageGen(prompt) ?? await callGeminiWithRetry(prompt, null);

  return result;
}

/**
 * Fetches the best reference image for a character.
 * Priority: first gallery image > avatar > chat_avatar
 * Gallery images are higher quality and the same ones used by generate_gallery.py.
 */
interface ReferenceImage {
  base64: string;
  mimeType: string;
}

async function fetchBestReferenceImage(characterId: string): Promise<ReferenceImage | null> {
  // UGC characters have UUID ids (contain hyphens), curated have slugs
  const isUgc = characterId.includes("-");

  if (isUgc) {
    // UGC: go directly to ugc-avatars public bucket
    // Try PNG first (Gemini output), then WebP (older uploads)
    // IMPORTANT: Qwen doesn't support webp as reference — must use image/png or image/jpeg
    try {
      const publicUrl = `${SUPABASE_URL}/storage/v1/object/public/ugc-avatars/${characterId}/selected.png`;
      console.log(`Fetching UGC reference: ${publicUrl}`);
      const response = await fetch(publicUrl, {
        signal: AbortSignal.timeout(10_000),
      });
      if (response.ok) {
        const actualMime = response.headers.get("content-type") ?? "image/png";
        const buffer = await response.arrayBuffer();
        let bytes = new Uint8Array(buffer);
        let mimeType = actualMime;

        // Qwen can't use webp as reference — convert to PNG via OffscreenCanvas
        if (actualMime.includes("webp")) {
          console.log(`UGC reference is webp, converting to PNG...`);
          try {
            const blob = new Blob([bytes], { type: "image/webp" });
            // @ts-ignore: createImageBitmap / OffscreenCanvas are WebWorker
            // globals — present in Supabase Edge Runtime but not in
            // standard Deno typings.
            const imageBitmap = await createImageBitmap(blob);
            // @ts-ignore: OffscreenCanvas same as above
            const canvas = new OffscreenCanvas(imageBitmap.width, imageBitmap.height);
            const ctx = canvas.getContext("2d")!;
            ctx.drawImage(imageBitmap, 0, 0);
            const pngBlob = await canvas.convertToBlob({ type: "image/png" });
            const pngBuffer = await pngBlob.arrayBuffer();
            bytes = new Uint8Array(pngBuffer);
            mimeType = "image/png";
            console.log(`Converted webp→png: ${Math.round(bytes.length / 1024)}KB`);
          } catch (convErr) {
            console.error(`webp→png conversion failed:`, convErr);
            mimeType = "image/png"; // try sending as-is with png mime
          }
        }

        if (bytes.length >= 10_000) {
          let binary = "";
          for (let i = 0; i < bytes.length; i += 8192) {
            binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
          }
          console.log(`Using UGC reference for ${characterId} (${Math.round(bytes.length / 1024)}KB, ${mimeType})`);
          return { base64: btoa(binary), mimeType };
        }
      }
    } catch (err) {
      console.error(`UGC reference fetch failed for ${characterId}:`, err);
    }
    console.error(`No valid reference image found for UGC ${characterId}`);
    return null;
  }

  // Curated: try character-images private bucket
  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
  const candidates = [
    `${characterId}/avatar.jpg`,
    `${characterId}/chat_avatar.jpg`,
  ];

  for (const remotePath of candidates) {
    try {
      const { data } = await supabase.storage
        .from("character-images")
        .createSignedUrl(remotePath, 300);

      if (!data?.signedUrl) continue;

      const response = await fetch(data.signedUrl, {
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) continue;

      const mimeType = response.headers.get("content-type") ?? "image/jpeg";
      const buffer = await response.arrayBuffer();
      const bytes = new Uint8Array(buffer);

      if (bytes.length < 10_000) continue;

      let binary = "";
      for (let i = 0; i < bytes.length; i += 8192) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
      }

      console.log(`Using reference: ${remotePath} (${Math.round(bytes.length / 1024)}KB, ${mimeType})`);
      return { base64: btoa(binary), mimeType };
    } catch {
      continue;
    }
  }

  console.error(`No valid reference image found for ${characterId}`);
  return null;
}

/**
 * Calls Nano Banana via Atlas Cloud API for scene/place images (no reference).
 * Returns image bytes or null.
 */
async function callSceneImageGen(prompt: string): Promise<Uint8Array | null> {
  if (!ATLAS_API_KEY) {
    console.error("[IMAGE_GEN] ATLAS_API_KEY not set, skipping scene gen");
    return null;
  }

  const headers = {
    "Content-Type": "application/json",
    "Authorization": `Bearer ${ATLAS_API_KEY}`,
  };

  const submitResp = await fetch("https://api.atlascloud.ai/api/v1/model/generateImage", {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: IMAGE_GEN.SCENE_MODEL,
      prompt,
      aspect_ratio: IMAGE_GEN.ASPECT_RATIO,
      seed: -1,
      enable_sync_mode: false,
      enable_base64_output: false,
    }),
    signal: AbortSignal.timeout(15_000),
  });

  if (!submitResp.ok) {
    console.error(`[IMAGE_GEN] Scene submit error ${submitResp.status}: ${(await submitResp.text()).slice(0, 200)}`);
    return null;
  }

  const submitData = await submitResp.json();
  const predictionId = submitData?.data?.id;
  if (!predictionId) {
    console.error("[IMAGE_GEN] Scene: no prediction ID");
    return null;
  }

  console.log(`[IMAGE_GEN] Scene submitted (${IMAGE_GEN.SCENE_MODEL}): ${predictionId}`);

  // Poll (max 90s)
  const pollUrl = `https://api.atlascloud.ai/api/v1/model/prediction/${predictionId}`;
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 3000));
    try {
      const pollResp = await fetch(pollUrl, {
        headers: { "Authorization": `Bearer ${ATLAS_API_KEY}` },
        signal: AbortSignal.timeout(10_000),
      });
      if (!pollResp.ok) continue;
      const pollData = await pollResp.json();
      const status = pollData?.data?.status;

      if (status === "completed" || status === "succeeded") {
        const outputUrl = pollData.data.outputs?.[0];
        if (!outputUrl) return null;
        const imgResp = await fetch(outputUrl, { signal: AbortSignal.timeout(15_000) });
        if (!imgResp.ok) return null;
        const buf = await imgResp.arrayBuffer();
        return new Uint8Array(buf);
      }
      if (status === "failed") {
        console.error(`[IMAGE_GEN] Scene failed: ${pollData.data.error ?? "unknown"}`);
        return null;
      }
    } catch { /* poll error, retry */ }
  }

  console.error("[IMAGE_GEN] Scene: timeout after 90s");
  return null;
}

/**
 * Calls Qwen Image 2.0 via Atlas Cloud API.
 * Returns image bytes or null.
 */
async function callQwenImageGen(
  prompt: string,
  referenceImage: ReferenceImage | null,
): Promise<Uint8Array | null> {
  if (!ATLAS_API_KEY) {
    console.error("[IMAGE_GEN] ATLAS_API_KEY not set, skipping Qwen");
    return null;
  }

  const images: string[] = [];
  if (referenceImage) {
    images.push(`data:${referenceImage.mimeType};base64,${referenceImage.base64}`);
  }

  const headers = {
    "Content-Type": "application/json",
    "Authorization": `Bearer ${ATLAS_API_KEY}`,
  };

  // Submit — body shape differs per model. Adapter dispatches by model id:
  //   • google/nano-banana/edit            → aspect_ratio + media_resolution + sync flags
  //   • openai/gpt-image-2-developer/edit  → size (aspect-ratio form) + resolution tier
  //   • alibaba/wan-2.7/image-edit         → size "1K"/"2K" + n + thinking_mode + seed
  //   • qwen/qwen-image-2.0/edit           → pixel size "768*1024" + seed/sync flags
  const modelId = IMAGE_GEN.QWEN_MODEL;
  const isGptImage2 = modelId.startsWith("openai/gpt-image-2");
  const isNanoBanana = modelId.startsWith("google/nano-banana");
  const isWan = modelId.startsWith("alibaba/wan-");
  const requestBody: Record<string, unknown> = {
    model: modelId,
    prompt,
    images,
  };
  if (isGptImage2) {
    requestBody.size = IMAGE_GEN.ASPECT_RATIO; // e.g. "3:4"
    requestBody.resolution = "1k";
  } else if (isNanoBanana) {
    requestBody.aspect_ratio = IMAGE_GEN.ASPECT_RATIO; // e.g. "3:4"
    requestBody.media_resolution = "default";
    requestBody.output_format = "default";
    requestBody.enable_sync_mode = false;
    requestBody.enable_base64_output = false;
  } else if (isWan) {
    // Wan 2.7: size is "1K" or "2K" (resolution tier, NOT aspect ratio).
    // No aspect_ratio param — model preserves the reference image's ratio.
    requestBody.size = "1K";
    requestBody.n = 1;
    requestBody.thinking_mode = true;
    requestBody.seed = -1;
    requestBody.enable_sync_mode = false;
    requestBody.enable_base64_output = false;
  } else {
    // Qwen
    Object.assign(
      requestBody,
      IMAGE_GEN.QWEN_SIZE
        ? { size: IMAGE_GEN.QWEN_SIZE }
        : { aspect_ratio: IMAGE_GEN.ASPECT_RATIO },
      { seed: -1, enable_sync_mode: false, enable_base64_output: false },
    );
  }

  const submitResp = await fetch("https://api.atlascloud.ai/api/v1/model/generateImage", {
    method: "POST",
    headers,
    body: JSON.stringify(requestBody),
    signal: AbortSignal.timeout(15_000),
  });

  if (!submitResp.ok) {
    console.error(`[IMAGE_GEN] Selfie submit error (${IMAGE_GEN.QWEN_MODEL}) ${submitResp.status}: ${(await submitResp.text()).slice(0, 200)}`);
    return null;
  }

  const submitData = await submitResp.json();
  const predictionId = submitData?.data?.id;
  if (!predictionId) {
    console.error(`[IMAGE_GEN] Selfie (${IMAGE_GEN.QWEN_MODEL}): no prediction ID`);
    return null;
  }

  console.log(`[IMAGE_GEN] Selfie submitted (${IMAGE_GEN.QWEN_MODEL}): ${predictionId}`);

  // Poll (max 90s)
  const pollUrl = `https://api.atlascloud.ai/api/v1/model/prediction/${predictionId}`;
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 3000));
    try {
      const pollResp = await fetch(pollUrl, {
        headers: { "Authorization": `Bearer ${ATLAS_API_KEY}` },
        signal: AbortSignal.timeout(10_000),
      });
      if (!pollResp.ok) continue;
      const pollData = await pollResp.json();
      const status = pollData?.data?.status;

      if (status === "completed" || status === "succeeded") {
        const outputUrl = pollData.data.outputs?.[0];
        if (!outputUrl) return null;
        const imgResp = await fetch(outputUrl, { signal: AbortSignal.timeout(15_000) });
        if (!imgResp.ok) return null;
        const buf = await imgResp.arrayBuffer();
        return new Uint8Array(buf);
      }
      if (status === "failed") {
        console.error(`[IMAGE_GEN] Qwen failed: ${pollData.data.error ?? "unknown"}`);
        return null;
      }
    } catch { /* poll error, retry */ }
  }

  console.error("[IMAGE_GEN] Qwen: timeout after 90s");
  return null;
}

/**
 * Calls Gemini REST API for image generation.
 * Returns JPEG bytes or null.
 */
async function callGeminiImageGen(
  prompt: string,
  referenceImage: ReferenceImage | null,
): Promise<Uint8Array | null> {
  const parts: Array<Record<string, unknown>> = [];

  // Reference image FIRST (same order as generate_gallery.py)
  if (referenceImage) {
    parts.push({
      inline_data: {
        mime_type: referenceImage.mimeType,
        data: referenceImage.base64,
      },
    });
  }

  // Text prompt after image
  parts.push({ text: prompt });

  const body = {
    contents: [{ parts }],
    generationConfig: {
      responseModalities: ["IMAGE"],
      imageConfig: {
        aspectRatio: "3:4",
      },
    },
  };

  const response = await fetch(`${GEMINI_API_URL}?key=${GEMINI_API_KEY}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(GENERATION_TIMEOUT_MS),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Gemini API error ${response.status}: ${errText}`);
  }

  const data = await response.json();
  const candidates = data.candidates;
  if (!candidates?.[0]?.content?.parts) {
    console.error("No candidates in Gemini response");
    return null;
  }

  for (const part of candidates[0].content.parts) {
    if (part.inlineData?.data) {
      const binaryStr = atob(part.inlineData.data);
      const bytes = new Uint8Array(binaryStr.length);
      for (let i = 0; i < binaryStr.length; i++) {
        bytes[i] = binaryStr.charCodeAt(i);
      }
      return bytes;
    }
  }

  console.error("No image data in Gemini response");
  return null;
}

/**
 * Uploads generated image to Supabase Storage and returns a signed URL.
 */
export async function uploadGeneratedSelfie(
  imageBytes: Uint8Array,
  userId: string,
  characterId: string,
): Promise<{ storagePath: string; signedUrl: string } | null> {
  try {
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    const timestamp = Date.now();
    const shortId = crypto.randomUUID().split("-")[0];
    const storagePath = `${userId}/${characterId}/${timestamp}_${shortId}.jpg`;

    const { error: uploadError } = await supabase.storage
      .from("generated-selfies")
      .upload(storagePath, imageBytes, {
        contentType: "image/jpeg",
        upsert: false,
      });

    if (uploadError) {
      console.error("Selfie upload failed:", uploadError);
      return null;
    }

    // 2026-05-07: bumped 3600 (1 hour) → 31_536_000 (1 year). The previous
    // TTL meant every photo (chat reply, daily_look card, shared photos)
    // 404'd after 1 h. Users reported "photos disappear after some time"
    // and daily_look cards going blank in the gallery. The bucket is
    // private, so a long-lived signed URL is the simplest fix that doesn't
    // require client-side re-signing on every render. storage_path is
    // also persisted on the messages row so a future re-sign / migrator
    // can refresh URLs in bulk if needed.
    const SIGNED_URL_TTL_SECONDS = 31_536_000; // 1 year
    const { data: signedData } = await supabase.storage
      .from("generated-selfies")
      .createSignedUrl(storagePath, SIGNED_URL_TTL_SECONDS);

    if (!signedData?.signedUrl) {
      console.error("Failed to create signed URL for selfie");
      return null;
    }

    return { storagePath, signedUrl: signedData.signedUrl };
  } catch (err) {
    console.error("Error uploading generated selfie:", err);
    return null;
  }
}
