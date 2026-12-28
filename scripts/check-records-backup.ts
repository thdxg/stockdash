// Records backup: export from one embedded database, import into a fresh one, compare
// every value. No network.
//
//   npx tsx scripts/check-records-backup.ts

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "stockdash-records-"));
delete process.env.DATABASE_URL;

let n = 0;
const ok = (label: string) => console.log(`ok ${++n} - ${label}`);

async function main() {
  const { getDb } = await import("../src/lib/db/client");
  const { RECORD_TABLES, RECORDS_PAGE, isRecordTable, readRecords, recordCounts, writeRecords } = await import("../src/lib/records-backup");
  const g = globalThis as { __stockdashDb?: unknown };
  const open = async (name: string) => {
    process.env.PGLITE_DIR = path.join(root, name);
    g.__stockdashDb = undefined;
    return getDb();
  };
  type T = keyof typeof RECORD_TABLES;
  const tables = Object.keys(RECORD_TABLES) as T[];
  const dump = async () => {
    const out = {} as Record<T, Record<string, unknown>[]>;
    for (const t of tables) {
      out[t] = [];
      for (;;) {
        const page = await readRecords(t, out[t].length);
        if (!page.length) break;
        out[t].push(...page);
      }
    }
    return out;
  };

  const a = await open("a");
  for (const t of tables) {
    const pk = await a.query<{ c: string }>(
      `SELECT a.attname AS c FROM pg_index i JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)
        WHERE i.indrelid = '${t}'::regclass AND i.indisprimary`,
    );
    assert.deepEqual(pk.map((r) => r.c).sort(), [...RECORD_TABLES[t].key].sort(), t);
  }
  ok("the listed keys are the tables' primary keys");

  const big = RECORDS_PAGE + 7;
  await a.query(
    `INSERT INTO decision_snapshots (trade_date, market, symbol, close, decision, wait_flags, ma_type, score, market_stage, sector_id, assumptions_version, created_at, type_days, prev_type)
     SELECT '2026-12-24', 'kr', 'S' || i, i / 3.0, 'wait', '["a", "한글"]'::jsonb, 'A', 0.1 + i, NULL, 's', '가정값 v7', '2026-12-24 07:30:00.123456+00'::timestamptz, i, NULL
       FROM generate_series(1, ${big}) i`,
  );
  // An older row whose jsonb holds an encoded string (see db/client.ts) must stay as it is.
  await a.query(`UPDATE decision_snapshots SET wait_flags = to_jsonb('["x"]'::text) WHERE symbol = 'S1'`);
  await a.query(`INSERT INTO risk_budget_snapshots (trade_date, market, index_symbol, index_label, flags, flag_count, level, exposure_pct, risk_mult, assumptions_version) VALUES ('2026-12-24','kr','^KS11','KOSPI','{"x":true}',1,1,0.5,0.5,'v1')`);
  await a.query(`INSERT INTO strong_snapshots (trade_date, symbol, name, tier, rank, listed, early, n, signals, day_excess, close, assumptions_version, universe) VALUES ('2026-12-24','1.KS','이름','mid',1,true,false,5,'{"rs5":true,"foreign":null}',0.1,1000,'v1','db')`);
  await a.query(`INSERT INTO stock_foreign_flows (trade_date, symbol, net_5d, source, note) VALUES ('2026-12-24','1.KS',NULL,'k','미확인')`);
  await a.query(`INSERT INTO gate_snapshots (d, all_met, progress_pct, stage_index, next_stage_ready, data, assumptions_version) VALUES ('2026-12-24',false,12.5,0,false,'{"a":[1]}','v1')`);
  await a.query(`INSERT INTO broker_orders (mode, trade_date, order_no, code, side, applied_qty, position_ids) VALUES ('real','2026-12-24','7','005930','buy',3,'["p1"]')`);
  const src = await dump();
  assert.equal(src.decision_snapshots.length, big);
  assert.equal((await recordCounts()).counts.decision_snapshots, big);
  ok("export pages through every row");

  const b = await open("b");
  await b.query(`INSERT INTO gate_snapshots (d, all_met, stage_index, next_stage_ready, data, assumptions_version) VALUES ('2026-12-24',true,3,true,'{}','new')`);
  const file = JSON.parse(JSON.stringify(src)) as typeof src;
  const load = async () => {
    const added = {} as Record<T, number>;
    for (const t of tables) {
      added[t] = 0;
      for (let i = 0; i < file[t].length; i += 500) added[t] += await writeRecords(t, file[t].slice(i, i + 500));
    }
    return added;
  };
  const first = await load();
  assert.deepEqual(first, { decision_snapshots: big, risk_budget_snapshots: 1, strong_snapshots: 1, stock_foreign_flows: 1, gate_snapshots: 0, broker_orders: 1 });
  const dst = await dump();
  for (const t of tables) if (t !== "gate_snapshots") assert.deepEqual(dst[t], src[t], t);
  assert.equal(dst.gate_snapshots[0].assumptions_version, "new");
  ok("import restores every value and leaves an existing row alone");

  assert.ok(Object.values(await load()).every((x) => x === 0));
  assert.deepEqual(await dump(), dst);
  ok("importing twice changes nothing");

  const row = file.decision_snapshots[0];
  await assert.rejects(writeRecords("decision_snapshots", [{ ...row, symbol: "NEW", "x) --": 1 }]), /없는 항목/);
  await assert.rejects(writeRecords("decision_snapshots", [{ ...row, symbol: undefined }]), /키가 없는/);
  await assert.rejects(writeRecords("decision_snapshots", [{ ...row, symbol: "N1" }, { ...row, symbol: "N2", decision: "bad" }]));
  assert.equal((await recordCounts()).counts.decision_snapshots, big, "a page with a bad row stores nothing");
  assert.ok(!isRecordTable("settings") && !isRecordTable("toString") && !isRecordTable(null));
  ok("unknown columns, missing keys, bad values and other tables are refused");
}

main()
  .then(() => fs.rmSync(root, { recursive: true, force: true }))
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
