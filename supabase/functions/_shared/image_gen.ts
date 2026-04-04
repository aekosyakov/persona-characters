// supabase/functions/_shared/image_gen.ts
// Generates character selfie images using Gemini's image generation API.
// Uses the SAME proven approach as generate_gallery.py:
//   1. Reference image (first gallery photo) drives face consistency
//   2. Strict reference instructions: match face, hair COLOR, eyes, skin — ignore outfit/bg
//   3. Scene description provides only the new setting/outfit/pose
//   4. NO Claude refinement — text should NOT override the reference image

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const GEMINI_API_KEY = Deno.env.get("GEMINI_API_KEY")!;
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const GEMINI_MODEL = "gemini-3-pro-image-preview";
const GEMINI_API_URL = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;
const GENERATION_TIMEOUT_MS = 45_000;
const MAX_RETRIES = 1;

import {
  PIXAR_STYLE_SUFFIX,
  STYLE_DIRECTIVES as UGC_STYLES,
  SAFETY_SUFFIX,
} from "./avatar_prompts.ts";

/** Default style directive for curated characters */
const STYLE_SHORT = PIXAR_STYLE_SUFFIX;

interface VisualIdentity {
  physical_description?: string;
  signature_look?: string;
}

/**
 * Reference instruction — IDENTICAL to the proven generate_gallery.py approach.
 * This is the critical text that makes Gemini actually follow the reference image.
 */
const REFERENCE_INSTRUCTION =
  "This is a reference photo of the character. " +
  "Match ONLY the face, facial features, hair COLOR, hair texture, skin tone, eye color, and body type. " +
  "The hair color in this reference is the TRUE hair color — always use it, ignore any hair color mentioned in the scene text. " +
  "The EYE COLOR in the reference is the TRUE eye color — match it exactly, never change it. " +
  "Do NOT copy the outfit, accessories, jewelry, flowers, tattoos, or background from the reference — " +
  "those should come entirely from the scene description. " +
  "IMPORTANT QUALITY RULES: The character must have exactly two arms and two hands with five fingers each. " +
  "No scars, cuts, scratches, wounds, bruises, bandages, or blemishes on the skin — " +
  "the skin must be clean, smooth, and flawless. No extra limbs, no deformed hands, no missing fingers. " +
  "This is a cute, friendly, attractive Pixar-style character — keep the look warm and appealing. " +
  "If any animals or pets appear in the scene, match their breed, size, and coloring exactly as described in the text. " +
  "Create a vivid scene with rich environment and atmospheric lighting — " +
  "like a beautiful still from a Pixar movie. The scene should feel alive and specific, not a generic portrait. " +
  "Generate this character in the following new scene: ";

/**
 * Builds the scene prompt from visual_identity + scene description.
 * Mirrors generate_gallery.py's build_prompt — keeps identity minimal (age, ethnicity, eyes, skin)
 * and does NOT include hair description (reference image handles that).
 */
