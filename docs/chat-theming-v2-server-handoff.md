# Chat Theming v2 — Server Handoff

**Status:** shipped. Migration `00155_user_chat_themes_user_text_color.sql` applied to remote (`pgzailvadrtccrtnlspm`). Five smoke cases passed. This doc is the audit trail.

**Date:** 2026-05-04
**Predecessor:** [`chat-theming-server-handoff.md`](./chat-theming-server-handoff.md) — the v1 surface (migration 00154) that introduced `user_chat_themes` + `get/set/reset` RPCs with three colour slots (bg, ai-bubble, user-bubble).
**Client commits driving this:** four iterative commits in `persona_ai`:
- `d8ef820` — BG bug fix (root cause: flu…)
- `c555f36` — Vibrancy palette refresh — colours pulled from the character-creation visual step
- `1abcd96` — AI bubble picker removed
- `2a2aded` — User text color picker added

Test count on the client: **336 pass** (was 331, +5 new).

---

## Why this exists

The "Chat appearance" sheet in the Flutter app evolved between v1 and v2:

| Slot | v1 (00154) | v2 (this) |
|---|---|---|
| Chat background | ✅ user-pickable | ✅ user-pickable |
| AI bubble colour | ✅ user-pickable | ❌ **removed** (kept on the row in DB for forward compat / migration safety, but the picker is hidden — clients pass through whatever's there) |
| User bubble colour | ✅ user-pickable | ✅ user-pickable |
| User text colour | — | ✅ **new** — picker added so users can match high-contrast text against any user-bubble colour |

The shape of the table change is purely additive: one new nullable column. Existing rows continue to work — `user_text_color` defaults to `NULL`, which the client treats as "use theme default" (same semantics as any other unset slot).

The shape of the RPC change is a **breaking** signature shift on `set_user_chat_theme`: 4 args → 5 args. The old 4-arg version is dropped by this migration, so any client still on the v1 build will get `function does not exist` from PostgREST when it tries to save. See *Backwards-compat* below.

---

## What changed at the data layer

### Schema

```sql
ALTER TABLE public.user_chat_themes
  ADD COLUMN IF NOT EXISTS user_text_color text NULL;
```

Resulting columns (verified via `information_schema.columns`):

| Column | Type | Nullable |
|---|---|---|
| `user_id` | uuid | NO |
| `character_id` | text | NO |
| `bg_color` | text | YES |
| `bubble_ai` | text | YES |
| `bubble_user` | text | YES |
| `updated_at` | timestamptz | NO |
| `user_text_color` | text | YES ← **new** |

RLS policies, primary key `(user_id, character_id)`, and the `ON DELETE CASCADE` reference to `auth.users(id)` are all unchanged from 00154.

### RPCs

| RPC | Signature | Behaviour change |
|---|---|---|
| `get_user_chat_theme(p_character_id text)` | unchanged | Return `jsonb` now has **4** keys: `bg_color`, `bubble_ai`, `bubble_user`, `user_text_color`. `null` is still returned when no row exists for the user. |
| `set_user_chat_theme(p_character_id text, p_bg_color text, p_bubble_ai text, p_bubble_user text, p_user_text_color text)` | **5 args** (was 4) | Upserts the row with all five values. Each colour param is unconditional — passing `null` clears that slot. |
| `reset_user_chat_theme(p_character_id text)` | unchanged | Still deletes the row idempotently. |

The 4-arg `set_user_chat_theme(text, text, text, text)` from 00154 is **dropped** as part of this migration. Without that explicit DROP, PG would keep both versions side-by-side as overloads — harmless but a future-debugging hazard.

---

## Full migration text

Saved as `supabase/migrations/00155_user_chat_themes_user_text_color.sql`:

```sql
-- Chat theming v2: add user_text_color slot.
--
-- The Flutter "Chat appearance" sheet exposed three colour pickers in
-- migration 00154 (bg, ai-bubble, user-bubble). The design iterated:
-- AI bubble picker dropped, user-text-colour picker added. Server gets a
-- new nullable slot and the set RPC takes a 5th param. Get RPC return
-- shape grows by one key (signature unchanged).
--
-- Forward-compatible: rows pre-dating this migration have user_text_color
-- = NULL (default), which the client treats as "use theme default" — same
-- semantics as any other unset slot.

ALTER TABLE public.user_chat_themes
  ADD COLUMN IF NOT EXISTS user_text_color text NULL;

-- get_user_chat_theme — same signature, return shape includes user_text_color.
CREATE OR REPLACE FUNCTION public.get_user_chat_theme(
  p_character_id text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER STABLE
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_row     user_chat_themes%ROWTYPE;
BEGIN
  IF v_user_id IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT * INTO v_row FROM user_chat_themes
   WHERE user_id = v_user_id AND character_id = p_character_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object(
    'bg_color',         v_row.bg_color,
    'bubble_ai',        v_row.bubble_ai,
    'bubble_user',      v_row.bubble_user,
    'user_text_color',  v_row.user_text_color
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_user_chat_theme(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_user_chat_theme(text) TO authenticated, service_role;

-- set_user_chat_theme — drop the 4-arg version (Flutter client moved to 5-arg
-- in cff317c-era commits). PG identifies functions by name + arg signature, so
-- without an explicit DROP we'd end up with two functions sharing a name —
-- harmless but confusing.
DROP FUNCTION IF EXISTS public.set_user_chat_theme(text, text, text, text);

CREATE OR REPLACE FUNCTION public.set_user_chat_theme(
  p_character_id    text,
  p_bg_color        text,
  p_bubble_ai       text,
  p_bubble_user     text,
  p_user_text_color text
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
AS $$
DECLARE
  v_user_id uuid := auth.uid();
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO user_chat_themes (
    user_id, character_id, bg_color, bubble_ai, bubble_user,
    user_text_color, updated_at
  ) VALUES (
    v_user_id, p_character_id, p_bg_color, p_bubble_ai, p_bubble_user,
    p_user_text_color, now()
  )
  ON CONFLICT (user_id, character_id) DO UPDATE SET
    bg_color        = EXCLUDED.bg_color,
    bubble_ai       = EXCLUDED.bubble_ai,
    bubble_user     = EXCLUDED.bubble_user,
    user_text_color = EXCLUDED.user_text_color,
    updated_at      = now();
END;
$$;

REVOKE ALL ON FUNCTION public.set_user_chat_theme(text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_user_chat_theme(text, text, text, text, text) TO authenticated, service_role;
```

---

## Smoke test results

Performed via `mcp__supabase__execute_sql` against the live remote, using a wrapper function that simulated an authenticated session via `set_config('request.jwt.claims', ...)`. The wrapper was dropped at the end; cleanup verified zero leftover rows in `user_chat_themes` matching `character_id LIKE 'theme_v2_smoke%'`.

| # | Description | Result | Pass |
|---:|---|---|:---:|
| 1 | empty state — `get` before any `set` | `null` | ✅ |
| 2 | full 5-arg set with all four colours populated | `{bg:#120E18, ai:#3D2D3D, user:#252533, text:#F5F0E8}` | ✅ |
| 3 | partial set — `null`s for `bg` + `text`, keep bubbles | `{bg:null, ai:#3D2D3D, user:#252533, text:null}` | ✅ |
| 4 | only `user_text_color` set, others all `null` | `{bg:null, ai:null, user:null, text:#FFD7B5}` | ✅ |
| 5 | after `reset`, fetch returns to empty | `null` | ✅ |

Cross-user isolation (test case 7 from the v1 doc) wasn't re-run — the column add doesn't change the auth surface or the RLS policies, so the v1 evidence still applies.

---

## Deploy checklist

Per the project runbook (`HOW_TO_UPDATE_SUPABASE_DB_FOR_CLAUDE.md`):

1. ✅ Migration saved as `supabase/migrations/00155_user_chat_themes_user_text_color.sql`
2. ✅ Applied via MCP (`mcp__supabase__apply_migration` with `name: "user_chat_themes_user_text_color"`)
3. ✅ Schema verified — `user_text_color` column exists, all v1 columns intact
4. ✅ RPC signatures verified — `set_user_chat_theme` is 5-arg only, `get_user_chat_theme` and `reset_user_chat_theme` unchanged
5. ✅ 5 smoke cases ran against live RPCs with simulated auth
6. ✅ No edge-function redeploy needed — no edge function reads or writes `user_chat_themes`
7. **Coordinate with the client:** the v2 Flutter build (4 commits leading to `2a2aded`) is required before this migration can fully serve users — older builds will hit `function does not exist` on save. Restoring the 4-arg overload is possible if a grace window is needed (see below).

---

## Backwards-compatibility notes

### What breaks for v1 clients

- `set_user_chat_theme(text, text, text, text)` no longer exists. A v1 build sending 4 args will get a PostgREST 404-style error and the user sees "couldn't save theme" in the snackbar. **Read paths still work** — `get_user_chat_theme` is unchanged signature-wise and the new `user_text_color` key is harmless to a v1 parser that ignores unknown keys.

### Easy escape hatch if needed

If a non-trivial population is still on v1 builds, the cleanest restore is a single overload:

```sql
CREATE OR REPLACE FUNCTION public.set_user_chat_theme(
  p_character_id text, p_bg_color text, p_bubble_ai text, p_bubble_user text
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
AS $$
BEGIN
  -- Forward to the 5-arg version with NULL for user_text_color.
  PERFORM public.set_user_chat_theme(
    p_character_id, p_bg_color, p_bubble_ai, p_bubble_user, NULL
  );
END;
$$;
GRANT EXECUTE ON FUNCTION public.set_user_chat_theme(text, text, text, text)
  TO authenticated, service_role;
```

This routes v1 calls into the v2 implementation with `user_text_color = NULL` — exactly the v1 behaviour. Drop the overload once telemetry says no more v1 traffic.

### What's automatically forward-compatible

- Existing rows: `user_text_color` defaults to `NULL` for every row in the table at migration time. No backfill needed; clients treat `NULL` as "default colour".
- RLS: unchanged — same `auth.uid() = user_id` policies cover all 4 commands.
- Cascade behaviour: unchanged.

---

## Why this is safe

- **Additive at the data layer.** The new column is nullable; old rows are not touched. No backfill, no data migration.
- **Not consumed by any edge function.** A grep across `supabase/functions/` for `user_chat_themes` and the RPC names returns only this row's own SQL; chat-stream / extract-memories / pulse / etc. don't read or write the table.
- **RLS still enforced.** SECURITY DEFINER RPCs gate on `auth.uid()`; RLS policies still scope direct PostgREST access to the row owner. Defense in depth unchanged from 00154.
- **Forward-compat substrate.** When the future "Стиль" reward gates land (per `docs/persona-overview-v2.md` § 5), they'll add a join with `rewards_catalog` to enforce level requirements — this table doesn't need to change.

---

## Reference paths

| Concept | File |
|---|---|
| Predecessor doc (v1) | `docs/chat-theming-server-handoff.md` |
| v1 migration | `supabase/migrations/00154_user_chat_themes.sql` |
| v2 migration (this) | `supabase/migrations/00155_user_chat_themes_user_text_color.sql` |
| Pattern source for SECURITY DEFINER RPCs | `supabase/migrations/00135_memory_v1_pin_rpcs.sql` |
| Project runbook | `HOW_TO_UPDATE_SUPABASE_DB_FOR_CLAUDE.md` |
| Product bible (Style reward category) | `docs/persona-overview-v2.md` § 5 |
