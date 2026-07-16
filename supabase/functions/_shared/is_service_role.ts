// supabase/functions/_shared/is_service_role.ts
//
// Single source of truth for the "is this call from a trusted internal
// caller?" guard used by cron / service-only edge functions.
//
// SECURITY: this accepts ONLY an exact match against the real
// SUPABASE_SERVICE_ROLE_KEY. The previous per-function implementations had a
// fallback that base64-decoded the JWT payload and trusted
// `payload.role === "service_role"` WITHOUT verifying the signature — a forged
// unsigned token (plus the public anon apikey) bypassed the guard on every
// service function (delete memories, send photos/pushes, burn image-gen).
//
// All legitimate internal callers present the actual service-role key:
//   - pg_cron jobs POST with `Bearer <service_role_key>` (see migration 00027)
//   - inline callers (chat_core) build the service-role client directly
// so the exact match is both necessary and sufficient.

const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

/** True only when the request carries the exact service-role bearer key. */
export function isServiceRole(req: Request): boolean {
  const authHeader = req.headers.get("Authorization") ?? "";
  return authHeaderIsServiceRole(authHeader);
}

/** String-arg variant for callers that already extracted the header. */
export function authHeaderIsServiceRole(authHeader: string): boolean {
  return SERVICE_ROLE_KEY.length > 0 &&
    authHeader === `Bearer ${SERVICE_ROLE_KEY}`;
}
