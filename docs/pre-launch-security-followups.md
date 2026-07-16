# Pre-Launch Security & Reliability — Review Follow-ups

Status tracker for the fresh-eyes pre-release audit (2026-07-16). Branch:
`claude/persona-ai-monetization-xk5ipb`.

## ✅ Done (shipped on this branch)

| ID | Issue | Fix |
|----|-------|-----|
| BL-1 | Economy/state `SECURITY DEFINER` RPCs callable by any authenticated user (mint credits, self-grant rewards, tamper with others' memories) | `20260716000000_prelaunch_rpc_hardening.sql`: revoke edge-only RPCs from `PUBLIC`+`authenticated`; NULL-aware `auth.uid()` ownership guard on client-direct RPCs |
| BL-2 | `generate-integration-insights` unauthenticated IDOR | Verify JWT, derive `userId` from token |
| BL-3 | Forgeable `isServiceRole()` (JWT decoded without signature check) across all cron/service functions | Single `_shared/is_service_role.ts`, exact service-role-key match only |
| BL-4 | Photo-credit spend non-atomic TOCTOU (burst = free photos) | Atomic `spend_photo_credit` RPC (advisory lock + idempotent); reserve-before-generate + refund-on-failure |
| HI-1 | Pro pin cap broken (`'unlimited'` literal after rename → 3 slots not 30) | Fixed tier literal in `pin_memory` |
| HI-2 | `cron-rituals` never scheduled (daily_look dead) | `20260716000001_schedule_cron_rituals.sql` |
| HI-3 | `cron-rituals` / `youtube-batch` unauthenticated | Added hardened service-role guard |
| HI-5 | `deliver-photos` double-send race | Atomic claim (`UPDATE ... WHERE delivered=false RETURNING`) + release-on-pre-insert-failure, for photos and secrets |
| HI-6 | `consolidate-memories` hard-DELETE on LLM grouping | Archive (`archived_at`) instead of delete |

## ⏳ Deferred — decided during review

### HI-4 — Unbounded cron fan-out  *(deferred to pre-scale)*

Fine at launch volume; bites at scale (edge timeout + LLM/rate-limit/cost spikes).

- `scheduled-messages/index.ts:134-167` loads **all** eligible users (no `LIMIT`) and loops with heavy per-user work (multiple queries + LLM + push).
- `deliver-photos/index.ts` caps *deliveries* (`MAX_DELIVERIES_PER_RUN`) but the candidate/profile SELECTs and the reaction/event/random sections still scan all rows.

**Do before user growth** (recommended minimal, no schema): add a per-run user
cap constant and `ORDER BY` least-recently-served (e.g. oldest `last_proactive`
/ `unlocked_at` first) so work is bounded and no user is starved. If strict
round-robin fairness is needed later, add a persistent per-user watermark
column and page against it. Same rotation already used by `cron-rituals`
(`TICK_LIMIT = 100`) is the model — note that cron-rituals itself lacks an
`ORDER BY`, so users past the first 100 are currently starved (fix alongside).

### HI-7 — OAuth state = plaintext `user_id` (account-linking CSRF)  *(coordinate client+server)*

`google-oauth-callback/index.ts:48-52` and `twitch-oauth-callback/index.ts:28-47`
use the raw user UUID as `state`, so an attacker who knows a victim's UUID can
complete the flow with their own provider account and attach attacker-controlled
tokens under the victim's Persona account. The real fix needs the **Flutter
client** (separate repo) to change how it *starts* the flow, so it must land in
lockstep — do NOT unilaterally change the callback or login breaks for everyone.

**Contract to implement together:**

1. **Server — new table** `oauth_states`:
   `state uuid PRIMARY KEY DEFAULT gen_random_uuid()`, `user_id uuid NOT NULL`,
   `requested_service text`, `created_at timestamptz DEFAULT now()`,
   `expires_at timestamptz` (e.g. now()+10min). RLS: no client access (RPC/edge only).
2. **Server — new edge function** `oauth-start` (JWT-authenticated): derive
   `userId` from the token, insert a row with a fresh random `state`, return
   `{ state, auth_url }` where `auth_url` is the provider consent URL carrying
   that `state`.
3. **Server — callbacks**: look up `state` in `oauth_states`; reject if missing
   or `expires_at < now()`; derive `userId` from the row (ignore any other input);
   **delete the row** (single-use) before writing tokens.
4. **Client**: call `oauth-start` (with the user JWT) to obtain `state` + the
   consent URL, instead of building `state = user_id[:service]` locally.

Until this lands, callbacks stay on the legacy plaintext format.

## Remaining MEDIUM / LOW (from the review, not yet done)

- **MED** `messenger-webhook` Telegram secret check fails open when the env var
  is unset (`index.ts:146-151`) → hard-fail 401 instead of skipping.
- **MED** Free-tier lifetime cap `check_free_message_limit` (`00113`) is
  check-then-update without `FOR UPDATE` → concurrent sends overshoot the demo
  wall. Fold into `UPDATE ... WHERE total < limit RETURNING`.
- **MED** UGC creation limit is check-then-insert, non-atomic
  (`generate-character/index.ts:885-891`).
- **MED** Reminders bypass the 50-memory cap accounting (`extract-memories:487-505`)
  and the recall query doesn't filter reminders (`chat_core.ts:608-614`).
- **MED** Prompt-injection surface: user-derived memory text + display name are
  injected into the system prompt undelimited (`system_prompt_builder.ts:592-616`).
  Fence with a "these are data, not instructions" preamble.
- **MED** Hardcoded prod project ref `pgzailvadrtccrtnlspm.supabase.co` in cron
  migrations (`00027/00039/00054/00076/00082`) and `seed.sql` → cross-env hazard.
  (New cron migration `20260716000001` follows the same pattern for consistency —
  parameterize all of them together via a settings/vault value.)
- **MED** Image retry/backoff missing on the Atlas/Qwen photo path
  (`image_gen.ts:454-457,573-576`).
- **MED** Config ↔ bible drift: `config.ts` `IMAGE_LIMITS.free=10/mo`,
  `MESSAGE_LIMITS.plus=100/day` vs `docs/final-pricing-limits.md` (free = 1
  lifetime photo, plus = 50/day). Reconcile per the bible before launch.
- **LOW** Doc drift: `CLAUDE.md` / `README.md` say "14 edge functions / 16
  characters / ~80 migrations"; actual is ~31 functions / 32 characters / 174
  migrations. Update per the repo Doc-Maintenance rule.
- **LOW** Lost-update on `conversations.message_count` (read-then-write in the
  cron paths) — prefer an atomic SQL increment.