function buildScenePrompt(
  sceneDescription: string,
  visualIdentity: VisualIdentity | null,
  styleOverride?: string | null,
): string {
  const phys = visualIdentity?.physical_description ?? "";
  const look = visualIdentity?.signature_look ?? "";

  // Extract key identity traits (age, ethnicity, eyes, skin) — skip hair!
  // The reference image handles hair color. Text hair descriptions CONFLICT with reference.
  let identityStr = "";
  if (phys) {
    identityStr = phys;
  }

  const parts = [
    identityStr,
    sceneDescription,
    look ? `Wearing: ${look}` : "",
    `${styleOverride || STYLE_SHORT}, upper body focus, rich detailed environment, warm appealing lighting, 3:4 portrait orientation.`,
    "Clean flawless skin, no scars, no scratches, no wounds, no blemishes.",
    "Correct anatomy: exactly 2 arms, 2 hands with 5 fingers each.",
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
  // For UGC characters, fetch generation_style to use correct art style
  let styleOverride: string | null = null;
  if (characterId.includes("-")) {
    try {
      const sb = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
      const { data } = await sb.from("characters").select("generation_style").eq("id", characterId).maybeSingle();
      const gs = data?.generation_style as string | null;
      if (gs && UGC_STYLES[gs]) styleOverride = UGC_STYLES[gs];
    } catch { /* use default */ }
  }

  // Fetch the BEST reference image — try first gallery image, then avatar
  const referenceBase64 = await fetchBestReferenceImage(characterId);

  if (!referenceBase64) {
    console.warn(`No reference image found for ${characterId} — generation quality will suffer`);
  }

  // Build scene prompt (identity + scene, NO hair description to avoid conflicts)
  const scenePrompt = buildScenePrompt(sceneDescription, visualIdentity, styleOverride);

  // Combine reference instruction + scene prompt (same structure as generate_gallery.py)
  const fullPrompt = referenceBase64
    ? REFERENCE_INSTRUCTION + scenePrompt
    : scenePrompt; // Without reference, just use scene prompt directly

  console.log(`Image gen for ${characterId} (ref: ${referenceBase64 ? 'yes' : 'NO'}): ${scenePrompt.slice(0, 150)}...`);

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      const result = await callGeminiImageGen(fullPrompt, referenceBase64);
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
      console.error(`Gemini image generation failed (attempt ${attempt + 1}):`, err);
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

  const style = STYLE_SHORT;
  const noPeopleClause = sceneType === "pet"
    ? "no humans in frame, focus on the animal, cute and detailed"
    : "no people in frame";

  const prompt = [
    sceneDescription,
    `${style}, ${noPeopleClause}, atmospheric lighting, 3:4 portrait orientation.`,
    "Rich detailed environment, warm appealing lighting, like a beautiful still from a Pixar movie.",
    SAFETY_SUFFIX,
  ].join(". ");

  console.log(`Scene image gen (${sceneType}): ${prompt.slice(0, 150)}...`);

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      const result = await callGeminiImageGen(prompt, null);
      if (result) return result;
    } catch (err) {
      const errStr = String(err);
      if (errStr.includes("429") || errStr.includes("RESOURCE_EXHAUSTED")) {
        if (attempt < MAX_RETRIES) {
          console.log("Gemini rate limited (scene), retrying in 5s...");
          await new Promise((r) => setTimeout(r, 5000));
          continue;
        }
      }
      console.error(`Scene image gen failed (attempt ${attempt + 1}):`, err);
    }
  }

  return null;
}

/**
 * Fetches the best reference image for a character.
 * Priority: first gallery image > avatar > chat_avatar
 * Gallery images are higher quality and the same ones used by generate_gallery.py.
 */
async function fetchBestReferenceImage(characterId: string): Promise<string | null> {
  // UGC characters have UUID ids (contain hyphens), curated have slugs
  const isUgc = characterId.includes("-");

  if (isUgc) {
    // UGC: go directly to ugc-avatars public bucket
    try {
      const publicUrl = `${SUPABASE_URL}/storage/v1/object/public/ugc-avatars/${characterId}/selected.png`;
      console.log(`Fetching UGC reference: ${publicUrl}`);
      const response = await fetch(publicUrl, {
        signal: AbortSignal.timeout(10_000),
      });
      if (response.ok) {
        const buffer = await response.arrayBuffer();
        const bytes = new Uint8Array(buffer);
        if (bytes.length >= 10_000) {
          let binary = "";
          for (let i = 0; i < bytes.length; i += 8192) {
            binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
          }
          console.log(`Using UGC reference for ${characterId} (${Math.round(bytes.length / 1024)}KB)`);
          return btoa(binary);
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

      const buffer = await response.arrayBuffer();
      const bytes = new Uint8Array(buffer);

      if (bytes.length < 10_000) continue;

      let binary = "";
      for (let i = 0; i < bytes.length; i += 8192) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
      }

      console.log(`Using reference: ${remotePath} (${Math.round(bytes.length / 1024)}KB)`);
      return btoa(binary);
    } catch {
      continue;
    }
  }

  console.error(`No valid reference image found for ${characterId}`);
  return null;
}

/**
 * Calls Gemini REST API for image generation.
 * Returns JPEG bytes or null.
 */
async function callGeminiImageGen(
  prompt: string,
  referenceImageBase64: string | null,
): Promise<Uint8Array | null> {
  const parts: Array<Record<string, unknown>> = [];

  // Reference image FIRST (same order as generate_gallery.py)
  if (referenceImageBase64) {
    parts.push({
      inline_data: {
        mime_type: "image/jpeg",
        data: referenceImageBase64,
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

    const { data: signedData } = await supabase.storage
      .from("generated-selfies")
      .createSignedUrl(storagePath, 3600);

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
