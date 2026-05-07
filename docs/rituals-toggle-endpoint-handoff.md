# Rituals — Toggle Endpoint Handoff (server-side TODO)

**Status:** server-side TODO. Client UI is shipped (`persona_ai` branch `development`, commits `21f0452` → `b471667`) — the rituals settings screen lives in Insights tab, lists each ritual, and renders a `Switch` widget per row. Today the switch is permanently disabled (`onChanged: null`) because the underlying `user_character_rituals.enabled` column has no write path. This doc specifies the server work to give the switch teeth.

**Date:** 2026-05-04
**Predecessor:** `rituals-level-gating-handoff.md` (which shipped the level-gating + Pulse `ritual_unlock` rewards)
**Driver:** client (persona_ai) shipped a redesigned Insights tab showing each ritual with state + cadence + lock/disabled state. The `Switch` is read-only because no toggle endpoint exists.
**Client commit referencing this gap:** `51fe12e` (`rituals: add RitualsSettingsTile widget`) — `onChanged: null` with comment `V1 read-only — toggle blocked by server gap`.

---

## 1. Problem

Today's RLS on `user_character_rituals` (Migration 00153, lines 33–36) only grants SELECT to authenticated users:

```sql
CREATE POLICY "Users read own ritual state"
  ON public.user_character_rituals
  FOR SELECT USING (auth.uid() = user_id);
```

GRANTs are SELECT-only too (line 63):

```sql
GRANT SELECT ON public.user_character_rituals TO authenticated;
GRANT ALL    ON public.user_character_rituals TO service_role;
```

So the only mutator path is service-role-only — used today by `cron-rituals` and `ritual_emit.ts` to create/update rows on dispatch. There's no path for an authenticated user to flip `enabled` from the client.

Per `photo-packs-and-rituals-v1-spec.md` § 13 each ritual has on/off semantics ("Friday Watchlist: opt-in toggle in Insights"), so this is a V1 product gap, not a deferred feature.

---

## 2. Recommended approach: new edge function endpoint

Add a POST handler to the existing `supabase/functions/rituals/index.ts` (cleaner than splitting across two functions). The endpoint accepts:

```jsonc
POST /functions/v1/rituals
Authorization: Bearer <user_jwt>
Content-Type: application/json

{
  "character_id": "lena",
  "ritual_id": "friday_watchlist",
  "enabled": false
}
```

Response on success:

```jsonc
200 OK
{ "ritual_id": "friday_watchlist", "enabled": false }
```

Response on validation error:

```jsonc
400 { "error": "missing_ritual_id" }
400 { "error": "ritual_locked_level" }   // user level < unlock_level — refuse to enable
404 { "error": "ritual_not_found" }
401 { "error": "missing_auth" }
```

Why an edge function over plain UPDATE RLS:
- **Server can validate the new state.** A user shouldn't be able to enable a ritual they haven't unlocked yet (`userLevel < unlock_level`); the GET endpoint already computes that. Mirroring that gate in a SQL UPDATE policy is awkward — it requires a cross-table check via subquery in `WITH CHECK`, which is verbose and easy to get wrong. An edge function lets us reuse `RITUAL_DEFINITIONS` and the level check inline.
- **Lazy row creation.** When a user toggles a ritual that has no `user_character_rituals` row yet (lazy-created on cron tick), the function should `INSERT … ON CONFLICT … DO UPDATE` rather than refuse.
- **Mirrors the existing pattern.** `ritual_emit.ts` already does service-role upserts on this table; the edge function is the single mutation path.

If you prefer pure SQL: add a `WITH CHECK` policy that validates `enabled` writes against `unlock_level`. Specs below.

---

## 3. Implementation plan (recommended path)

### 3.1 Edit `supabase/functions/rituals/index.ts`

Currently the function only handles GET. Add a POST branch:

```ts
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method === "GET") return handleGet(req);
  if (req.method === "POST") return handleToggle(req);
  return jsonResponse({ error: "method_not_allowed" }, 405);
});
```

`handleToggle(req)` body:

