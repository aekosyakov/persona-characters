// Run: deno run --allow-env --allow-net --allow-read scripts/test_memory_pin_rpcs.ts
//
// Manually-runnable smoke test for the Memory V1 pin / unpin / restore RPCs
// (migration 00135_memory_v1_pin_rpcs.sql). The codebase has no DB-touching
// integration test harness wired into CI; this script is what an operator
// runs against a local supabase instance after applying the migration. The
// pre-commit hook does NOT run this.
//
// Required env (read from .env at run time):
//   SUPABASE_URL
//   SUPABASE_SERVICE_ROLE_KEY  — service role; the script uses it to bypass
//                                 RLS for fixture insert/cleanup and to call
//                                 the RPCs the same way edge functions do.
//
// Test fixtures:
//   - Two synthetic users (auth.users + profiles) created with random uuids.
//     User A is `free` tier; user B is `plus`.
//   - One existing character id is used so we don't need to create a
//     character row (the FK on character_memories.character_id allows that).
//   - All inserted rows are removed in a try/finally so successive runs are
//     idempotent.
//
// Cases covered (1-11 from the Task D spec, plus 7b from review polish):
//   1.  Pin within cap (free, 0 pinned → 1 pinned).                        ✓
//   2.  Pin at cap raises (free, 3 pinned → 4th raises pin_slots_exceeded). ✓
//   3.  Pin at cap, plus tier (4th pin succeeds at 10-cap).                 ✓
//   4.  Pin not-owned memory raises memory_not_found.                       ✓
//   5.  Pin already-pinned memory is a no-op (no error, no extra slot).     ✓
//   6.  Pin archived memory raises memory_archived.                         ✓
//   7.  Unpin idempotency (pinned→unpinned, unpinned→unpinned).             ✓
//   7b. Unpin works on archived rows (documented design).                   ✓
//   8.  Restore from archive when room is available.                        ✓
//   9.  Restore at cap auto-archives lowest-scored unpinned active memory.  ✓
//   10. Restore non-archived raises memory_not_archived.                    ✓
//   11. Restore not-owned raises memory_not_found.                          ✓

import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error(
    "[skip] SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set. " +
      "Source .env or export them before running.",
  );
  Deno.exit(2);
}

const supabase: SupabaseClient = createClient(
  SUPABASE_URL,
  SUPABASE_SERVICE_ROLE_KEY,
  { auth: { persistSession: false } },
);

// ─── helpers ────────────────────────────────────────────────────────────

interface TestResult { name: string; pass: boolean; detail?: string }
const results: TestResult[] = [];

function record(name: string, pass: boolean, detail?: string) {
  results.push({ name, pass, detail });
  const tag = pass ? "PASS" : "FAIL";
  console.log(`  [${tag}] ${name}${detail ? ` — ${detail}` : ""}`);
}

async function expectError(
  fn: () => Promise<unknown>,
  expectedMessageFragment: string,
): Promise<{ ok: boolean; actual: string }> {
  try {
    await fn();
    return { ok: false, actual: "<no error>" };
  } catch (e) {
    const msg = (e as Error).message ?? String(e);
    return { ok: msg.includes(expectedMessageFragment), actual: msg };
  }
}

// supabase-js wraps RPC errors in `{ data, error }` rather than throwing.
// Wrap to a throwing form so the test reads cleanly.
async function rpc(
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message);
  return data;
}

async function getMemory(id: string) {
  const { data, error } = await supabase
    .from("character_memories")
    .select("id, pinned, archived_at")
    .eq("id", id)
    .single();
  if (error) throw new Error(error.message);
  return data as { id: string; pinned: boolean; archived_at: string | null };
}

async function countActive(userId: string, characterId: string): Promise<number> {
  const { count, error } = await supabase
    .from("character_memories")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .eq("character_id", characterId)
    .is("archived_at", null);
  if (error) throw new Error(error.message);
  return count ?? 0;
}

async function countArchived(userId: string, characterId: string): Promise<number> {
  const { count, error } = await supabase
    .from("character_memories")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .eq("character_id", characterId)
    .not("archived_at", "is", null);
  if (error) throw new Error(error.message);
  return count ?? 0;
}

async function countPinned(userId: string, characterId: string): Promise<number> {
  const { count, error } = await supabase
    .from("character_memories")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .eq("character_id", characterId)
    .eq("pinned", true)
    .is("archived_at", null);
  if (error) throw new Error(error.message);
  return count ?? 0;
}

