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

  // State format: "user_id" (legacy) or "user_id:requested_service"
  // requested_service = "google_calendar" | "youtube" | "both"
  const stateParts = state.split(":");
  const userId = stateParts[0];
  const requestedService = stateParts[1] || null; // null = legacy (enable all by scopes)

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

    // 2. Get user's Google email — try multiple methods
    let googleEmail: string | null = null;

    // Method 1: Parse from id_token (JWT) if present — no extra API call needed
    if (tokens.id_token) {
      try {
        const parts = tokens.id_token.split(".");
        if (parts.length === 3) {
          const payload = JSON.parse(atob(parts[1].replace(/-/g, "+").replace(/_/g, "/")));
          googleEmail = payload.email || null;
        }
      } catch {
        // id_token parse failed, try next method
      }
    }

    // Method 2: Call userinfo API (requires openid/email scope — may not work)
    if (!googleEmail && tokens.access_token) {
      try {
        const userInfoRes = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
          headers: { Authorization: `Bearer ${tokens.access_token}` },
        });
        const userInfo = await userInfoRes.json();
        googleEmail = userInfo.email || null;
      } catch {
        // Non-critical
      }
    }

    // Method 3: Try tokeninfo v3 endpoint
    if (!googleEmail && tokens.access_token) {
      try {
        const tokenInfoRes = await fetch(
          `https://www.googleapis.com/oauth2/v3/tokeninfo?access_token=${tokens.access_token}`,
        );
        const tokenInfo = await tokenInfoRes.json();
        googleEmail = tokenInfo.email || null;
      } catch {
        // Non-critical
      }
    }

    // Method 4: Try people API (works with any Google token)
    if (!googleEmail && tokens.access_token) {
      try {
        const peopleRes = await fetch(
          "https://people.googleapis.com/v1/people/me?personFields=emailAddresses",
          { headers: { Authorization: `Bearer ${tokens.access_token}` } },
        );
        const people = await peopleRes.json();
        googleEmail = people.emailAddresses?.[0]?.value || null;
      } catch {
        // Non-critical
      }
    }

    // Method 5: Extract from state if client passed it (format: userId:service:email)
    if (!googleEmail && stateParts.length >= 3) {
      googleEmail = stateParts.slice(2).join(":"); // email might contain ":"? unlikely but safe
    }

    console.log(`[google-oauth-callback] Email resolution: ${googleEmail ?? "FAILED"}, methods tried: id_token, userinfo, tokeninfo, people, state`);

    // 3. Store tokens in Supabase — per Google account (user can use different accounts for Calendar vs YouTube)
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

    const newScopes = tokens.scope ? tokens.scope.split(" ") : [];
    const email = googleEmail || "unknown";
    const expiresAt = new Date(
      Date.now() + (tokens.expires_in || 3600) * 1000,
    ).toISOString();

    // Check for existing token for THIS google account
    const { data: existingToken } = await supabase
      .from("google_tokens")
      .select("scopes, refresh_token")
      .eq("user_id", userId)
      .eq("google_email", email)
      .maybeSingle();

    // Use actual scopes from the new token (with include_granted_scopes=true,
    // Google returns ALL previously granted scopes in the new token).
    // Don't blindly merge DB scopes — they may not match the actual access token.
    const mergedScopes = newScopes.length > 0 ? newScopes : ((existingToken?.scopes as string[]) ?? []);

    // Keep existing refresh_token if new one wasn't provided (Google only sends it on first consent)
    const refreshToken = tokens.refresh_token || existingToken?.refresh_token || null;

    // Upsert by (user_id, google_email) — each Google account gets its own row
    const { error: upsertError } = await supabase
      .from("google_tokens")
      .upsert(
        {
          user_id: userId,
          access_token: tokens.access_token,
          refresh_token: refreshToken,
          token_expires_at: expiresAt,
          scopes: mergedScopes,
          google_email: email,
          is_active: true,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id,google_email" },
      );

    if (upsertError) {
      console.error("[google-oauth-callback] DB upsert error:", upsertError);
      return Response.redirect(
        `${APP_SCHEME}://google-callback?status=error&error=db_error`,
        302,
      );
    }

    // 4. Upsert user_integrations — ONLY for the requested service.
    // Store google_email so context providers know which token to use.
    const scopeHasCalendar = newScopes.some((s: string) => s.includes("calendar"));
    const scopeHasYoutube = newScopes.some((s: string) => s.includes("youtube"));

    const enabledIntegrations: string[] = [];

    if (requestedService === "google_calendar" && scopeHasCalendar) {
      enabledIntegrations.push("google_calendar");
    } else if (requestedService === "youtube" && scopeHasYoutube) {
      enabledIntegrations.push("youtube");
    } else if (!requestedService) {
      // Legacy: no requested_service in state → enable all by scopes (backward compat)
      if (scopeHasCalendar) enabledIntegrations.push("google_calendar");
      if (scopeHasYoutube) enabledIntegrations.push("youtube");
    }

    for (const intType of enabledIntegrations) {
      await supabase.from("user_integrations").upsert(
        {
          user_id: userId,
          integration_type: intType,
          enabled: true,
          google_email: email,
          context_data: {},
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id, integration_type" },
      );
    }

    console.log(
      `[google-oauth-callback] Success for user=${userId}, email=${email}, service=${requestedService ?? "all"}, scopes=[${mergedScopes.join(",")}]`,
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
