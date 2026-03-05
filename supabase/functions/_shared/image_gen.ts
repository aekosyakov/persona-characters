// supabase/functions/_shared/image_gen.ts
// Generates character selfie images using Gemini's image generation API.
// Uses reference avatar + visual_identity + style directive for consistency.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const GEMINI_API_KEY = Deno.env.get("GEMINI_API_KEY")!;
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const GEMINI_MODEL = "gemini-3-pro-image-preview";
const GEMINI_API_URL = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;
const GENERATION_TIMEOUT_MS = 30_000;
const MAX_RETRIES = 1;

/** Style directive — must match characters/_shared/style_directive.json */
const STYLE_SHORT =
  "Pixar-style 3D render, smooth stylized skin, cinematic lighting, warm tones, " +
  "expressive eyes, soft bokeh, polished animated film quality, single character only, " +
  "NOT a grid, NOT multiple panels";

interface VisualIdentity {
  physical_description?: string;
  signature_look?: string;
}

/**
 * Generates a character selfie image using Gemini.
 *
 * @param characterId - Character ID for fetching reference avatar
 * @param sceneDescription - Scene description from the {{selfie:...}} tag
 * @param visualIdentity - Character's visual_identity from DB
 * @returns JPEG bytes of the generated image, or null on failure
 */
export async function generateCharacterImage(
  characterId: string,
  sceneDescription: string,
  visualIdentity: VisualIdentity | null,
): Promise<Uint8Array | null> {
  // Build the identity string from visual_identity
  const identity = visualIdentity?.physical_description ?? "";
  const look = visualIdentity?.signature_look ?? "";
  const identityStr = [identity, look].filter(Boolean).join(". ");

  // Build the full prompt
  const prompt = [
    "This is the reference character. Generate this SAME character (same face, same features) in a new scene.",
    identityStr ? `Character: ${identityStr}` : "",
    `Scene: ${sceneDescription}`,
    `Style: ${STYLE_SHORT}, upper body focus, 3:4 portrait aspect ratio.`,
  ].filter(Boolean).join("\n\n");

  // Fetch reference avatar from public bucket
  const avatarBase64 = await fetchReferenceAvatar(characterId);

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      const result = await callGeminiImageGen(prompt, avatarBase64);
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
 * Fetches the character's chat avatar as base64 for use as reference image.
 */
async function fetchReferenceAvatar(characterId: string): Promise<string | null> {
  try {
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    const remotePath = `${characterId}/chat_avatar.jpg`;

    const { data } = await supabase.storage
      .from("character-images")
      .createSignedUrl(remotePath, 300);

    if (!data?.signedUrl) {
      console.error(`No signed URL for avatar: ${remotePath}`);
      return null;
    }

    const response = await fetch(data.signedUrl, {
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      console.error(`Failed to fetch avatar: ${response.status}`);
      return null;
    }

    const buffer = await response.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    let binary = "";
    for (let i = 0; i < bytes.length; i += 8192) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    }
    return btoa(binary);
  } catch (err) {
    console.error("Error fetching reference avatar:", err);
    return null;
  }
}

/**
 * Calls Gemini REST API for image generation.
 * Returns JPEG bytes or null.
 */
async function callGeminiImageGen(
  prompt: string,
  referenceImageBase64: string | null,
): Promise<Uint8Array | null> {
  // Build the parts array
  const parts: Array<Record<string, unknown>> = [];

  // Add reference image if available
  if (referenceImageBase64) {
    parts.push({
      inline_data: {
        mime_type: "image/jpeg",
        data: referenceImageBase64,
      },
    });
  }

  // Add text prompt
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

  // Find the image part in the response
  for (const part of candidates[0].content.parts) {
    if (part.inlineData?.data) {
      // Decode base64 to bytes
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
      .createSignedUrl(storagePath, 3600); // 1 hour expiry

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