interface NewMem {
  user_id: string;
  character_id: string;
  importance?: number;
  created_at?: string;
  pinned?: boolean;
  archived_at?: string | null;
  used_count?: number;
  last_used_at?: string | null;
  content?: string;
  memory_type?: string;
}

async function insertMem(m: NewMem): Promise<string> {
  const row = {
    user_id: m.user_id,
    character_id: m.character_id,
    memory_type: m.memory_type ?? "fact",
    content: m.content ?? "test fixture",
    importance: m.importance ?? 5,
    created_at: m.created_at ?? new Date().toISOString(),
    pinned: m.pinned ?? false,
    archived_at: m.archived_at ?? null,
    used_count: m.used_count ?? 0,
    last_used_at: m.last_used_at ?? null,
  };
  const { data, error } = await supabase
    .from("character_memories")
    .insert(row)
    .select("id")
    .single();
  if (error) throw new Error(`insertMem: ${error.message}`);
  return (data as { id: string }).id;
}

async function makeUser(tier: "free" | "plus" | "unlimited"): Promise<string> {
  // Service role can write directly to auth.users via admin API.
  const email = `memtest-${crypto.randomUUID()}@example.test`;
  const { data, error } = await supabase.auth.admin.createUser({
    email,
    email_confirm: true,
  });
  if (error) throw new Error(`makeUser: ${error.message}`);
  const uid = data.user!.id;
  // Profile row is auto-created by a trigger in some setups; upsert here
  // to be safe and to set the tier we need.
  const { error: pErr } = await supabase
    .from("profiles")
    .upsert({ id: uid, subscription_tier: tier });
  if (pErr) throw new Error(`makeUser/profile: ${pErr.message}`);
  return uid;
}

async function pickCharacterId(): Promise<string> {
  const { data, error } = await supabase
    .from("characters")
    .select("id")
    .limit(1)
    .single();
  if (error) throw new Error(`pickCharacterId: ${error.message}`);
  return (data as { id: string }).id;
}

async function deleteAllForUser(userId: string) {
  await supabase.from("character_memories").delete().eq("user_id", userId);
  await supabase.from("profiles").delete().eq("id", userId);
  await supabase.auth.admin.deleteUser(userId);
}

// ─── test cases ──────────────────────────────────────────────────────────

