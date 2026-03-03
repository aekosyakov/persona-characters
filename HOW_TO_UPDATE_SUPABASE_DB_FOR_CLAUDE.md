# HOW TO UPDATE THE REMOTE SUPABASE DATABASE

**READ THIS ENTIRE FILE BEFORE TOUCHING THE REMOTE DATABASE.**

---

## THE RULES (read 3 times)

1. **NEVER run `supabase db reset`** — that's LOCAL ONLY, it wipes the local DB
2. **NEVER deploy edge functions without `--no-verify-jwt`** — it breaks ALL chat
3. **ALWAYS test chat in the app after ANY remote change** — send a message, verify 200
4. **Seed data (seed.sql) is SAFE** — it uses ON CONFLICT upserts, never deletes anything
5. **Schema changes (migrations) are DANGEROUS** — they can break edge functions

---

## STEP-BY-STEP: Update Character Data on Remote

```bash
# Step 1: Regenerate seed.sql
python characters/scripts/generate_seed_sql.py

# Step 2: Apply seed to remote (this is SAFE — idempotent upserts)
./scripts/deploy_remote.sh --seed-only

# Step 3: TEST THE APP — open chat, send a message, verify it works
```

That's it. Do NOT touch edge functions. Do NOT push migrations unless specifically asked.

---

## STEP-BY-STEP: Push Schema Migrations

```bash
# Step 1: Push migrations
supabase db push

# Step 2: Apply seed data
./scripts/deploy_remote.sh --seed-only

# Step 3: TEST THE APP — open chat, send a message, verify it works
```

If migrations add new columns that edge functions reference, you MUST also redeploy those functions (see below).

---

## STEP-BY-STEP: Deploy Edge Functions

**CRITICAL: ALWAYS use --no-verify-jwt**

```bash
# Deploy ONE function:
supabase functions deploy chat-stream --no-verify-jwt

# Deploy ALL functions:
supabase functions deploy chat-stream --no-verify-jwt
supabase functions deploy deliver-photos --no-verify-jwt
supabase functions deploy extract-memories --no-verify-jwt
supabase functions deploy generate-diary-entry --no-verify-jwt
supabase functions deploy generate-guidance --no-verify-jwt
supabase functions deploy scheduled-messages --no-verify-jwt
supabase functions deploy get-music-opinion --no-verify-jwt
supabase functions deploy health-check --no-verify-jwt

# Step LAST: TEST THE APP — open chat, send a message, verify it works
```

If you forget `--no-verify-jwt`, the Supabase API gateway rejects valid JWTs BEFORE your function code runs. Result: instant 401 errors, all chat breaks, looks like auth is broken but it's not.

---

## WHEN THINGS BREAK (and they will)

### Symptom: "AI service error" in chat

**Check 1: Edge function logs**
```
Use mcp__supabase__get_logs(project_id: "pgzailvadrtccrtnlspm", service: "edge-function")
```

Look at chat-stream status codes:
- **401 with fast response (50-100ms)** = forgot `--no-verify-jwt`. Fix: redeploy with the flag.
- **502 with ~1-2s response** = Anthropic API error. Check: API key valid? System prompt too large? Model ID correct?
- **500** = code crash. Check: does a table/column referenced in the function exist?

**Check 2: Postgres logs**
```
Use mcp__supabase__get_logs(project_id: "pgzailvadrtccrtnlspm", service: "postgres")
```

Look for `error_severity: "ERROR"`. Common: `relation "xxx" does not exist` = a table is missing.

**Fix for 401 (most common):**
```bash
supabase functions deploy chat-stream --no-verify-jwt
```

**Fix for 502 (Anthropic API error):**
1. Check if ANTHROPIC_API_KEY is set in Supabase function secrets
2. Check model IDs in chat-stream/index.ts are valid
3. Check system prompt isn't too large (seed data may have grown)

---

## WHAT NOT TO DO

- **DO NOT** run `supabase db reset` thinking it updates remote (it's LOCAL ONLY)
- **DO NOT** deploy functions without `--no-verify-jwt` (breaks all chat instantly)
- **DO NOT** push migrations without testing (can break column references in functions)
- **DO NOT** assume seed.sql caused a crash (it's idempotent upserts, harmless)
- **DO NOT** skip testing after ANY change (send a message in the app to verify)

---

## REPEAT: THE THREE THINGS THAT ALWAYS BREAK CHAT

### 1. Edge function deployed without --no-verify-jwt
**Symptoms:** 401 errors, fast response time (50-100ms), all functions affected
**Fix:** `supabase functions deploy <name> --no-verify-jwt`
**Prevention:** ALWAYS use `--no-verify-jwt` on every deploy

### 2. Migration renamed/dropped columns but RPC functions not updated
**Symptoms:** 500 errors on cron jobs (scheduled-messages, deliver-photos), silent failures
**Fix:** Check ALL RPC functions that reference changed columns. Update them in a new migration.
**Prevention:** After ANY migration that renames/drops columns, search ALL RPC functions:
```sql
SELECT routine_name, prosrc FROM pg_proc
JOIN pg_namespace ON pronamespace = pg_namespace.oid
WHERE nspname = 'public' AND prosrc ILIKE '%old_column_name%';
```
**Real example:** Migration 00052 dropped `relationship_type` and `is_active` but forgot to update `get_eligible_scheduled_pairs()`. Result: scheduled-messages returned 500 for 24+ hours silently.

### 3. Migration added column/table that function references but migration not pushed
**Symptoms:** 500 errors, postgres logs show "relation does not exist"
**Fix:** `supabase db push` then redeploy affected functions with `--no-verify-jwt`
**Prevention:** Push migrations BEFORE deploying functions that reference new schema

### 4. Anthropic API error (key expired, model deprecated, prompt too large)
**Symptoms:** 502 errors, ~1-2s response time, only chat-stream affected
**Fix:** Check API key, model IDs, prompt size. Redeploy: `supabase functions deploy chat-stream --no-verify-jwt`
**Prevention:** Monitor Anthropic API status, keep model IDs current

---

## FINAL REMINDER

After EVERY change to the remote database or functions:

1. Open the app
2. Open a chat with any character
3. Send a message
4. Verify you get a response (not "AI service error")
5. If it fails, check edge function logs FIRST

**The deploy script (`./scripts/deploy_remote.sh --seed-only`) is SAFE. It only updates character data. It does NOT touch edge functions or migrations.**
