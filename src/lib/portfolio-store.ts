// Data access for the owner's personal data (settings, plans, positions,
// trades, watchlist). Callers must check access first (portfolio-session.ts).
// Always read at request time — never from inside a 'use cache' scope.

import { normalizeExitPlan } from "./exits/rules";
import { normalizeHoldCard } from "./hold/rules";
import { getDb, type Queryable, type Row } from "./db/client";
import { SCHEMA_VERSION } from "./db/schema";
import { rMultiple, rewardRisk } from "./risk";
import { type DcaPlan, type IrpProduct, blockedReason } from "./irp/rules";
import { listDcaPlans, listIrpProducts, upsertDcaPlan, upsertIrpProduct } from "./irp/store";
import { listLookThrough, saveManual, type ManualLookThrough } from "./exposure/lookthrough";
import type { CashFlow } from "./gate/rules";
import { type EquitySnapshot, insertCashFlow, listCashFlows, listEquitySnapshots, upsertEquitySnapshots } from "./gate/store";
import {
  type AccountId,
  type Checklist,
  DEFAULT_ACCOUNT,
  isAccountId,
  type Market,
  type Plan,
  type PlanDecision,
  type PlanStatus,
  type Position,
  type RuleFlags,
  type Scenarios,
  type Settings,
  type StopChange,
  type Trade,
  type WatchItem,
  isBrokerMode,
  mergeSettings,
  wasStopWidened,
} from "./portfolio-types";

const acct = (v: unknown): AccountId => (isAccountId(v) ? v : DEFAULT_ACCOUNT);
const num = (v: unknown): number | null => (v == null ? null : Number(v));
const str = (v: unknown): string => (v == null ? "" : String(v));
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : str(v));
const json = <T>(v: unknown, fb: T): T => {
  if (v == null) return fb;
  if (typeof v === "string") {
    try {
      return JSON.parse(v) as T;
    } catch {
      return fb;
    }
  }
  return v as T;
};

export const newId = () => crypto.randomUUID();
export const today = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Seoul" });

// ---------------------------------------------------------------------------
// Settings

export async function getSettings(): Promise<Settings> {
  const db = await getDb();
  const rows = await db.query<{ data: unknown }>(`SELECT data FROM settings WHERE id = 1`);
  return mergeSettings(json(rows[0]?.data, {}));
}