async function main() {
  const characterId = await pickCharacterId();
  const userA = await makeUser("free");
  const userB = await makeUser("plus");

  console.log(`fixtures: characterId=${characterId} userA(free)=${userA} userB(plus)=${userB}`);

  try {
    // ─── 1. Pin within cap (free, 0 → 1) ─────────────────────────────────
    {
      const id = await insertMem({ user_id: userA, character_id: characterId });
      await rpc("pin_memory", { p_user_id: userA, p_memory_id: id });
      const m = await getMemory(id);
      record("1. pin within cap (free, 0→1)", m.pinned === true,
        `pinned=${m.pinned}`);
      record("1b. pinned count is 1",
        (await countPinned(userA, characterId)) === 1);
    }

    // ─── 2. Pin at cap raises (free, already 1 pinned + 2 more = 3) ──────
    {
      // Add 2 more pinned, total 3 (free cap).
      await insertMem({ user_id: userA, character_id: characterId, pinned: true });
      await insertMem({ user_id: userA, character_id: characterId, pinned: true });
      const overflowId = await insertMem({ user_id: userA, character_id: characterId });
      const r = await expectError(
        () => rpc("pin_memory", { p_user_id: userA, p_memory_id: overflowId }),
        "pin_slots_exceeded",
      );
      record("2. pin at free cap raises pin_slots_exceeded", r.ok, r.actual);
      const m = await getMemory(overflowId);
      record("2b. overflow row remains unpinned", m.pinned === false);
    }

    // ─── 3. Pin at cap, plus tier — different user, should succeed ──────
    {
      // userB is plus (cap 10). Pre-fill 3 pinned, then attempt 4th.
      for (let i = 0; i < 3; i++) {
        await insertMem({ user_id: userB, character_id: characterId, pinned: true });
      }
      const target = await insertMem({ user_id: userB, character_id: characterId });
      await rpc("pin_memory", { p_user_id: userB, p_memory_id: target });
      const m = await getMemory(target);
      record("3. pin at 3/cap=10 (plus) succeeds", m.pinned === true);
      record("3b. plus pinned count is 4",
        (await countPinned(userB, characterId)) === 4);
    }

    // ─── 4. Pin not-owned memory raises memory_not_found ─────────────────
    {
      const ownedByB = await insertMem({ user_id: userB, character_id: characterId });
      const r = await expectError(
        () => rpc("pin_memory", { p_user_id: userA, p_memory_id: ownedByB }),
        "memory_not_found",
      );
      record("4. pin not-owned raises memory_not_found", r.ok, r.actual);
    }

    // ─── 5. Pin already-pinned no-ops (no error, no extra slot) ──────────
    {
      // Use any pinned row from user B (he has 4 pinned now).
      const { data: anyPinned } = await supabase
        .from("character_memories")
        .select("id")
        .eq("user_id", userB)
        .eq("pinned", true)
        .limit(1)
        .single();
      const id = (anyPinned as { id: string }).id;
      const beforeCount = await countPinned(userB, characterId);
      // Should not throw.
      let threw = false;
      try {
        await rpc("pin_memory", { p_user_id: userB, p_memory_id: id });
      } catch {
        threw = true;
      }
      const afterCount = await countPinned(userB, characterId);
      record("5. re-pin already-pinned is no-op (no error)", !threw);
      record("5b. re-pin did not consume a slot",
        afterCount === beforeCount, `before=${beforeCount} after=${afterCount}`);
    }

    // ─── 6. Pin archived memory raises memory_archived ───────────────────
    {
      const archivedId = await insertMem({
        user_id: userB,
        character_id: characterId,
        archived_at: new Date().toISOString(),
      });
      const r = await expectError(
        () => rpc("pin_memory", { p_user_id: userB, p_memory_id: archivedId }),
        "memory_archived",
      );
      record("6. pin archived raises memory_archived", r.ok, r.actual);
    }

    // ─── 7. Unpin works idempotently ─────────────────────────────────────
    {
      // Pin a fresh row, then unpin twice.
      const id = await insertMem({ user_id: userB, character_id: characterId });
      await rpc("pin_memory", { p_user_id: userB, p_memory_id: id });
      await rpc("unpin_memory", { p_user_id: userB, p_memory_id: id });
      const after1 = await getMemory(id);
      record("7a. unpin pinned row → unpinned", after1.pinned === false);

      let threw = false;
      try {
        await rpc("unpin_memory", { p_user_id: userB, p_memory_id: id });
      } catch {
        threw = true;
      }
      const after2 = await getMemory(id);
      record("7b. unpin unpinned row is idempotent (no error)", !threw);
      record("7c. still unpinned", after2.pinned === false);

      // Unpin not-owned still raises memory_not_found.
      const r = await expectError(
        () => rpc("unpin_memory", { p_user_id: userA, p_memory_id: id }),
        "memory_not_found",
      );
      record("7d. unpin not-owned raises memory_not_found", r.ok, r.actual);
    }

    // ─── 7b. Unpin works on an archived pinned row ───────────────────────
    // Documented design: unpin_memory is allowed on archived rows so the user
    // can clean up pin state without restoring first. Nothing else covers this.
    {
      const id = await insertMem({
        user_id: userA,
        character_id: characterId,
        pinned: true,
        archived_at: new Date().toISOString(),
      });
      let threw = false;
      try {
        await rpc("unpin_memory", { p_user_id: userA, p_memory_id: id });
      } catch {
        threw = true;
      }
      record("7b-1. unpin on archived row does not raise", !threw);
      const m = await getMemory(id);
      record("7b-2. row is unpinned", m.pinned === false);
      record("7b-3. row remains archived",
        m.archived_at !== null, `archived_at=${m.archived_at}`);
    }

    // ─── 8. Restore from archive when room is available ──────────────────
    {
      // Fresh-feeling: create an "archived" row for userA (free, currently
      // ~5 active rows from prior cases). Active is well below 50 → no
      // victim should be archived.
      const archivedId = await insertMem({
        user_id: userA,
        character_id: characterId,
        archived_at: new Date().toISOString(),
      });
      const beforeActive = await countActive(userA, characterId);
      const beforeArchived = await countArchived(userA, characterId);
      await rpc("restore_archived_memory", { p_user_id: userA, p_memory_id: archivedId });
      const afterActive = await countActive(userA, characterId);
      const afterArchived = await countArchived(userA, characterId);
      record("8a. restored row is now active",
        (await getMemory(archivedId)).archived_at === null);
      record("8b. active count + 1",
        afterActive === beforeActive + 1,
        `before=${beforeActive} after=${afterActive}`);
      record("8c. archived count - 1",
        afterArchived === beforeArchived - 1,
        `before=${beforeArchived} after=${afterArchived}`);
    }

    // ─── 9. Restore at cap auto-archives lowest-scored unpinned active ──
    {
      // We need a separate (user, character) pair where active count = 50.
      // Use a brand new user to avoid contamination from prior cases.
      const userC = await makeUser("free");
      try {
        // 5 pinned (high importance, recent)
        for (let i = 0; i < 5; i++) {
          await insertMem({
            user_id: userC,
            character_id: characterId,
            pinned: true,
            importance: 10,
            created_at: new Date().toISOString(),
          });
        }
        // 44 unpinned, varied importance 5-9
        for (let i = 0; i < 44; i++) {
          await insertMem({
            user_id: userC,
            character_id: characterId,
            importance: 5 + (i % 5),
            created_at: new Date().toISOString(),
          });
        }
        // 1 deliberately weakest unpinned: importance=1, ancient. This
        // should be the victim.
        const weakestId = await insertMem({
          user_id: userC,
          character_id: characterId,
          importance: 1,
          created_at: new Date(Date.now() - 365 * 24 * 3600 * 1000).toISOString(),
        });
        // 1 archived row — the restore target.
        const targetId = await insertMem({
          user_id: userC,
          character_id: characterId,
          importance: 8,
          archived_at: new Date().toISOString(),
        });

        const initialActive = await countActive(userC, characterId);
        const initialArchived = await countArchived(userC, characterId);
        record("9-pre. setup: active=50 archived=1",
          initialActive === 50 && initialArchived === 1,
          `active=${initialActive} archived=${initialArchived}`);

        await rpc("restore_archived_memory", {
          p_user_id: userC,
          p_memory_id: targetId,
        });

        const finalActive = await countActive(userC, characterId);
        const finalArchived = await countArchived(userC, characterId);
        record("9a. final active still 50 (cap held)",
          finalActive === 50, `active=${finalActive}`);
        record("9b. final archived count is 1 (target restored, victim archived)",
          finalArchived === 1, `archived=${finalArchived}`);
        const target = await getMemory(targetId);
        record("9c. restore target is active", target.archived_at === null);
        const weakest = await getMemory(weakestId);
        record("9d. weakest unpinned was the victim",
          weakest.archived_at !== null,
          `weakest.archived_at=${weakest.archived_at}`);

        // Pinned should never be archived.
        const { data: pinnedRows } = await supabase
          .from("character_memories")
          .select("id, archived_at")
          .eq("user_id", userC)
          .eq("character_id", characterId)
          .eq("pinned", true);
        const allPinnedActive = (pinnedRows ?? [])
          .every((r: { archived_at: string | null }) => r.archived_at === null);
        record("9e. all pinned rows remain active (never evicted)", allPinnedActive);
      } finally {
        await deleteAllForUser(userC);
      }
    }

    // ─── 10. Restore non-archived raises memory_not_archived ─────────────
    {
      const activeId = await insertMem({ user_id: userA, character_id: characterId });
      const r = await expectError(
        () => rpc("restore_archived_memory", { p_user_id: userA, p_memory_id: activeId }),
        "memory_not_archived",
      );
      record("10. restore non-archived raises memory_not_archived", r.ok, r.actual);
    }

    // ─── 11. Restore not-owned raises memory_not_found ───────────────────
    {
      const ownedByB = await insertMem({
        user_id: userB,
        character_id: characterId,
        archived_at: new Date().toISOString(),
      });
      const r = await expectError(
        () => rpc("restore_archived_memory", { p_user_id: userA, p_memory_id: ownedByB }),
        "memory_not_found",
      );
      record("11. restore not-owned raises memory_not_found", r.ok, r.actual);
    }
  } finally {
    console.log("\ncleanup…");
    await deleteAllForUser(userA);
    await deleteAllForUser(userB);
  }

  // ─── summary ──────────────────────────────────────────────────────────
  const passed = results.filter((r) => r.pass).length;
  const total = results.length;
  console.log(`\n${passed}/${total} assertions passed`);
  if (passed !== total) {
    console.log("FAILED:");
    for (const r of results) {
      if (!r.pass) console.log(`  - ${r.name}${r.detail ? ` — ${r.detail}` : ""}`);
    }
    Deno.exit(1);
  }
}

main().catch((e) => {
  console.error("fatal:", e);
  Deno.exit(1);
});
