// supabase/functions/twitch-oauth-callback/index.ts
//
// Handles Twitch OAuth2 redirect callback.
// 1. Receives auth code + state (user_id) from Twitch
// 2. Exchanges code for access + refresh tokens
// 3. Fetches Twitch user info (user_id, username)
// 4. Stores tokens in twitch_tokens table
// 5. Upserts user_integrations row for twitch
// 6. Redirects to app deep link

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const TWITCH_CLIENT_ID = Deno.env.get("TWITCH_CLIENT_ID") ?? "";
const TWITCH_CLIENT_SECRET = Deno.env.get("TWITCH_CLIENT_SECRET") ?? "";
const TWITCH_REDIRECT_URI = Deno.env.get("TWITCH_REDIRECT_URI") ?? "";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const APP_SCHEME = "com.rebelgames.persona";

Deno.serve(async (req) => {
  if (req.method !== "GET") {
    return new Response("Method not allowed", { status: 405 });
  }

  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state"); // user_id
  const error = url.searchParams.get("error");

  if (error) {
    console.error("[twitch-oauth-callback] User denied:", error);
    return Response.redirect(
      `${APP_SCHEME}://twitch-callback?status=denied&error=${encodeURIComponent(error)}`,
      302,
    );
  }

  if (!code || !state) {
    console.error("[twitch-oauth-callback] Missing code or state");
    return Response.redirect(
      `${APP_SCHEME}://twitch-callback?status=error&error=missing_params`,
      302,
    );
  }

  const userId = state;

  try {
    // 1. Exchange authorization code for tokens
    const tokenRes = await fetch("https://id.twitch.tv/oauth2/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: TWITCH_CLIENT_ID,
        client_secret: TWITCH_CLIENT_SECRET,
        code,
        grant_type: "authorization_code",
        redirect_uri: TWITCH_REDIRECT_URI,
      }),
    });

    const tokens = await tokenRes.json();

    if (tokens.error || !tokens.access_token) {
      console.error("[twitch-oauth-callback] Token exchange error:", tokens);
      return Response.redirect(
        `${APP_SCHEME}://twitch-callback?status=error&error=token_exchange`,
        302,
      );
    }

    // 2. Get Twitch user info
    let twitchUserId: string | null = null;
    let twitchUsername: string | null = null;

    try {
      const userRes = await fetch("https://api.twitch.tv/helix/users", {
        headers: {
          Authorization: `Bearer ${tokens.access_token}`,
          "Client-Id": TWITCH_CLIENT_ID,
        },
      });
      const userData = await userRes.json();
      if (userData.data?.[0]) {
        twitchUserId = userData.data[0].id;
        twitchUsername = userData.data[0].display_name || userData.data[0].login;
      }
    } catch {
      // Non-critical — continue without user info
    }

    // 3. Store tokens
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

    const expiresAt = new Date(
      Date.now() + (tokens.expires_in || 3600) * 1000,
    ).toISOString();

    const { error: upsertError } = await supabase
      .from("twitch_tokens")
      .upsert(
        {
          user_id: userId,
          access_token: tokens.access_token,
          refresh_token: tokens.refresh_token,
          token_expires_at: expiresAt,
          twitch_user_id: twitchUserId,
          twitch_username: twitchUsername,
          is_active: true,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id" },
      );

    if (upsertError) {
      console.error("[twitch-oauth-callback] DB upsert error:", upsertError);
      return Response.redirect(
        `${APP_SCHEME}://twitch-callback?status=error&error=db_error`,
        302,
      );
    }

    // 4. Upsert user_integrations
    await supabase.from("user_integrations").upsert(
      {
        user_id: userId,
        integration_type: "twitch",
        enabled: true,
        context_data: {},
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id, integration_type" },
    );

    console.log(
      `[twitch-oauth-callback] Success for user=${userId}, twitch=${twitchUsername} (${twitchUserId})`,
    );

    // 5. Redirect back to app
    return Response.redirect(
      `${APP_SCHEME}://twitch-callback?status=connected&username=${encodeURIComponent(twitchUsername || "")}`,
      302,
    );
  } catch (err) {
    console.error("[twitch-oauth-callback] Unexpected error:", err);
    return Response.redirect(
      `${APP_SCHEME}://twitch-callback?status=error&error=unexpected`,
      302,
    );
  }
});
