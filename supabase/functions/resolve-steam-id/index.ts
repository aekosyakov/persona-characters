// supabase/functions/resolve-steam-id/index.ts
//
// Resolves a Steam profile URL, vanity name, or raw Steam ID
// into a verified Steam ID + profile info.
// Called by Flutter client when user connects Steam.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const STEAM_API_KEY = Deno.env.get("STEAM_API_KEY") ?? "";
const STEAM_API = "https://api.steampowered.com";

Deno.serve(async (req) => {
  if (req.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }

  // Verify auth
  const authHeader = req.headers.get("Authorization");
  if (!authHeader) {
    return jsonResponse({ error: "Unauthorized" }, 401);
  }

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_ANON_KEY")!,
    { global: { headers: { Authorization: authHeader } } },
  );
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    return jsonResponse({ error: "Unauthorized" }, 401);
  }

  if (!STEAM_API_KEY) {
    return jsonResponse({ error: "Steam API not configured" }, 500);
  }

  try {
    const { input } = await req.json();
    if (!input || typeof input !== "string") {
      return jsonResponse({ error: "Missing input" }, 400);
    }

    const parsed = parseSteamInput(input.trim());

    let steamId: string;

    if (parsed.type === "vanity") {
      // Resolve vanity URL to Steam ID
      const res = await fetchJSON(
        `${STEAM_API}/ISteamUser/ResolveVanityURL/v1/?key=${STEAM_API_KEY}&vanityurl=${parsed.value}`,
      );
      if (res.response?.success !== 1) {
        return jsonResponse({ error: "Steam profile not found" }, 404);
      }
      steamId = res.response.steamid;
    } else {
      steamId = parsed.value;
    }

    // Verify profile exists and get info
    const summary = await fetchJSON(
      `${STEAM_API}/ISteamUser/GetPlayerSummaries/v2/?key=${STEAM_API_KEY}&steamids=${steamId}`,
    );

    const player = summary.response?.players?.[0];
    if (!player) {
      return jsonResponse({ error: "Steam profile not found" }, 404);
    }

    return jsonResponse({
      steam_id: steamId,
      username: player.personaname,
      avatar: player.avatarfull,
      is_public: player.communityvisibilitystate === 3,
      profile_url: player.profileurl,
    });
  } catch (err) {
    console.error("[resolve-steam-id] Error:", err);
    return jsonResponse({ error: "Internal error" }, 500);
  }
});

// ────────────────────────────────────────────
// Input parsing
// ────────────────────────────────────────────

function parseSteamInput(
  input: string,
): { type: "id" | "vanity"; value: string } {
  // Direct 64-bit Steam ID
  if (/^\d{17}$/.test(input)) {
    return { type: "id", value: input };
  }

  // Profile URL with numeric ID
  const idMatch = input.match(/steamcommunity\.com\/profiles\/(\d{17})/);
  if (idMatch) {
    return { type: "id", value: idMatch[1] };
  }

  // Vanity URL
  const vanityMatch = input.match(/steamcommunity\.com\/id\/([^/]+)/);
  if (vanityMatch) {
    return { type: "vanity", value: vanityMatch[1] };
  }

  // Assume vanity name if nothing else matches
  return { type: "vanity", value: input };
}

// ────────────────────────────────────────────
// Helpers
// ────────────────────────────────────────────

async function fetchJSON(url: string) {
  const res = await fetch(url);
  return res.json();
}

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
