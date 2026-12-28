// Backup of the machine-made daily records (decision log, risk budget, 강한종목,
// foreign flows, gate history, broker orders already applied). They are not part of
// the personal JSON backup and cannot be recomputed later, so moving to another
// database needs this file as well.
//
// Rows travel as Postgres' own jsonb text (`to_jsonb`), which keeps timestamps and
// numbers exact, in pages small enough for the server's request/response limits.
// Import only adds: a row whose key already exists is left as it is.

import { getDb } from "./db/client";
import { SCHEMA_VERSION } from "./db/schema";

/** Table → primary key (page order and conflict target). Names here are trusted; user input is only matched against them. */
export const RECORD_TABLES = {
  decision_snapshots: { key: ["trade_date", "market", "symbol"], label: "판정 기록" },
  risk_budget_snapshots: { key: ["trade_date", "market", "index_symbol"], label: "리스크 예산 기록" },
  strong_snapshots: { key: ["trade_date", "symbol"], label: "강한종목 기록" },
  stock_foreign_flows: { key: ["trade_date", "symbol"], label: "외국인 수급 기록" },
  gate_snapshots: { key: ["d"], label: "게이트 기록" },
  // Without these a broker sync on the new database would apply the same fills to positions twice.
  broker_orders: { key: ["mode", "trade_date", "order_no"], label: "증권사 주문 반영 기록" },
} as const;

export type RecordTable = keyof typeof RECORD_TABLES;
export type RecordRow = Record<string, unknown>;

export const RECORDS_PAGE = 1000;
export const RECORDS_APP = "stockdash-records";

export const isRecordTable = (t: unknown): t is RecordTable => typeof t === "string" && Object.hasOwn(RECORD_TABLES, t);

export async function recordCounts(): Promise<{ schemaVersion: number; counts: Record<RecordTable, number> }> {
  const db = await getDb();
  const counts = {} as Record<RecordTable, number>;
  for (const t of Object.keys(RECORD_TABLES) as RecordTable[]) {
    counts[t] = Number((await db.query(`SELECT count(*) AS n FROM ${t}`))[0].n);
  }
  return { schemaVersion: SCHEMA_VERSION, counts };
}

export async function readRecords(table: RecordTable, offset: number): Promise<RecordRow[]> {
  const db = await getDb();
  const rows = await db.query<{ j: string }>(
    `SELECT to_jsonb(t)::text AS j FROM ${table} t ORDER BY ${RECORD_TABLES[table].key.join(", ")} LIMIT ${RECORDS_PAGE} OFFSET $1`,
    [offset],
  );
  return rows.map((r) => JSON.parse(r.j) as RecordRow);
}

/** Adds the rows that are not stored yet, all or nothing per page. Returns how many were new. */
export async function writeRecords(table: RecordTable, rows: RecordRow[]): Promise<number> {
  if (rows.length === 0) return 0;
  if (rows.length > RECORDS_PAGE) throw new RecordsError(`한 번에 ${RECORDS_PAGE}행까지만 가져올 수 있습니다.`);
  const key = RECORD_TABLES[table].key;
  for (const r of rows) {
    if (!r || typeof r !== "object" || Array.isArray(r) || key.some((k) => typeof r[k] !== "string" || r[k] === "")) {
      throw new RecordsError(`${RECORD_TABLES[table].label}: 키가 없는 행이 있습니다.`);
    }
  }
  const db = await getDb();
  const known = (
    await db.query<{ c: string }>(
      `SELECT column_name AS c FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1`,
      [table],
    )
  ).map((r) => r.c);
  const given = new Set(rows.flatMap((r) => Object.keys(r)));
  const extra = [...given].filter((c) => !known.includes(c));
  if (extra.length) throw new RecordsError(`이 버전에 없는 항목이 있습니다: ${extra.slice(0, 5).join(", ")}`);
  // Only columns in the file, so a column added after the export keeps its default.
  const cols = known.filter((c) => given.has(c)).join(", ");
  const added = await db.query(
    `INSERT INTO ${table} (${cols})
     SELECT ${cols} FROM jsonb_populate_recordset(NULL::${table}, $1::text::jsonb)
     ON CONFLICT (${key.join(", ")}) DO NOTHING
     RETURNING 1 AS x`,
    [JSON.stringify(rows)],
  );
  return added.length;
}

export class RecordsError extends Error {}
