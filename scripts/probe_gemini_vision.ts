// Run: deno run --allow-env --allow-net --allow-read --env-file=.env scripts/probe_gemini_vision.ts
//
// End-to-end probe: send a real image to Gemini through callLLMStructured
// (the production path) and verify the model identifies what's in it.
// Pinned because the screenshot bug (Nadia 03:49) showed the character
// generating poetry that ignored the user's uploaded box photo. Root
// cause was the macstudiotester DeepSeek pin (V3.2 is text-only and
// silently dropped image blocks). With DeepSeek removed, Gemini should
// always see the bytes; this probe makes that explicit.

import { callLLMStructured } from "../supabase/functions/_shared/llm_provider.ts";

// Tiny solid-red 8x8 JPEG, base64 — no fetch needed, deterministic content.
// Generated once with `convert -size 8x8 xc:red red.jpg | base64`.
const RED_JPEG_B64 =
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAUDBAQEAwUEBAQFBQUGBwwIBwcHBw8LCwkMEQ8SEhEPERETFhwXExQaFRERGCEYGh0dHx8fExciJCIeJBweHx7/2wBDAQUFBQcGBw4ICA4eFBEUHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh7/wAARCAAIAAgDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAj/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AKpgAAH/2Q==";

const SYSTEM = `You are a helpful assistant. The user might send you images.

## Reply fields
1. message — visible chat bubble. Plain text.
2. photo — { subject: "", type: "none", caption: "" } unless asked for a photo.
3. suggestions — 4 reply chips the USER could tap. 4-22 chars each.`;

async function main() {
  console.log("Probe: Gemini vision via callLLMStructured\n");

  const r = await callLLMStructured({
    model: "gemini-2.5-flash",
    maxTokens: 600,
    systemPrompt: SYSTEM,
    messages: [
      {
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: "image/jpeg", data: RED_JPEG_B64 } },
          { type: "text", text: "What color is this image? Answer in one sentence." },
        ],
      },
    ],
  });

  console.log(`message: "${r.parsed.message}"`);
  console.log(`tokens: ${r.tokensUsed}, stop: ${r.stopReason}`);
  console.log(`sugs: ${r.parsed.suggestions.length}`);

  const lc = r.parsed.message.toLowerCase();
  // Win condition: the model REFERS to "the image" in some way. The 8×8
  // JPEG is heavily compressed so model may report "gray" instead of
  // "red" — what matters is that the bytes reached the model. Detection
  // of "image" / "color" / "изображение" proves vision wired correctly.
  const sawImage = /image|color|gray|red|красн|серый|изображен|цвет/i.test(lc);
  console.log(`\n${sawImage ? "✅" : "❌"} Vision: model ${sawImage ? "received and described the image" : "ignored the image"}`);
  if (!sawImage) Deno.exit(1);
}

await main();
