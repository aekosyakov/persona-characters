# Google OAuth Integration — Setup & Troubleshooting

## Architecture

```
Flutter App                    Supabase Edge Functions              Google APIs
─────────────                  ──────────────────────              ───────────
1. Build OAuth URL ──────────> 2. google-oauth-callback            
   (accounts.google.com)          - exchanges code for tokens       
                                  - stores in google_tokens          
                                  - upserts user_integrations        
                                  - redirects to app deep link       

3. Chat message ─────────────> 4. buildUserContext()               5. Calendar API
                                  → getCalendarContext()  ────────> 6. YouTube API
                                  → getYouTubeContext()   ────────> 7. Twitch API (separate OAuth)
                                  → getTwitchContext()
```

## Google Cloud Console Setup

**Project ID:** 324774980487 (Persona AI)

### 1. Enable APIs

Go to [APIs & Services → Library](https://console.cloud.google.com/apis/library):

- **Google Calendar API** — required for calendar integration
- **YouTube Data API v3** — required for YouTube integration
- **People API** — used for email resolution in OAuth callback

If an API is not enabled, the context provider will get 403 errors. These errors were previously cached (now fixed — empty results from API errors are skipped).

### 2. OAuth Consent Screen

- **App name:** Persona AI
- **Support email:** rebel.gg.team@gmail.com
- **Branding:** Logo uploaded, branding verification passed
- **App verification:** NOT yet submitted (requires video demo + scope justification)
  - Until verified, users see "This app hasn't been verified" warning
  - Test users can bypass via Advanced → "Go to Persona AI (unsafe)"
  - Submit at: OAuth consent screen → Verification Center → Data access

### 3. Test Users

Add test accounts at OAuth consent screen → Test users. Only these accounts can complete OAuth while the app is unverified.

### 4. Scopes

Register these scopes in OAuth consent screen → Data access:
- `https://www.googleapis.com/auth/calendar.readonly`
- `https://www.googleapis.com/auth/youtube.readonly`
- `https://www.googleapis.com/auth/userinfo.email`
- `https://www.googleapis.com/auth/userinfo.profile`

### 5. Credentials

- **Web client ID** → `GOOGLE_CLIENT_ID` env var in Supabase
- **Web client secret** → `GOOGLE_CLIENT_SECRET` env var in Supabase
- **iOS client ID** → `GOOGLE_IOS_CLIENT_ID` (for native OAuth if needed)
- **Redirect URI:** `{SUPABASE_URL}/functions/v1/google-oauth-callback`

## OAuth Flow (Flutter → Server)

### Flutter builds the URL:

```dart
final authUrl = Uri.https('accounts.google.com', '/o/oauth2/v2/auth', {
  'client_id': clientId,
  'redirect_uri': redirectUri,
  'response_type': 'code',
  'scope': 'openid email https://www.googleapis.com/auth/calendar.readonly',
  'access_type': 'offline',
  'prompt': 'consent',
  'include_granted_scopes': 'true',  // CRITICAL — preserves scopes across reconnections
  'state': '$userId:google_calendar',
});
```

### Critical parameters:

| Parameter | Value | Why |
|---|---|---|
| `access_type` | `offline` | Gets a refresh_token (not just access_token) |
| `prompt` | `consent` | Forces consent screen, ensures refresh_token is returned |
| `include_granted_scopes` | `true` | **CRITICAL** — when reconnecting one service, Google includes ALL previously granted scopes in the new token. Without this, reconnecting Calendar overwrites the YouTube token. |
| `state` | `userId:service` | Tells callback which integration to enable |

### State format: `userId:service`

- `userId:google_calendar` — enable Calendar integration
- `userId:youtube` — enable YouTube integration
- `userId` (no colon) — legacy, enables all by scopes

## Token Storage

### `google_tokens` table

One row per (user_id, google_email). Contains:
- `access_token` — short-lived (~1h), auto-refreshed by context providers
- `refresh_token` — long-lived, used to get new access tokens
- `scopes` — array of granted scopes
- `is_active` — set to false on revocation/401

### `user_integrations` table

One row per (user_id, integration_type). Contains:
- `google_email` — which Google account this integration uses
- `enabled` — user can toggle on/off
- `context_data` — unused for Google integrations (data fetched server-side)

### Token lookup flow (in context providers):

1. Find `user_integrations` row → get `google_email`
2. Find `google_tokens` row matching that email
3. Filter for token with the right scope (e.g., `calendar`)
4. Refresh access_token if expired
5. Call Google API

## Context Providers

### Calendar (`google_calendar.ts`)
- Fetches today + tomorrow events from Google Calendar API
- 15-minute cache in `calendar_context_cache` table
- Extracts user timezone from event data (e.g., `Europe/Amsterdam`)
- Formats times in user's timezone (not UTC)
- Derives mood for cross-integration playlist suggestions
- Privacy: sensitive events (therapy, doctor, dates) are redacted

### YouTube (`youtube_context.ts`)
- Fetches subscriptions (up to 200) + liked videos (last 50)
- 24-hour cache in `youtube_context_cache` table
- Derives interest categories from subscription titles
- Empty results from API errors are NOT cached (fix applied)
- Privacy: character presents topics as own curiosity, never mentions YouTube

### Twitch (`twitch_context.ts`)
- Separate OAuth (not Google) via Twitch API
- Fetches followed channels + currently live streams
- Shows what streamers are live right now

## Common Issues & Fixes

### "YouTube Data API has not been used in project"
**Cause:** API not enabled in Google Cloud Console.
**Fix:** Enable it at APIs & Services → Library.
**Gotcha:** Empty results were being cached for 24h. Now fixed — errors skip cache.

### "Request had insufficient authentication scopes"
**Cause:** User reconnected one service (e.g., Calendar), which overwrote the access token. New token only has Calendar scope, not YouTube.
**Fix:** Add `include_granted_scopes=true` to the OAuth URL in Flutter. This tells Google to include all previously granted scopes in the new token.

### Calendar shows wrong times (UTC instead of local)
**Cause:** Server runs in UTC, `toLocaleTimeString()` formats in server timezone.
**Fix:** Extract timezone from Google Calendar event data (`start.timeZone`) and use `Intl.DateTimeFormat` with that timezone.

### Calendar connected to wrong Google account
**Cause:** Google OAuth popup defaults to whatever account the user last used. If user has multiple accounts, they might not notice which one is selected.
**Fix:** Check `user_integrations.google_email` matches expected account. User must disconnect and reconnect, selecting the correct account in Google's account chooser.

### Token refresh fails
**Cause:** Usually `refresh_token` is missing (happens if `prompt=consent` wasn't in the OAuth URL).
**Fix:** Ensure `prompt: 'consent'` and `access_type: 'offline'` in OAuth URL.

## Deploying Changes

```bash
# Context providers (calendar, youtube, twitch)
supabase functions deploy chat-stream --no-verify-jwt
supabase functions deploy scheduled-messages --no-verify-jwt

# OAuth callback
supabase functions deploy google-oauth-callback --no-verify-jwt

# After fixing context provider bugs, clear stale caches:
DELETE FROM calendar_context_cache WHERE user_id = '...';
DELETE FROM youtube_context_cache WHERE user_id = '...';
```

## App Verification (for production)

To remove the "unverified app" warning for non-test users:

1. Go to OAuth consent screen → Verification Center → Data access
2. Add all scopes used
3. Submit verification with:
   - **Video demo** (~2 min screencast): show OAuth flow + character using Calendar/YouTube data in chat
   - **Scope justification**: explain why each scope is needed
   - **Privacy policy**: already at personaai.vip/privacy
4. Timeline: 2-6 weeks review

Record the demo from the app (as a test user, everything works):
1. Settings → Integrations → Connect YouTube → OAuth flow
2. Chat → character references YouTube interests
3. Settings → Connect Calendar → OAuth flow
4. Chat → character mentions calendar events
