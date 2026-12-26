// Checks for the "지금 실행" jobs (src/lib/market-jobs.ts): the lock and the result line.
// Embedded database in a temp folder, no network. Run: npx tsx scripts/check-jobs.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

async function main() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jobs-check-"));
  process.env.PGLITE_DIR = dir;
  delete process.env.DATABASE_URL;
  const { getDb } = await import("../src/lib/db/client");
  const { isManualJob, manualJobMessage, withJobLock } = await import("../src/lib/market-jobs");
  const db = await getDb();
  const held = async () => (await db.query(`SELECT key FROM job_locks`)).length;

  // Only the two data jobs can be started by hand.
  assert.deepEqual(["universe", "prices", "record-decisions", "gate", "dart-corp"].map(isManualJob), [true, true, false, false, false]);

  // A second run of the same job is refused while the first runs; another market is not.
  const first = await withJobLock("universe:kr", async () => {
    assert.equal(await withJobLock("universe:kr", async () => assert.fail("ran twice")), null);
    assert.deepEqual(await withJobLock("universe:us", async () => 2), { value: 2 });
    return 1;
  });
  assert.deepEqual(first, { value: 1 });
  assert.equal(await held(), 0);

  // A failed job frees the lock.
  await assert.rejects(withJobLock("prices:kr", async () => Promise.reject(new Error("x"))));
  assert.equal(await held(), 0);

  // A dead run's lock expires; its late finish does not free the newer run's lock.
  await withJobLock("prices:kr", async () => {
    await db.query(`UPDATE job_locks SET locked_at = now() - interval '1 hour'`);
    let done!: () => void;
    const wait = new Promise<void>((r) => (done = r));
    let started!: () => void;
    const running = new Promise<void>((r) => (started = r));
    const newer = withJobLock("prices:kr", async () => (started(), await wait));
    await running;
    setTimeout(async () => {
      assert.equal(await held(), 1);
      done();
      assert.ok(await newer);
    }, 50);
  });
  assert.equal(await held(), 1);
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(await held(), 0);

  // Result lines.
  assert.equal(await manualJobMessage("universe", Response.json({ counts: { total: 464 } })), "완료: 464종목");
  assert.match(await manualJobMessage("prices", Response.json({ ok: 0, failed: 0, remaining: 0, expectedD: "2026-12-24" })), /이미 최신/);
  assert.equal(await manualJobMessage("prices", Response.json({ ok: 3, failed: 1, remaining: 2 })), "3종목 갱신 · 실패 1 · 남음 2 (한 번 더 실행하세요)");
  await assert.rejects(manualJobMessage("universe", Response.json({ error: "구성종목 부족" }, { status: 502 })), /구성종목 부족/);

  fs.rmSync(dir, { recursive: true, force: true });
  console.log("jobs: all checks passed");
  process.exit(0);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
