// _shared/fcm.ts
// Firebase Cloud Messaging (FCM) HTTP v1 API helper.
//
// Sends push notifications via the FCM v1 API using a Google service account.
// The service account JSON must be stored as a Supabase secret named
// FIREBASE_SERVICE_ACCOUNT (stringified JSON).
//
// Usage:
//   import { sendPush } from "../_shared/fcm.ts";
//   await sendPush({ token, title, body, data });

// Cache the OAuth2 access token so we don't re-generate for every message
// within a single function invocation.
let cachedToken: { value: string; expiresAt: number } | null = null;

interface ServiceAccount {
  project_id: string;
  private_key: string;
  client_email: string;
}

/** Base64url encode (no padding). */
function base64url(input: Uint8Array): string {
  return btoa(String.fromCharCode(...input))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

/** Base64url encode a string. */
function base64urlStr(str: string): string {
  return base64url(new TextEncoder().encode(str));
}

/** Import a PEM private key for RS256 signing. */
async function importPrivateKey(pem: string): Promise<CryptoKey> {
  const pemContents = pem
    .replace(/-----BEGIN PRIVATE KEY-----/, "")
    .replace(/-----END PRIVATE KEY-----/, "")
    .replace(/\s/g, "");

  const binaryDer = Uint8Array.from(atob(pemContents), (c) => c.charCodeAt(0));

  return crypto.subtle.importKey(
    "pkcs8",
    binaryDer,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );
}

/** Create a signed JWT for Google OAuth2. */
async function createJwt(sa: ServiceAccount): Promise<string> {
  const now = Math.floor(Date.now() / 1000);

  const header = base64urlStr(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = base64urlStr(
    JSON.stringify({
      iss: sa.client_email,
      sub: sa.client_email,
      aud: "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600,
      scope: "https://www.googleapis.com/auth/firebase.messaging",
    })
  );

  const signingInput = new TextEncoder().encode(`${header}.${payload}`);
  const key = await importPrivateKey(sa.private_key);
  const signature = new Uint8Array(
    await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, signingInput)
  );

  return `${header}.${payload}.${base64url(signature)}`;
}

/** Exchange a JWT for an OAuth2 access token from Google. */
async function getAccessToken(sa: ServiceAccount): Promise<string> {
  const now = Date.now();

  // Return cached token if still valid (with 60s buffer)
  if (cachedToken && cachedToken.expiresAt > now + 60_000) {
    return cachedToken.value;
  }

  const jwt = await createJwt(sa);

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: jwt,
    }),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`OAuth2 token exchange failed: ${res.status} ${text}`);
  }

  const data = await res.json();
  cachedToken = {
    value: data.access_token,
    expiresAt: now + (data.expires_in ?? 3600) * 1000,
  };

  return cachedToken.value;
}

/** Parse the FIREBASE_SERVICE_ACCOUNT secret. Returns null if not configured. */
function getServiceAccount(): ServiceAccount | null {
  const raw = Deno.env.get("FIREBASE_SERVICE_ACCOUNT");
  if (!raw) return null;

  try {
    const sa = JSON.parse(raw);
    if (!sa.project_id || !sa.private_key || !sa.client_email) {
      console.error("[FCM] Service account JSON missing required fields");
      return null;
    }
    return sa as ServiceAccount;
  } catch (e) {
    console.error("[FCM] Failed to parse FIREBASE_SERVICE_ACCOUNT:", e);
    return null;
  }
}

export interface PushPayload {
  token: string;
  title: string;
  body: string;
  imageUrl?: string;
  data?: Record<string, string>;
}

/**
 * Send a push notification via FCM HTTP v1 API.
 * Returns true on success, false on failure (logs errors internally).
 *
 * Requires FIREBASE_SERVICE_ACCOUNT Supabase secret containing the
 * Firebase service account JSON (downloaded from Firebase Console →
 * Project Settings → Service Accounts → Generate New Private Key).
 */
export async function sendPush(payload: PushPayload): Promise<boolean> {
  const sa = getServiceAccount();
  if (!sa) {
    console.log("[FCM] No service account configured — skipping push");
    return false;
  }

  try {
    const accessToken = await getAccessToken(sa);

    const res = await fetch(
      `https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          message: {
            token: payload.token,
            notification: {
              title: payload.title,
              body: payload.body,
              ...(payload.imageUrl ? { image: payload.imageUrl } : {}),
            },
            data: {
              ...(payload.data ?? {}),
              ...(payload.imageUrl ? { image_url: payload.imageUrl } : {}),
            },
            android: {
              priority: "high",
              ...(payload.imageUrl ? { notification: { image: payload.imageUrl } } : {}),
            },
            apns: {
              payload: {
                aps: {
                  sound: "default",
                  badge: 1,
                  "mutable-content": 1,
                },
              },
              fcm_options: payload.imageUrl ? { image: payload.imageUrl } : undefined,
            },
          },
        }),
      }
    );

    if (!res.ok) {
      const text = await res.text();
      console.error(`[FCM] Push failed (${res.status}):`, text);
      return false;
    }

    return true;
  } catch (e) {
    console.error("[FCM] Push error:", e);
    return false;
  }
}