export async function saveSettings(s: Settings, q?: Queryable) {
  const db = q ?? (await getDb());
  await db.query(
    `INSERT INTO settings (id, data, updated_at) VALUES (1, $1::text::jsonb, now())
     ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
    [JSON.stringify(mergeSettings(s))],
  );
}

export async function hasSettings(): Promise<boolean> {
  const db = await getDb();
  const rows = await db.query(`SELECT 1 FROM settings WHERE id = 1`);
  return rows.length > 0;
}

// ---------------------------------------------------------------------------
// Plans

function toPlan(r: Row): Plan {
  return {
    id: str(r.id),
    accountId: acct(r.account_id),
    symbol: str(r.symbol),
    name: str(r.name),
    market: str(r.market) as Market,
    currency: str(r.currency),
    strategy: str(r.strategy),
    status: str(r.status) as PlanStatus,
    decision: str(r.decision) as PlanDecision,
    checklist: json<Checklist>(r.checklist, {}),
    entry: num(r.entry),
    maxEntry: num(r.max_entry),
    stop: num(r.stop),
    stopReason: str(r.stop_reason),
    targets: json<number[]>(r.targets, []),
    qty: num(r.qty),
    invalidation: str(r.invalidation),
    cancelConditions: str(r.cancel_conditions),
    scenarios: json<Scenarios>(r.scenarios, { up: "", side: "", down: "" }),
    notes: str(r.notes),
    positionId: r.position_id == null ? null : str(r.position_id),
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
  };
}

export async function listPlans(): Promise<Plan[]> {
  const db = await getDb();
  return (await db.query(`SELECT * FROM plans ORDER BY updated_at DESC`)).map(toPlan);
}

export async function getPlan(id: string, q?: Queryable): Promise<Plan | null> {
  const db = q ?? (await getDb());
  const rows = await db.query(`SELECT * FROM plans WHERE id = $1`, [id]);
  return rows[0] ? toPlan(rows[0]) : null;
}

const PLAN_COLS = [
  "id", "account_id", "symbol", "name", "market", "currency", "strategy", "status", "decision", "checklist", "entry", "max_entry",
  "stop", "stop_reason", "targets", "qty", "invalidation", "cancel_conditions", "scenarios", "notes", "position_id",
  "created_at", "updated_at",
] as const;

function planValues(p: Plan): unknown[] {
  return [
    p.id, acct(p.accountId), p.symbol, p.name, p.market, p.currency, p.strategy, p.status, p.decision, JSON.stringify(p.checklist ?? {}),
    p.entry, p.maxEntry, p.stop, p.stopReason, JSON.stringify(p.targets ?? []), p.qty, p.invalidation,
    p.cancelConditions, JSON.stringify(p.scenarios ?? {}), p.notes, p.positionId, p.createdAt || new Date().toISOString(),
    p.updatedAt || new Date().toISOString(),
  ];
}

const JSONB_COLS = new Set(["checklist", "targets", "scenarios", "stop_history", "exit_plan", "hold_card", "rule_flags", "tags", "data", "executions"]);
const TS_COLS = new Set(["created_at", "updated_at", "added_at"]);
const placeholders = (cols: readonly string[]) =>
  cols.map((c, i) => `$${i + 1}${JSONB_COLS.has(c) ? "::text::jsonb" : TS_COLS.has(c) ? "::timestamptz" : ""}`).join(", ");
export const upsertSql = (table: string, cols: readonly string[], key = "id") =>
  `INSERT INTO ${table} (${cols.join(", ")}) VALUES (${placeholders(cols)})
   ON CONFLICT (${key}) DO UPDATE SET ${cols.filter((c) => c !== key && c !== "created_at").map((c) => `${c} = EXCLUDED.${c}`).join(", ")}`;

export async function upsertPlan(p: Plan, q?: Queryable) {
  const db = q ?? (await getDb());
  await db.query(upsertSql("plans", PLAN_COLS), planValues({ ...p, updatedAt: q ? p.updatedAt : new Date().toISOString() }));
}

export async function deletePlan(id: string) {
  const db = await getDb();
  await db.query(`DELETE FROM plans WHERE id = $1`, [id]);
}

// ---------------------------------------------------------------------------
// Positions

function toPosition(r: Row): Position {
  return {
    id: str(r.id),
    accountId: acct(r.account_id),
    planId: r.plan_id == null ? null : str(r.plan_id),
    symbol: str(r.symbol),
    name: str(r.name),
    market: str(r.market) as Market,
    currency: str(r.currency),
    strategy: str(r.strategy),
    entryDate: str(r.entry_date),
    entryPrice: Number(r.entry_price),
    initialQty: Number(r.initial_qty),
    qty: Number(r.qty),
    initialStop: num(r.initial_stop),
    plannedStop: num(r.planned_stop),
    stop: num(r.stop),
    stopHistory: json<StopChange[]>(r.stop_history, []),
    targets: json<number[]>(r.targets, []),
    entryFees: Number(r.entry_fees ?? 0),
    entryReason: str(r.entry_reason),
    notes: str(r.notes),
    status: str(r.status) as "open" | "closed",
    exitPlan: normalizeExitPlan(json<unknown>(r.exit_plan, {})),
    holdCard: normalizeHoldCard(json<unknown>(r.hold_card, null)),
    brokerMode: isBrokerMode(r.broker_mode) ? r.broker_mode : null,
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
  };
}

const POSITION_COLS = [
  "id", "account_id", "plan_id", "symbol", "name", "market", "currency", "strategy", "entry_date", "entry_price", "initial_qty", "qty",
  "initial_stop", "planned_stop", "stop", "stop_history", "targets", "entry_fees", "entry_reason", "notes", "status",
  "exit_plan", "hold_card", "broker_mode", "created_at", "updated_at",
] as const;

function positionValues(p: Position): unknown[] {
  return [
    p.id, acct(p.accountId), p.planId, p.symbol, p.name, p.market, p.currency, p.strategy, p.entryDate, p.entryPrice, p.initialQty, p.qty,
    p.initialStop, p.plannedStop, p.stop, JSON.stringify(p.stopHistory ?? []), JSON.stringify(p.targets ?? []),
    p.entryFees ?? 0, p.entryReason, p.notes, p.status,
    JSON.stringify(normalizeExitPlan(p.exitPlan)), p.holdCard ? JSON.stringify(normalizeHoldCard(p.holdCard)) : null,
    p.brokerMode ?? null,
    p.createdAt || new Date().toISOString(),
    p.updatedAt || new Date().toISOString(),
  ];
}

export async function listPositions(status: "open" | "closed" | "all" = "open"): Promise<Position[]> {
  const db = await getDb();
  const rows =
    status === "all"
      ? await db.query(`SELECT * FROM positions ORDER BY entry_date DESC, created_at DESC`)
      : await db.query(`SELECT * FROM positions WHERE status = $1 ORDER BY entry_date DESC, created_at DESC`, [status]);
  return rows.map(toPosition);
}

export async function getPosition(id: string, q?: Queryable): Promise<Position | null> {
  const db = q ?? (await getDb());
  const rows = await db.query(`SELECT * FROM positions WHERE id = $1`, [id]);
  return rows[0] ? toPosition(rows[0]) : null;
}

export async function upsertPosition(p: Position, q?: Queryable) {
  const db = q ?? (await getDb());
  await db.query(upsertSql("positions", POSITION_COLS), positionValues({ ...p, updatedAt: q ? p.updatedAt : new Date().toISOString() }));
}

/** Creates a position from an executed plan and marks the plan executed, atomically. */
export async function createPositionFromPlan(p: Position, planId: string) {
  const db = await getDb();
  await db.transaction(async (tx) => {
    await upsertPosition(p, tx);
    await tx.query(`UPDATE plans SET status = 'executed', position_id = $2, updated_at = now() WHERE id = $1`, [planId, p.id]);
  });
}

export async function deletePosition(id: string) {
  const db = await getDb();
  await db.query(`DELETE FROM positions WHERE id = $1`, [id]);
}

export type CloseInput = {
  exitDate: string;
  exitPrice: number;
  qty: number;
  fees: number;
  exitType: string;
  exitReason: string;
};

/**
 * Closes all or part of a position and records the realized trade in the
 * journal. Entry fees are allocated pro rata to the closed quantity. R is
 * measured against the initial stop (1R = (entry − initial stop) × qty).
 */
export async function closePosition(id: string, c: CloseInput): Promise<Trade> {
  const db = await getDb();
  return db.transaction((tx) => closePositionTx(tx, id, c));
}

/** closePosition inside the caller's transaction (the broker sync applies fills and its progress together). */
export async function closePositionTx(tx: Queryable, id: string, c: CloseInput & { tags?: string[]; brokerMode?: Trade["brokerMode"] }): Promise<Trade> {
  {
    const p = await getPosition(id, tx);
    if (!p || p.status !== "open") throw new Error("열린 포지션이 아닙니다.");
    const qty = Math.min(c.qty, p.qty);
    if (!(qty > 0)) throw new Error("청산 수량이 올바르지 않습니다.");
    const entryFeeShare = p.initialQty > 0 ? (p.entryFees * qty) / p.initialQty : 0;
    const fees = c.fees + entryFeeShare;
    const gross = (c.exitPrice - p.entryPrice) * qty;
    const pnl = gross - fees;
    const riskMoney = p.initialStop != null && p.entryPrice > p.initialStop ? (p.entryPrice - p.initialStop) * qty : null;
    const plan = p.planId ? await getPlan(p.planId, tx) : null;
    const now = new Date().toISOString();
    const trade: Trade = {
      id: newId(),
      accountId: p.accountId,
      positionId: p.id,
      planId: p.planId,
      symbol: p.symbol,
      name: p.name,
      market: p.market,
      currency: p.currency,
      strategy: p.strategy,
      entryDate: p.entryDate,
      entryPrice: p.entryPrice,
      exitDate: c.exitDate,
      exitPrice: c.exitPrice,
      qty,
      fees,
      initialStop: p.initialStop,
      plannedRR: p.initialStop != null && p.targets[0] != null ? rewardRisk(plan?.entry ?? p.entryPrice, plan?.stop ?? p.initialStop, p.targets[0]) : null,
      realizedPnl: pnl,
      realizedR: riskMoney ? pnl / riskMoney : rMultiple(p.entryPrice, p.initialStop, c.exitPrice),
      stopWidened: wasStopWidened(p),
      entryReason: p.entryReason,
      exitReason: c.exitReason,
      exitType: c.exitType,
      ruleFlags: {},
      tags: c.tags ?? [],
      mistake: "",
      review: "",
      brokerMode: c.brokerMode ?? null,
      createdAt: now,
      updatedAt: now,
    };
    await upsertTrade(trade, tx);
    const remaining = p.qty - qty;
    await tx.query(`UPDATE positions SET qty = $2, status = $3, updated_at = now() WHERE id = $1`, [
      p.id,
      remaining,
      remaining > 1e-9 ? "open" : "closed",
    ]);
    return trade;
  }
}

// ---------------------------------------------------------------------------
// Trades (journal)

function toTrade(r: Row): Trade {
  return {
    id: str(r.id),
    accountId: acct(r.account_id),
    positionId: r.position_id == null ? null : str(r.position_id),
    planId: r.plan_id == null ? null : str(r.plan_id),
    symbol: str(r.symbol),
    name: str(r.name),
    market: str(r.market) as Market,
    currency: str(r.currency),
    strategy: str(r.strategy),
    entryDate: str(r.entry_date),
    entryPrice: Number(r.entry_price),
    exitDate: str(r.exit_date),
    exitPrice: Number(r.exit_price),
    qty: Number(r.qty),
    fees: Number(r.fees ?? 0),
    initialStop: num(r.initial_stop),
    plannedRR: num(r.planned_rr),
    realizedPnl: Number(r.realized_pnl),
    realizedR: num(r.realized_r),
    stopWidened: Boolean(r.stop_widened),
    entryReason: str(r.entry_reason),
    exitReason: str(r.exit_reason),
    exitType: str(r.exit_type),
    ruleFlags: json<RuleFlags>(r.rule_flags, {}),
    tags: json<string[]>(r.tags, []),
    mistake: str(r.mistake),
    review: str(r.review),
    brokerMode: isBrokerMode(r.broker_mode) ? r.broker_mode : null,
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
  };
}

const TRADE_COLS = [
  "id", "account_id", "position_id", "plan_id", "symbol", "name", "market", "currency", "strategy", "entry_date", "entry_price",
  "exit_date", "exit_price", "qty", "fees", "initial_stop", "planned_rr", "realized_pnl", "realized_r", "stop_widened",
  "entry_reason", "exit_reason", "exit_type", "rule_flags", "tags", "mistake", "review", "broker_mode", "created_at", "updated_at",
] as const;

function tradeValues(t: Trade): unknown[] {
  return [
    t.id, acct(t.accountId), t.positionId, t.planId, t.symbol, t.name, t.market, t.currency, t.strategy, t.entryDate, t.entryPrice,
    t.exitDate, t.exitPrice, t.qty, t.fees, t.initialStop, t.plannedRR, t.realizedPnl, t.realizedR, t.stopWidened,
    t.entryReason, t.exitReason, t.exitType, JSON.stringify(t.ruleFlags ?? {}), JSON.stringify(t.tags ?? []), t.mistake,
    t.review, t.brokerMode ?? null, t.createdAt || new Date().toISOString(), t.updatedAt || new Date().toISOString(),
  ];
}

export async function upsertTrade(t: Trade, q?: Queryable) {
  const db = q ?? (await getDb());
  await db.query(upsertSql("trades", TRADE_COLS), tradeValues(t));
}

export async function listTrades(account?: AccountId): Promise<Trade[]> {
  const db = await getDb();
  const rows = account
    ? await db.query(`SELECT * FROM trades WHERE account_id = $1 ORDER BY exit_date DESC, created_at DESC`, [account])
    : await db.query(`SELECT * FROM trades ORDER BY exit_date DESC, created_at DESC`);
  return rows.map(toTrade);
}

export async function getTrade(id: string): Promise<Trade | null> {
  const db = await getDb();
  const rows = await db.query(`SELECT * FROM trades WHERE id = $1`, [id]);
  return rows[0] ? toTrade(rows[0]) : null;
}

export async function deleteTrade(id: string) {
  const db = await getDb();
  await db.query(`DELETE FROM trades WHERE id = $1`, [id]);
}

// ---------------------------------------------------------------------------
// Watchlist

const toWatch = (r: Row): WatchItem => ({
  symbol: str(r.symbol),
  market: str(r.market) as Market,
  name: str(r.name),
  note: str(r.note),
  addedAt: iso(r.added_at),
});

export async function listWatch(): Promise<WatchItem[]> {
  const db = await getDb();
  return (await db.query(`SELECT * FROM watchlist ORDER BY added_at DESC`)).map(toWatch);
}

export async function upsertWatch(w: WatchItem, q?: Queryable) {
  const db = q ?? (await getDb());
  await db.query(
    `INSERT INTO watchlist (symbol, market, name, note, added_at) VALUES ($1, $2, $3, $4, $5::timestamptz)
     ON CONFLICT (symbol) DO UPDATE SET note = EXCLUDED.note, name = CASE WHEN EXCLUDED.name = '' THEN watchlist.name ELSE EXCLUDED.name END`,
    [w.symbol, w.market, w.name, w.note, w.addedAt || new Date().toISOString()],
  );
}

export async function removeWatch(symbol: string) {
  const db = await getDb();
  await db.query(`DELETE FROM watchlist WHERE symbol = $1`, [symbol]);
}

// ---------------------------------------------------------------------------
// Backup

export type Backup = {
  app: "stockdash";
  schemaVersion: number;
  exportedAt: string;
  settings: Settings;
  plans: Plan[];
  positions: Position[];
  trades: Trade[];
  watchlist: WatchItem[];
  /** Added in schema v3; missing in older backups. */
  irpProducts?: IrpProduct[];
  irpDcaPlans?: DcaPlan[];
  /** Added in schema v8: hand-entered ETF top 10 (the Naver data is refetched). */
  etfLookthrough?: { symbol: string; name: string; manual: ManualLookThrough }[];
  /** Added in schema v11: deposits/withdrawals/transfers and daily net worth (전업 전환 게이트). */
  cashFlows?: CashFlow[];
  equitySnapshots?: EquitySnapshot[];
};

export async function exportAll(): Promise<Backup> {
  const [settings, plans, positions, trades, watchlist, irpProducts, irpDcaPlans, lookthrough, cashFlows, equitySnapshots] = await Promise.all([
    getSettings(),
    listPlans(),
    listPositions("all"),
    listTrades(),
    listWatch(),
    listIrpProducts(),
    listDcaPlans(),
    listLookThrough(),
    listCashFlows(),
    listEquitySnapshots(),
  ]);
  return {
    app: "stockdash",
    schemaVersion: SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    settings,
    plans,
    positions,
    trades,
    watchlist,
    irpProducts,
    irpDcaPlans,
    etfLookthrough: lookthrough.flatMap((r) => (r.manual ? [{ symbol: r.symbol, name: r.name, manual: r.manual }] : [])),
    cashFlows,
    equitySnapshots,
  };
}

/**
 * Replaces all personal data with the backup, in one transaction. Backups from
 * before schema v3 have no accounts or IRP data: settings are migrated by
 * `mergeSettings`, rows without `accountId` go to the default account. IRP
 * products that are leveraged/inverse/futures-based are not imported.
 */
export async function importAll(b: Backup): Promise<{ irpSkipped: string[] }> {
  const db = await getDb();
  const irpSkipped: string[] = [];
  await db.transaction(async (tx) => {
    for (const t of ["plans", "positions", "trades", "watchlist", "settings", "irp_products", "irp_dca_plans", "etf_lookthrough", "cash_flows", "account_equity_snapshots"]) {
      await tx.query(`DELETE FROM ${t}`);
    }
    await saveSettings(b.settings, tx);
    for (const p of b.plans ?? []) await upsertPlan({ ...p, accountId: acct(p.accountId) }, tx);
    for (const p of b.positions ?? []) await upsertPosition({ ...p, accountId: acct(p.accountId) }, tx);
    for (const t of b.trades ?? []) await upsertTrade({ ...t, accountId: acct(t.accountId) }, tx);
    for (const w of b.watchlist ?? []) await upsertWatch(w, tx);
    for (const p of b.irpProducts ?? []) {
      if (blockedReason(p.name, "plain")) {
        irpSkipped.push(p.name);
        continue;
      }
      await upsertIrpProduct(p, tx);
    }
    for (const d of b.irpDcaPlans ?? []) await upsertDcaPlan(d, tx);
    for (const e of b.etfLookthrough ?? []) if (e?.symbol && e.manual) await saveManual(e.symbol, e.name ?? "", e.manual, tx);
    for (const f of b.cashFlows ?? []) await insertCashFlow(f, tx);
    await upsertEquitySnapshots(b.equitySnapshots ?? [], tx);
  });
  return { irpSkipped };
}
