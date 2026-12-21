// cash_flows / account_equity_snapshots / gate_snapshots access. Personal data: callers
// check access first (pages, actions) or hold CRON_SECRET (cron). Never call inside 'use cache'.

import { getDb, type Queryable } from "../db/client";
import type { CashFlow, CashFlowKind, GateRecord } from "./rules";
import type { GateAccount } from "./settings";

const str = (v: unknown) => (v == null ? null : String(v));

export async function listCashFlows(q?: Queryable): Promise<CashFlow[]> {
  const db = q ?? (await getDb());
  const rows = await db.query(`SELECT * FROM cash_flows ORDER BY d DESC, created_at DESC`);
  return rows.map((r) => ({
    id: String(r.id),
    date: String(r.d),
    account: String(r.account_id) as GateAccount,
    kind: String(r.kind) as CashFlowKind,
    amountKrw: Number(r.amount_krw),
    toAccount: str(r.to_account_id) as GateAccount | null,
    memo: String(r.memo ?? ""),
  }));
}

export async function insertCashFlow(f: CashFlow, q?: Queryable) {
  const db = q ?? (await getDb());
  await db.query(
    `INSERT INTO cash_flows (id, d, account_id, kind, amount_krw, to_account_id, memo) VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (id) DO UPDATE SET d = EXCLUDED.d, account_id = EXCLUDED.account_id, kind = EXCLUDED.kind,
       amount_krw = EXCLUDED.amount_krw, to_account_id = EXCLUDED.to_account_id, memo = EXCLUDED.memo`,
    [f.id, f.date, f.account, f.kind, f.amountKrw, f.toAccount, f.memo],
  );
}

export async function deleteCashFlow(id: string) {
  const db = await getDb();
  await db.query(`DELETE FROM cash_flows WHERE id = $1`, [id]);
}

export type EquitySnapshot = { date: string; account: GateAccount; equityKrw: number; source: string };

export async function upsertEquitySnapshots(rows: EquitySnapshot[], q?: Queryable) {
  const db = q ?? (await getDb());
  for (const r of rows)
    await db.query(
      `INSERT INTO account_equity_snapshots (d, account_id, equity_krw, source, created_at) VALUES ($1, $2, $3, $4, now())
       ON CONFLICT (d, account_id) DO UPDATE SET equity_krw = EXCLUDED.equity_krw, source = EXCLUDED.source, created_at = now()`,
      [r.date, r.account, r.equityKrw, r.source],
    );
}

export async function listEquitySnapshots(fromDate?: string | null, q?: Queryable): Promise<EquitySnapshot[]> {
  const db = q ?? (await getDb());
  const rows = await db.query(`SELECT * FROM account_equity_snapshots WHERE d >= $1 ORDER BY d, account_id`, [fromDate ?? "0000-00-00"]);
  return rows.map((r) => ({ date: String(r.d), account: String(r.account_id) as GateAccount, equityKrw: Number(r.equity_krw), source: String(r.source ?? "") }));
}

export async function upsertGateRecord(r: GateRecord, data: Record<string, unknown>) {
  const db = await getDb();
  await db.query(
    `INSERT INTO gate_snapshots (d, all_met, progress_pct, stage_index, next_stage_ready, data, assumptions_version, created_at)
     VALUES ($1, $2, $3, $4, $5, $6::text::jsonb, $7, now())
     ON CONFLICT (d) DO UPDATE SET all_met = EXCLUDED.all_met, progress_pct = EXCLUDED.progress_pct, stage_index = EXCLUDED.stage_index,
       next_stage_ready = EXCLUDED.next_stage_ready, data = EXCLUDED.data, assumptions_version = EXCLUDED.assumptions_version, created_at = now()`,
    [r.date, r.allMet, r.progressPct, r.stageIndex, r.nextStageReady, JSON.stringify({ conditions: r.conditions, ...data }), r.version],
  );
}

function toRecord(r: Record<string, unknown>): GateRecord & { data: Record<string, unknown> } {
  const data = (typeof r.data === "string" ? JSON.parse(r.data) : r.data) as Record<string, unknown>;
  return {
    date: String(r.d),
    conditions: (data?.conditions ?? {}) as GateRecord["conditions"],
    allMet: Boolean(r.all_met),
    progressPct: r.progress_pct == null ? null : Number(r.progress_pct),
    stageIndex: Number(r.stage_index),
    nextStageReady: Boolean(r.next_stage_ready),
    version: String(r.assumptions_version),
    data,
  };
}

export async function listGateRecords(limit = 60): Promise<(GateRecord & { data: Record<string, unknown> })[]> {
  const db = await getDb();
  const rows = await db.query(`SELECT * FROM gate_snapshots ORDER BY d DESC LIMIT $1`, [limit]);
  return rows.map(toRecord);
}

/** The latest recorded gate state strictly before `date` (the baseline for change alerts). */
export async function gateRecordBefore(date: string): Promise<GateRecord | null> {
  const db = await getDb();
  const rows = await db.query(`SELECT * FROM gate_snapshots WHERE d < $1 ORDER BY d DESC LIMIT 1`, [date]);
  return rows[0] ? toRecord(rows[0]) : null;
}