```ts
async function handleToggle(req: Request): Promise<Response> {
  // ─── Auth ───
  const authHeader = req.headers.get("Authorization");
  if (!authHeader) return jsonResponse({ error: "missing_auth" }, 401);
  const userClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: userData, error: userErr } = await userClient.auth.getUser();
  if (userErr || !userData?.user) return jsonResponse({ error: "invalid_auth" }, 401);
  const userId = userData.user.id;

  // ─── Body ───
  let body: { character_id?: string; ritual_id?: string; enabled?: boolean };
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: "bad_request" }, 400);
  }
  const { character_id, ritual_id, enabled } = body;
  if (!character_id) return jsonResponse({ error: "missing_character_id" }, 400);
  if (!ritual_id)    return jsonResponse({ error: "missing_ritual_id" }, 400);
  if (typeof enabled !== "boolean") return jsonResponse({ error: "missing_enabled" }, 400);

  // ─── Definition lookup ───
  const def = RITUAL_DEFINITIONS[ritual_id as RitualId];
  if (!def) return jsonResponse({ error: "ritual_not_found" }, 404);
  if (!def.shipped) return jsonResponse({ error: "ritual_not_implemented" }, 400);

  // ─── Level gate (only when enabling) ───
  const service = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
  if (enabled === true) {
    const { data: rel } = await service
      .from("relationship_levels")
      .select("level")
      .eq("user_id", userId)
      .eq("character_id", character_id)
      .maybeSingle();
    const userLevel = (rel?.level as number | undefined) ?? 1;
    if (userLevel < def.unlock_level) {
      return jsonResponse({ error: "ritual_locked_level" }, 400);
    }
  }

  // ─── Upsert (lazy-create row if missing) ───
  const { error: upsertErr } = await service
    .from("user_character_rituals")
    .upsert({
      user_id: userId,
      character_id,
      ritual_id,
      enabled,
      // state stays at whatever cron already computed; default to 'active'
      // for fresh rows so future cron ticks see them.
      state: "active",
      // schedule re-eval on next tick — clear next_run_at so cron picks
      // it up fresh. Keep last_run_at as historical record.
      next_run_at: null,
    }, { onConflict: "user_id,character_id,ritual_id" });

  if (upsertErr) {
    console.error("[rituals/toggle] upsert failed", upsertErr);
    return jsonResponse({ error: "upsert_failed" }, 500);
  }

  return jsonResponse({ ritual_id, enabled }, 200);
}
```

Wrap the existing GET body in a `handleGet(req)` function for symmetry; no other GET changes.

### 3.2 Update CORS

The existing `corsHeaders` only allows `GET, OPTIONS`. Add POST:

```ts
"Access-Control-Allow-Methods": "GET, POST, OPTIONS",
```

### 3.3 Deploy

```bash
supabase functions deploy rituals --no-verify-jwt
```

(`--no-verify-jwt` is the project convention — function does its own auth check.)

### 3.4 Smoke checks

```bash
# A) Toggle off
curl -X POST "$SUPABASE_URL/functions/v1/rituals" \
  -H "Authorization: Bearer $USER_JWT" \
  -H "Content-Type: application/json" \
  -d '{"character_id":"lena","ritual_id":"daily_look","enabled":false}' \
  | jq
# expect 200 {"ritual_id":"daily_look","enabled":false}

# B) Confirm via GET
curl -X GET "$SUPABASE_URL/functions/v1/rituals?character_id=lena" \
  -H "Authorization: Bearer $USER_JWT" \
  | jq '.rituals[] | select(.id=="daily_look") | {id,enabled,state}'
# expect enabled=false

# C) Try to enable a level-locked ritual (substitute USER_JWT for a Lv 1 user)
curl -X POST "$SUPABASE_URL/functions/v1/rituals" \
  -H "Authorization: Bearer $USER_JWT" \
  -H "Content-Type: application/json" \
  -d '{"character_id":"lena","ritual_id":"city_radar","enabled":true}' \
  | jq
# expect 400 {"error":"ritual_locked_level"}
```

```sql
-- D) Verify cron honors the disabled state
SELECT user_id, ritual_id, enabled, state, next_run_at
FROM public.user_character_rituals
WHERE user_id = '<test_uid>' AND ritual_id = 'daily_look';
-- expect enabled=false; cron-rituals will skip with reason='ritual_disabled'
-- (the existing skip path in ritual_emit.ts already checks `enabled`)
```

---

## 4. Alternative: pure SQL with UPDATE RLS

If you'd rather avoid edge function work, the SQL-only path is a new migration:

```sql
-- Migration 00157 — allow users to toggle their own rituals
DROP POLICY IF EXISTS "Users update own ritual enabled" ON public.user_character_rituals;
CREATE POLICY "Users update own ritual enabled"
  ON public.user_character_rituals
  FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (
    auth.uid() = user_id
    -- Can't enable a ritual you haven't unlocked yet.
    AND (
      enabled = false
      OR EXISTS (
        SELECT 1 FROM public.relationship_levels rl
        WHERE rl.user_id = auth.uid()
          AND rl.character_id = user_character_rituals.character_id
          AND rl.level >= (
            SELECT (def_row.def->>'unlock_level')::int
            FROM jsonb_array_elements('[
              {"id":"daily_look","unlock_level":3},
              {"id":"weekly_playlist","unlock_level":8},
              {"id":"friday_watchlist","unlock_level":14},
              {"id":"city_radar","unlock_level":20}
            ]'::jsonb) AS def_row(def)
            WHERE def_row.def->>'id' = user_character_rituals.ritual_id
          )
      )
    )
  );

GRANT UPDATE (enabled, next_run_at) ON public.user_character_rituals TO authenticated;
```

Drawbacks vs. the edge function:
- **Hard-codes the unlock_level table inline.** When a new ritual ships, you'd need a migration AND a TS catalog update — current source of truth is `_shared/rituals.ts`, drifting away from a JSONB literal in a migration is a maintenance trap.
- **No lazy-create.** If `user_character_rituals` row doesn't exist yet (cron hasn't ticked), UPDATE no-ops and the client sees no change. Would need a separate INSERT policy + INSERT GRANT for net-new rows, doubling the surface area.
- **No structured errors.** The client gets a generic RLS rejection, can't distinguish "level locked" from "not your row".

Recommend the edge function path.

---

## 5. Client work after server lands

Per the implementation plan in `persona_ai/docs/superpowers/plans/2026-05-04-pulse-redesign.md` § Phase D, the client surface is small:

1. **`RitualsRepository.toggleRitual(characterId, ritualId, enabled)`** — POST wrapper that throws on non-2xx.
2. **`RitualsEvent.toggled(ritualId, enabled)`** — new event.
3. **`RitualsBloc._onToggled`** — optimistic mutation: emit `loaded` with the matched ritual flipped, then call repo, on error emit error or roll back.
4. **`RitualsSettingsTile`** — replace `onChanged: null` with `onChanged: isLocked ? null : (v) => context.read<RitualsBloc>().add(RitualsEvent.toggled(ritual.id, v))`. The widget already takes the BuildContext, no signature change.
5. **Tests** — bloc test for optimistic + rollback; widget test for switch tap dispatch.

ETA on client side: ~1–2h from server-deploy to merged client commit.

---

## 6. Why this is safe

- **Additive at the server.** New POST handler in an existing function, no schema change. GET behavior unchanged.
- **Service-role write path is preserved.** `cron-rituals` and `ritual_emit.ts` continue using the service-role client; user-initiated writes go through the JWT'd POST.
- **Level gate enforced.** Users can't enable rituals they haven't reached the level for — the server validates.
- **Forward-compatible.** Adding more fields to the toggle payload (e.g., per-ritual settings JSON) is non-breaking — just extend the body schema.
- **No SQL migration required** if you take the edge function path.

---

## 7. Reference paths

| Concept | File |
|---|---|
| Rituals static catalog | `supabase/functions/_shared/rituals.ts` |
| Rituals GET endpoint (extend with POST) | `supabase/functions/rituals/index.ts` |
| Rituals schema + RLS | `supabase/migrations/00153_rituals_schema.sql` |
| Cron dispatcher (consumes `enabled`) | `supabase/functions/cron-rituals/index.ts` |
| Ritual emitter (lazy-creates rows) | `supabase/functions/_shared/ritual_emit.ts` |
| Predecessor handoff (level gating) | `docs/rituals-level-gating-handoff.md` |
| Client implementation plan | `../persona_ai/docs/superpowers/plans/2026-05-04-pulse-redesign.md` |
| Client `RitualsSettingsTile` (toggle target) | `../persona_ai/lib/features/character_detail/widgets/rituals_settings_tile.dart` |
| Client `RitualsBloc` (event/state hooks) | `../persona_ai/lib/features/character_detail/bloc/rituals_bloc.dart` |
| Client `RitualsRepository` (extension point) | `../persona_ai/lib/data/repositories/rituals_repository.dart` |
