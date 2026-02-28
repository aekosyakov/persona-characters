# Secrets System — Backend Plan (`persona-characters` repo)

## Context

Each character has 8 pre-written lore/confession texts ("secrets") that unlock at specific relationship levels (L25→L95), forming a narrative arc from lighthearted to intimate. Delivered between sessions using the same infrastructure as gallery photos, with LLM wrapping raw text in character voice.

Secret #1 (L25) free; #2-8 premium (free cap L50). One content set per character, NOT per relationship type.

| # | Level | Depth Label |
|---|-------|------------|
| 1 | 25 | Cute / quirky |
| 2 | 35 | Light vulnerability |
| 3 | 45 | Insecurity |
| 4 | 55 | Family pain |
| 5 | 65 | Deep fear |
| 6 | 75 | Shame |
| 7 | 85 | Dark truth |
| 8 | 95 | Intimate / final |

---

## Step 1: Database Migration

**File**: `supabase/migrations/00040_character_secrets.sql`

### `character_secrets` (reference data — like `gallery_photo_levels`)

```sql
CREATE TABLE public.character_secrets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  character_id text NOT NULL,
  secret_number int NOT NULL CHECK (secret_number BETWEEN 1 AND 8),
  unlock_level int NOT NULL,
  depth_label text NOT NULL,
  content text NOT NULL,
  UNIQUE(character_id, secret_number)
);

CREATE INDEX idx_character_secrets_unlock
  ON public.character_secrets (character_id, unlock_level);

ALTER TABLE public.character_secrets ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Authenticated users can read secrets"
  ON public.character_secrets FOR SELECT
  USING (auth.role() = 'authenticated');
```

### `secret_unlocks` (per-user tracking — like `pending_photo_deliveries`)

```sql
CREATE TABLE public.secret_unlocks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  character_id text NOT NULL,
  secret_number int NOT NULL,
  unlocked_at timestamptz NOT NULL DEFAULT now(),
  delivered boolean NOT NULL DEFAULT false,
  delivered_at timestamptz,
  delivery_message_id uuid REFERENCES public.messages(id),
  viewed boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(user_id, character_id, secret_number)
);

CREATE INDEX idx_secret_unlocks_undelivered
  ON public.secret_unlocks (user_id, delivered)
  WHERE delivered = false;

ALTER TABLE public.secret_unlocks ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users read own secret unlocks"
  ON public.secret_unlocks FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY "Users update viewed on own secret unlocks"
  ON public.secret_unlocks FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);
```

---

## Step 2: Seed Data

**File**: `supabase/migrations/00041_seed_character_secrets.sql`

56 rows: 7 deployed characters (sofia, maya, lena, nadia, marcus, kai, ren) × 8 secrets. Sofia has real content from the spec; other 6 get placeholder text. Fixed unlock levels: 25, 35, 45, 55, 65, 75, 85, 95.

---

## Step 3: Update `chat-stream` — Queue Secrets on Level-Up

**File**: `supabase/functions/chat-stream/index.ts`
**Location**: Inside `if (newLevel > prevLevel)` block (~line 712), after gallery photo queueing.

1. Query `character_secrets WHERE character_id = X AND unlock_level > prevLevel AND unlock_level <= newLevel`
2. Check existing `secret_unlocks` to avoid duplicates
3. UPSERT new rows into `secret_unlocks` (delivered=false)

No `relationship_type` filter — secrets shared across all paths.

---

## Step 4: Update `deliver-photos` — Add Secret Delivery

**File**: `supabase/functions/deliver-photos/index.ts`
**Location**: After photo delivery loop.

Keep function name `deliver-photos` (renaming would break cron job).

For each undelivered secret:
1. Same timing checks as photos (45min inactivity, 1hr delay, quiet hours 23-08, 4hr spacing)
2. Secrets and photos **share the 4hr spacing key** per user+character
3. Load secret content from `character_secrets`
4. **LLM wrap with Claude Haiku**: 2-4 sentence delivery in character voice, personalized to relationship type
5. Insert message with `metadata: { type: "secret", secret_number: N, depth_label: "..." }`
6. Mark `delivered=true`, set `delivery_message_id`
7. FCM push: "[Character] shared something personal with you"

Fallback: if Haiku call fails, deliver raw content text.

Reuse existing `profileMap`, `recentDeliveries`, `sendPush`, `isQuietHours`.

---

## Files

| File | Change |
|------|--------|
| `supabase/migrations/00040_character_secrets.sql` | **NEW** — tables |
| `supabase/migrations/00041_seed_character_secrets.sql` | **NEW** — 56 seed rows |
| `supabase/functions/chat-stream/index.ts` | Queue secrets on level-up |
| `supabase/functions/deliver-photos/index.ts` | Deliver secrets with LLM wrap |

## Execution & Verification

1. `supabase db push` → verify: `SELECT * FROM character_secrets LIMIT 5`
2. Deploy chat-stream: `supabase functions deploy chat-stream --no-verify-jwt`
3. Deploy deliver-photos: `supabase functions deploy deliver-photos --no-verify-jwt`
4. Check logs: `mcp__supabase__get_logs(service: "edge-function")`
5. Test: set user level to 25 → chat → verify `secret_unlocks` row
6. Test delivery: set `last_active_at` to past → trigger cron → message in chat
