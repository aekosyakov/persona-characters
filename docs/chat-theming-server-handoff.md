# Chat Theming — Server Handoff

**Status:** server-side spec for the Flutter client's chat theming feature. Single migration adds one table and three RPCs. Independent of any other server work.

**Date:** 2026-05-03
**Client spec:** `../persona_ai/docs/superpowers/specs/2026-05-03-chat-theming-design.md`

---

## TL;DR — what the server needs

Single migration `00154_user_chat_themes.sql` (renumbered from `00141` — slots 00141–00153 were taken by photo-credits and rituals work that landed between this doc being written and being applied):

1. Create `public.user_chat_themes` table — stores per (user, character) bg + bubble color overrides
2. RLS policies — users read/write only their own rows
3. RPC `get_user_chat_theme(p_character_id text) RETURNS jsonb` — read
4. RPC `set_user_chat_theme(p_character_id, p_bg_color, p_bubble_ai, p_bubble_user)` — upsert (nulls clear individual fields)
5. RPC `reset_user_chat_theme(p_character_id)` — delete row

No edge function changes. No seed data. No follow-up consolidation cron. Just schema + 3 functions.

---

## Why this exists

The Flutter client is adding a "Chat appearance" bottom sheet that lets users customize:
- Chat background color
- AI (character) bubble color
- User bubble color

…per character. Selections come from curated swatch palettes in the client (no free hex picker — prevents low-contrast disasters). All three colors are independently nullable: user might override only the bg.

This is a user preference layer, not a reward unlock. Open to all tiers. Future "Стиль" reward category from `docs/persona-overview-v2.md` § 5 is a separate gating layer that will live in `rewards_catalog`; this table is the substrate it'll eventually sit on.

---

## Data model

### Table

```sql
CREATE TABLE IF NOT EXISTS public.user_chat_themes (
  user_id        uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  character_id   text NOT NULL,
  bg_color       text NULL,
  bubble_ai      text NULL,
  bubble_user    text NULL,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, character_id)
);
```

**Notes:**
- `(user_id, character_id)` composite PK. One row per user per character. Each character has its own theme.
- Color columns are `text` (hex strings `'#RRGGBB'`) not enums — we don't want the server to validate against the curated palette set. Client owns the palette; server stores whatever it sends. Designer can add new swatches without a migration.
- All 3 color columns nullable. Clients send `null` to clear individual fields. A row with all 3 nulls is equivalent to no row at all (defaults apply).
- `updated_at` for debugging / future sync conflict resolution.
- `ON DELETE CASCADE` on the user FK — drops all themes if the user account is deleted.
- No FK on `character_id` — UGC character ids change, server-side characters get added/removed. Soft reference is fine; if a character disappears, the row becomes orphan and harmless.

### RLS

```sql
ALTER TABLE public.user_chat_themes ENABLE ROW LEVEL SECURITY;

CREATE POLICY user_chat_themes_select ON public.user_chat_themes
  FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY user_chat_themes_insert ON public.user_chat_themes
  FOR INSERT WITH CHECK (auth.uid() = user_id);
CREATE POLICY user_chat_themes_update ON public.user_chat_themes
  FOR UPDATE USING (auth.uid() = user_id);
CREATE POLICY user_chat_themes_delete ON public.user_chat_themes
  FOR DELETE USING (auth.uid() = user_id);
```

Standard "user can only touch their own rows" RLS. The RPCs below are SECURITY DEFINER, so they don't actually depend on RLS — but the policies are good defense in depth in case PostgREST direct access is ever opened.

---

## RPCs

### `get_user_chat_theme(p_character_id text) RETURNS jsonb`

Returns the user's overrides for one character, or NULL if no row exists.

```sql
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
    'bg_color',    v_row.bg_color,
    'bubble_ai',   v_row.bubble_ai,
    'bubble_user', v_row.bubble_user
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_user_chat_theme(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_user_chat_theme(text) TO authenticated, service_role;
```

**Returns:**
- `null` — user has no row for this character (use defaults client-side)
- `{"bg_color": null|"#xxx", "bubble_ai": null|"#xxx", "bubble_user": null|"#xxx"}` — at least one override exists

The client's `loadOverrides` parses this jsonb into a `UserChatThemeOverrides` model.

### `set_user_chat_theme(...)`

