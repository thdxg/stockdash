// 강한종목 daily record and foreign flows on an embedded database and the fake Kiwoom
// server: record, replace, look up once, 미확인, retry after failures, re-rank. No network.
//
//   npx tsx scripts/check-strong-store.ts

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { StrongFacts, StrongList, StrongPick } from "../src/lib/strong/rules";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stockdash-strong-"));
process.env.PGLITE_DIR = dir;
delete process.env.DATABASE_URL;

let n = 0;
const ok = (label: string) => console.log(`ok ${++n} - ${label}`);

async function main() {
  const { PGlite } = await import("@electric-sql/pglite");
  const { MIGRATIONS, SCHEMA_VERSION } = await import("../src/lib/db/schema");
  // An existing database at v14, as production was when v15 was added.
  const old = await PGlite.create(dir);
  await old.exec(`CREATE TABLE schema_version (version integer PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
  for (const m of MIGRATIONS.filter((x) => x.version <= 14)) {
    for (const s of m.statements) await old.exec(s);
    await old.query(`INSERT INTO schema_version (version) VALUES ($1)`, [m.version]);
  }
  await old.close();

  const { getDb } = await import("../src/lib/db/client");
  const { applyForeign, rankStrong, STRONG_ASSUMPTIONS_VERSION } = await import("../src/lib/strong/rules");
  const store = await import("../src/lib/strong/store");
  const { loadUniverse, saveUniverse } = await import("../src/lib/stock-universe");
  const { startFakeKiwoom } = await import("../worker/dev/fake-kiwoom");
  const { loadConfig } = await import("../worker/config");
  const { KiwoomClient } = await import("../worker/kiwoom/client");
  const { createLogger } = await import("../worker/log");
  const { recentSessions, runFlows } = await import("../worker/flows");

  const db = await getDb();
  assert.equal(Number((await db.query(`SELECT max(version) AS v FROM schema_version`))[0].v), SCHEMA_VERSION);
  const base = await loadUniverse("kr");
  assert.equal(base.origin, "baseline");
  await saveUniverse("kr", { members: base.members, notes: [], ms: 0 }, "2026-12-26");
  const back = await loadUniverse("kr");
  assert.deepEqual([back.origin, back.members.length, back.members[0].marketCap], ["db", base.members.length, base.members[0].marketCap]);
  await assert.rejects(saveUniverse("kr", { members: base.members.slice(0, 10), notes: [], ms: 0 }, "2026-12-26"), /저장하지 않음/);
  assert.equal((await loadUniverse("kr")).members.length, base.members.length, "a broken refresh changes nothing");
  await db.query(`UPDATE universe_members SET market_cap = 1 WHERE symbol = $1`, [base.members[0].symbol]);
  assert.equal((await loadUniverse("kr")).origin, "baseline", "stored rows that break the rule are not used");
  ok(`a v14 database upgrades to v${SCHEMA_VERSION}; the refreshed universe is stored with market caps and read back`);

  const D = "2026-12-24";
  const sig: StrongFacts["signals"] = { value: true, rs5: true, rs20: true, ma5: true, high20: true, day: false, foreign: null };
  const pick = (symbol: string, dayExcess: number) =>
    ({ symbol, name: symbol, marketCap: 1e12, themes: [], tier: "mid", date: D, signals: sig, n: 5, close: 1000, dayChange: 0, dayExcess, excess5: 0.1, excess20: 0.1, valueRatio: 2, fromLow: 0.1, early: true }) as Omit<StrongPick, "rank">;
  const rows = Array.from({ length: 16 }, (_, i) => pick(`${100000 + i * 10}.KQ`, 0.2 - i / 100));
  const list: StrongList = { version: STRONG_ASSUMPTIONS_VERSION, scanned: 400, skipped: 3, passed: 16, ...rankStrong(rows), tradeDate: D };
  assert.deepEqual(await store.recordStrong(list, "2026-12-23", "db:x"), { status: "skipped", message: `목록 기준일(${D})이 기록일(2026-12-23)과 다릅니다.` });
  assert.equal((await store.recordStrong(null, D, "db:x")).status, "skipped");
  const rec = await store.recordStrong(list, D, "db:2026-12-26:460");
  assert.deepEqual(rec, { status: "recorded", tradeDate: D, listed: 15, candidates: 16 });
  await store.recordStrong(list, D, "db:2026-12-26:460");
  const stored = await store.listStrongRows();
  assert.equal(stored.length, 15, "re-running replaces, and only listed stocks are read back");
  assert.deepEqual([stored[0].symbol, stored[0].rank, stored[0].tier, stored[0].assumptionsVersion, stored[0].universe], ["100000.KQ", 1, "mid", STRONG_ASSUMPTIONS_VERSION, "db:2026-12-26:460"]);
  assert.deepEqual(stored[0].signals, sig);
  ok("recordStrong: list, rank, tier, signals, version and universe; idempotent per date");

  const sessions = recentSessions(D);
  assert.deepEqual(sessions, ["2026-12-24", "2026-12-23", "2026-12-22", "2026-12-21", "2026-12-18"]);
  const fake = await startFakeKiwoom();
  const cfg = loadConfig({ KIWOOM_APP_KEY: "test-app-key-1", KIWOOM_APP_SECRET: "test-secret-1", KIWOOM_ACCOUNT: "5012345678", KIWOOM_MODE: "mock", KIWOOM_BASE_URL: fake.url, KIWOOM_MIN_INTERVAL_MS: "50", KIWOOM_MAX_RETRIES: "1", PGLITE_DIR: dir } as unknown as NodeJS.ProcessEnv);
  const log = createLogger("error");
  const client = new KiwoomClient(cfg, log);
  const days = sessions.map((d) => d.replaceAll("-", ""));
  const flow = (vals: string[]): [string, string][] => [...vals.map((v, i) => [days[i], v] as [string, string]), ["20261217", "+999999999"]];
  const codes = rows.map((r) => r.symbol.slice(0, 6));
  const state = { tradeDate: null, runs: 0, lastRunAt: null as Date | null };
  const early = await runFlows(client, log, state, "kiwoom:mock", { now: new Date("2026-12-24T08:00:00Z") });
  assert.equal(early, null, "17:00 KST: not yet");

  // Nothing answers: stops after three failures and stores nothing.
  const t1 = new Date("2026-12-24T09:30:00Z");
  const r1 = await runFlows(client, log, state, "kiwoom:mock", { now: t1 });
  assert.deepEqual([r1?.ok, r1?.saved, fake.state.calls.length], [false, 0, 3]);
  assert.equal(await runFlows(client, log, state, "kiwoom:mock", { now: new Date(t1.getTime() + 60_000) }), null, "no immediate retry");

  for (const c of codes) fake.state.foreign[c] = flow(["-10", "-10", "-10", "-10", "-10"]);
  fake.state.foreign[codes[15]] = flow(["+100", "--30", "0", "+1,000", "-20"]); // below the cap, net +1,050
  fake.state.foreign[codes[1]] = flow(["+5", "+5", "+5"]).slice(0, 3); // two sessions missing
  fake.state.foreign[codes[2]] = flow(["+5", "", "+5", "+5", "+5"]);
  fake.state.calls.length = 0;
  fake.state.rateLimitNext = 1;
  const r2 = await runFlows(client, log, state, "kiwoom:mock", { now: new Date(t1.getTime() + 31 * 60_000) });
  assert.deepEqual(r2, { ok: true, tradeDate: D, saved: 14, unknown: 2, left: 0 });
  assert.equal(fake.state.calls.length, 17, "one call per candidate, plus the 429 retry");
  const flows = await store.loadForeignFlows(D);
  assert.deepEqual([flows.get(rows[15].symbol), flows.get(rows[0].symbol), flows.get(rows[1].symbol), flows.get(rows[2].symbol)], [1050, -50, null, null]);
  ok("runFlows: after the close, stops on repeated failure, retries later; partial answers are 미확인");

  const after = await store.listStrongRows();
  assert.equal(after[0].symbol, rows[15].symbol, "net buying adds a signal and lifts the stock into the list");
  assert.deepEqual([after.length, after[0].n, after[0].signals.foreign], [15, 6, true]);
  const shown = applyForeign(list, flows);
  assert.deepEqual(after.map((r) => [r.rank, r.symbol, r.n]), shown.picks.map((p) => [p.rank, p.symbol, p.n]), "the page and the record agree");
  await store.recordStrong(list, D, "db:2026-12-26:460");
  assert.deepEqual((await store.listStrongRows()).map((r) => r.symbol), after.map((r) => r.symbol), "recording again keeps the flows");
  fake.state.calls.length = 0;
  assert.equal(await runFlows(client, log, state, "kiwoom:mock", { now: new Date("2026-12-24T14:00:00Z"), force: true }), null);
  assert.equal(fake.state.calls.length, 0, "once a day: nothing is asked again");
  ok("the recorded list is re-ranked with the flows, the same way as the page");

  await fake.close();
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`\n${n} checks passed`);
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
