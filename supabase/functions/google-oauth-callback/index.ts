// supabase/functions/google-oauth-callback/index.ts
//
// Handles Google OAuth2 redirect callback.
// 1. Receives auth code + state (user_id) from Google
// 2. Exchanges code for access + refresh tokens
// 3. Stores tokens in google_tokens table
// 4. Upserts user_integrations row for google_calendar
// 5. Redirects to app deep link

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const GOOGLE_CLIENT_ID = Deno.env.get("GOOGLE_CLIENT_ID")!;
const GOOGLE_CLIENT_SECRET = Deno.env.get("GOOGLE_CLIENT_SECRET")!;
const GOOGLE_REDIRECT_URI = Deno.env.get("GOOGLE_REDIRECT_URI")!;
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const APP_SCHEME = "com.rebelgames.persona";

Deno.serve(async (req) => {
  // Only accept GET (Google redirects via GET with query params)
  if (req.method !== "GET") {
    return new Response("Method not allowed", { status: 405 });
  }

  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state"); // user_id
  const error = url.searchParams.get("error");

  // User denied access
  if (error) {
    console.error("[google-oauth-callback] User denied:", error);
    return Response.redirect(
      `${APP_SCHEME}://google-callback?status=denied&error=${encodeURIComponent(error)}`,
      302,
    );
  }

  if (!code || !state) {
    console.error("[google-oauth-callback] Missing code or state");
    return Response.redirect(
      `${APP_SCHEME}://google-callback?status=error&error=missing_params`,
      302,
    );
  }

  const userId = state;

  try {
    // 1. Exchange authorization code for tokens
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: GOOGLE_CLIENT_ID,
        client_secret: GOOGLE_CLIENT_SECRET,
        redirect_uri: GOOGLE_REDIRECT_URI,
        grant_type: "authorization_code",
      }),
    });

    const tokens = await tokenRes.json();

    if (tokens.error) {
      console.error("[google-oauth-callback] Token exchange error:", tokens.error, tokens.error_description);
      return Response.redirect(
        `${APP_SCHEME}://google-callback?status=error&error=${encodeURIComponent(tokens.error)}`,
        302,
      );
    }

    if (!tokens.refresh_token) {
      console.warn("[google-oauth-callback] No refresh_token received. Did you pass access_type=offline&prompt=consent?");
    }

    // 2. Get user's Google email for display
    let googleEmail: string | null = null;
    if (tokens.access_token) {
      try {
        const userInfoRes = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
          headers: { Authorization: `Bearer ${tokens.access_token}` },
        });
        const userInfo = await userInfoRes.json();
        googleEmail = userInfo.email || null;
      } catch {
        // Non-critical, continue without email
      }
    }

    // 3. Store tokens in Supabase
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

    const scopes = tokens.scope ? tokens.scope.split(" ") : [];
    const expiresAt = new Date(
      Date.now() + (tokens.expires_in || 3600) * 1000,
    ).toISOString();

    const { error: upsertError } = await supabase
      .from("google_tokens")
      .upsert(
        {
          user_id: userId,
          access_token: tokens.access_token,
          refresh_token: tokens.refresh_token,
          token_expires_at: expiresAt,
          scopes,
          google_email: googleEmail,
          is_active: true,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id" },
      );

    if (upsertError) {
      console.error("[google-oauth-callback] DB upsert error:", upsertError);
      return Response.redirect(
        `${APP_SCHEME}://google-callback?status=error&error=db_error`,
        302,
      );
    }

    // 4. Upsert user_integrations so user_context.ts picks it up
    const enabledIntegrations: string[] = [];
    if (scopes.some((s: string) => s.includes("calendar"))) {
      enabledIntegrations.push("google_calendar");
    }
    if (scopes.some((s: string) => s.includes("youtube"))) {
      enabledIntegrations.push("youtube");
    }

    for (const intType of enabledIntegrations) {
      await supabase.from("user_integrations").upsert(
        {
          user_id: userId,
          integration_type: intType,
          enabled: true,
          context_data: {},
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id, integration_type" },
      );
    }

    console.log(
      `[google-oauth-callback] Success for user=${userId}, scopes=[${scopes.join(",")}], email=${googleEmail}`,
    );

    // 5. Redirect back to app
    const scopeParam = enabledIntegrations.join(",");
    return Response.redirect(
      `${APP_SCHEME}://google-callback?status=connected&scopes=${scopeParam}&email=${encodeURIComponent(googleEmail || "")}`,
      302,
    );
  } catch (err) {
    console.error("[google-oauth-callback] Unexpected error:", err);
    return Response.redirect(
      `${APP_SCHEME}://google-callback?status=error&error=unexpected`,
      302,
    );
  }
});