```sql
CREATE OR REPLACE FUNCTION public.set_user_chat_theme(
  p_character_id text,
  p_bg_color     text,
  p_bubble_ai    text,
  p_bubble_user  text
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
    user_id, character_id, bg_color, bubble_ai, bubble_user, updated_at
  ) VALUES (
    v_user_id, p_character_id, p_bg_color, p_bubble_ai, p_bubble_user, now()
  )
  ON CONFLICT (user_id, character_id) DO UPDATE SET
    bg_color    = EXCLUDED.bg_color,
    bubble_ai   = EXCLUDED.bubble_ai,
    bubble_user = EXCLUDED.bubble_user,
    updated_at  = now();
END;
$$;

REVOKE ALL ON FUNCTION public.set_user_chat_theme(text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_user_chat_theme(text, text, text, text) TO authenticated, service_role;
```

**Behavior:**
- Upserts the row.
- All 3 color params are unconditional — passing `null` clears that slot. Client always sends the full state (even unchanged fields), so partial-update logic isn't needed in SQL.
- `updated_at` refreshed on every call.

**Raises:**
- `'unauthenticated'` (SQLSTATE `'P0001'`) if `auth.uid()` is null. Should never happen via the Flutter client (always authenticated), but defensive.

### `reset_user_chat_theme(p_character_id text)`

```sql
CREATE OR REPLACE FUNCTION public.reset_user_chat_theme(
  p_character_id text
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
AS $$
DECLARE
  v_user_id uuid := auth.uid();
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'P0001';
  END IF;
  DELETE FROM user_chat_themes
   WHERE user_id = v_user_id AND character_id = p_character_id;
END;
$$;

REVOKE ALL ON FUNCTION public.reset_user_chat_theme(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reset_user_chat_theme(text) TO authenticated, service_role;
```

Idempotent — deleting a non-existent row is fine (zero rows affected, no error).

---

## Full migration file

Save as `supabase/migrations/00154_user_chat_themes.sql`:

```sql
-- Per-(user, character) chat theme overrides for the Flutter "Chat appearance"
-- bottom sheet. Three color slots, all nullable. Row absence = use defaults.
-- Spec: ../persona_ai/docs/superpowers/specs/2026-05-03-chat-theming-design.md

CREATE TABLE IF NOT EXISTS public.user_chat_themes (
  user_id        uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  character_id   text NOT NULL,
  bg_color       text NULL,
  bubble_ai      text NULL,
  bubble_user    text NULL,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, character_id)
);

ALTER TABLE public.user_chat_themes ENABLE ROW LEVEL SECURITY;

CREATE POLICY user_chat_themes_select ON public.user_chat_themes
  FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY user_chat_themes_insert ON public.user_chat_themes
  FOR INSERT WITH CHECK (auth.uid() = user_id);
CREATE POLICY user_chat_themes_update ON public.user_chat_themes
  FOR UPDATE USING (auth.uid() = user_id);
CREATE POLICY user_chat_themes_delete ON public.user_chat_themes
  FOR DELETE USING (auth.uid() = user_id);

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
    'bg_color',    v_row.bg_color,
    'bubble_ai',   v_row.bubble_ai,
    'bubble_user', v_row.bubble_user
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_user_chat_theme(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_user_chat_theme(text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.set_user_chat_theme(
  p_character_id text,
  p_bg_color     text,
  p_bubble_ai    text,
  p_bubble_user  text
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
    user_id, character_id, bg_color, bubble_ai, bubble_user, updated_at
  ) VALUES (
    v_user_id, p_character_id, p_bg_color, p_bubble_ai, p_bubble_user, now()
  )
  ON CONFLICT (user_id, character_id) DO UPDATE SET
    bg_color    = EXCLUDED.bg_color,
    bubble_ai   = EXCLUDED.bubble_ai,
    bubble_user = EXCLUDED.bubble_user,
    updated_at  = now();
END;
$$;

REVOKE ALL ON FUNCTION public.set_user_chat_theme(text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_user_chat_theme(text, text, text, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.reset_user_chat_theme(
  p_character_id text
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
AS $$
DECLARE
  v_user_id uuid := auth.uid();
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'P0001';
  END IF;
  DELETE FROM user_chat_themes
   WHERE user_id = v_user_id AND character_id = p_character_id;
END;
$$;

REVOKE ALL ON FUNCTION public.reset_user_chat_theme(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reset_user_chat_theme(text) TO authenticated, service_role;
```

---

## Test cases (manual, against staging or remote)

Run as the authenticated user (set the JWT or use the Flutter client). Substitute real ids.

```sql
-- Setup: as a user with at least one character relationship
SET role authenticated;
SELECT auth.uid();   -- should be your test user id

-- Case 1: empty state
SELECT public.get_user_chat_theme('lena');
-- Expected: NULL

-- Case 2: full set
SELECT public.set_user_chat_theme('lena', '#120E18', '#3D2D3D', '#252533');
-- Expected: void
SELECT public.get_user_chat_theme('lena');
-- Expected: {"bg_color":"#120E18","bubble_ai":"#3D2D3D","bubble_user":"#252533"}

-- Case 3: partial override (clear bg, keep bubbles)
SELECT public.set_user_chat_theme('lena', null, '#3D2D3D', '#252533');
SELECT public.get_user_chat_theme('lena');
-- Expected: {"bg_color":null,"bubble_ai":"#3D2D3D","bubble_user":"#252533"}

-- Case 4: independent rows per character
SELECT public.set_user_chat_theme('brent', '#0F1810', '#2D3D2D', null);
SELECT public.get_user_chat_theme('brent');
-- Expected: {"bg_color":"#0F1810","bubble_ai":"#2D3D2D","bubble_user":null}
SELECT public.get_user_chat_theme('lena');
-- Expected: still the previous Lena row (independent from Brent)

-- Case 5: reset
SELECT public.reset_user_chat_theme('lena');
SELECT public.get_user_chat_theme('lena');
-- Expected: NULL again

-- Case 6: reset is idempotent
SELECT public.reset_user_chat_theme('lena');
-- Expected: void (no error even though row doesn't exist)

-- Case 7: cross-user isolation (use a second test user)
-- As user A: set a theme
-- As user B: get_user_chat_theme for the same character_id
-- Expected: B sees NULL (RPC filters by auth.uid(); also RLS catches it)
```

After all 7 pass, the migration is verified.

---

## Deploy checklist

Per the project runbook (`HOW_TO_UPDATE_SUPABASE_DB_FOR_CLAUDE.md`):

1. Save the migration as `supabase/migrations/00154_user_chat_themes.sql`.
2. Apply via MCP: `mcp__supabase__apply_migration(name: "user_chat_themes", query: "<SQL above>")` against project `pgzailvadrtccrtnlspm`.
3. Verify schema with:
   ```sql
   SELECT column_name, data_type, is_nullable
   FROM information_schema.columns
   WHERE table_name = 'user_chat_themes';
   ```
4. Verify the 3 RPCs exist:
   ```sql
   SELECT proname, pronargs FROM pg_proc
   WHERE proname IN ('get_user_chat_theme', 'set_user_chat_theme', 'reset_user_chat_theme');
   ```
   Expected: 3 rows.
5. Run the 7 manual test cases above against staging.
6. No edge function redeploy required (no edge function consumes this table).
7. Coordinate with the client deploy: the Flutter client will fall back to default colors if the RPC doesn't exist (graceful), so this migration can ship before or after the client commit lands. Save will fail until the migration is applied; users see a snackbar and can retry.

---

## Why this is safe

- **Additive only.** Doesn't touch any existing table or function.
- **No edge function impact.** No `_shared/` code reads or writes this table; chat-stream / extract-memories / etc. are unaffected.
- **No data migration.** New table starts empty. Users create rows as they customize.
- **RLS-protected.** Even if a future PostgREST endpoint exposes the table directly, users can only see their own rows.
- **Forward-compatible.** When "Стиль" reward gating lands later, it'll add a join with `rewards_catalog` to enforce level requirements before allowing certain swatch picks. This table doesn't need to change.

---

## Reference paths

| Concept | File |
|---|---|
| Client spec | `../persona_ai/docs/superpowers/specs/2026-05-03-chat-theming-design.md` |
| Product bible (Style reward category) | `../persona_ai/docs/persona-overview-v2.md` § 5 |
| Existing pattern (similar SECURITY DEFINER RPCs) | `supabase/migrations/00135_memory_v1_pin_rpcs.sql` |
| Existing pattern (per-(user, character) table) | Memory V1 schema in `supabase/migrations/00133_memory_v1_schema.sql` |
| Project runbook | `HOW_TO_UPDATE_SUPABASE_DB_FOR_CLAUDE.md` |
