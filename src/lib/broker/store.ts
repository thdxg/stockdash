// Database side of the Kiwoom sync (outside the book: broker plumbing).
//
// Used by the sync worker (worker/, on the fixed-IP server) and read by the web
// app's status page. Never stores app keys, secrets or tokens: only what the
// worker observed (mode, masked account, balances, fills) and what it applied.
//
// Idempotency: broker_orders keeps, per order, the cumulative quantity/value/fees
// already applied. A sync applies only the difference, inside one transaction
// together with the position/journal change, so a crash never applies a fill twice.

import { getDb, jsonbValue, type Queryable, type Row } from "../db/client";
import { DEFAULT_EXIT_PLAN } from "../exits/rules";
import {
  closePositionTx,
  getPlan,
  getPosition,
  getSettings,
  newId,
  saveSettings,
  upsertPlan,
  upsertPosition,
} from "../portfolio-store";
import { type BrokerMode, type Plan, type Position, BROKER_MODE_LABEL, isBrokerMode, mergeSettings } from "../portfolio-types";
import {
  type BrokerFill,
  type BrokerKrSnapshot,
  type BrokerSnapshot,
  type FillDelta,
  type OrderProgress,
  type SyncKind,
  fillDeltas,
  krCode,
  syncedPositions,
} from "./rules";

const str = (v: unknown) => (v == null ? "" : String(v));
const num = (v: unknown): number | null => (v == null ? null : Number(v));
const date = (v: unknown): Date | null => (v == null ? null : v instanceof Date ? v : new Date(String(v)));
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

// ---------------------------------------------------------------------------
// State (one row)

export type BrokerState = {
  mode: BrokerMode | null;
  accountMasked: string;
  workerHost: string;
  intervalMin: number | null;
  orderExecutionEnabled: boolean;
  heartbeatAt: Date | null;
  lastRunAt: Date | null;
  lastOkAt: Date | null;
  syncRequestedAt: Date | null;
  snapshot: BrokerSnapshot | null;
  savedBalance: { equity: number; cash: number } | null;
};

const EMPTY_STATE: BrokerState = {
  mode: null,
  accountMasked: "",
  workerHost: "",
  intervalMin: null,
  orderExecutionEnabled: false,
  heartbeatAt: null,
  lastRunAt: null,
  lastOkAt: null,
  syncRequestedAt: null,
  snapshot: null,
  savedBalance: null,
};

export async function getBrokerState(q?: Queryable): Promise<BrokerState> {
  const db = q ?? (await getDb());
  const r = (await db.query(`SELECT * FROM broker_state WHERE id = 1`))[0];
  if (!r) return EMPTY_STATE;
  return {
    mode: isBrokerMode(r.mode) ? r.mode : null,
    accountMasked: str(r.account_masked),
    workerHost: str(r.worker_host),
    intervalMin: num(r.interval_min),
    orderExecutionEnabled: Boolean(r.order_execution_enabled),
    heartbeatAt: date(r.heartbeat_at),
    lastRunAt: date(r.last_run_at),
    lastOkAt: date(r.last_ok_at),
    syncRequestedAt: date(r.sync_requested_at),
    snapshot: json<BrokerSnapshot | null>(r.snapshot, null),
    savedBalance: json<{ equity: number; cash: number } | null>(r.saved_balance, null),
  };
}

const ensureState = (q: Queryable) => q.query(`INSERT INTO broker_state (id) VALUES (1) ON CONFLICT (id) DO NOTHING`);

export async function workerHeartbeat(h: {
  mode: BrokerMode;
  accountMasked: string;
  host: string;
  intervalMin: number;
  orderExecutionEnabled: boolean;
}) {
  const db = await getDb();
  await ensureState(db);
  await db.query(
    `UPDATE broker_state SET mode = $1, account_masked = $2, worker_host = $3, interval_min = $4,
       order_execution_enabled = $5, heartbeat_at = now(), updated_at = now() WHERE id = 1`,
    [h.mode, h.accountMasked, h.host, h.intervalMin, h.orderExecutionEnabled],
  );
}

/** The status page's "지금 동기화" button: the worker picks it up on its next loop. */
export async function requestSync() {
  const db = await getDb();
  await ensureState(db);
  await db.query(`UPDATE broker_state SET sync_requested_at = now(), updated_at = now() WHERE id = 1`);
}

// ---------------------------------------------------------------------------
// Runs

export type RunStep = { step: string; ok: boolean; ms: number; detail?: string; error?: string };

export type BrokerRun = {
  id: string;
  mode: BrokerMode;
  kind: SyncKind | "check";
  startedAt: Date;
  finishedAt: Date | null;
  ok: boolean | null;
  error: string | null;
  steps: RunStep[];
  summary: Record<string, unknown>;
};

const toRun = (r: Row): BrokerRun => ({
  id: str(r.id),
  mode: isBrokerMode(r.mode) ? r.mode : "mock",
  kind: str(r.kind) as BrokerRun["kind"],
  startedAt: date(r.started_at)!,
  finishedAt: date(r.finished_at),
  ok: r.ok == null ? null : Boolean(r.ok),
  error: r.error == null ? null : str(r.error),
  steps: json<RunStep[]>(r.steps, []),
  summary: json<Record<string, unknown>>(r.summary, {}),
});

export async function startRun(mode: BrokerMode, kind: BrokerRun["kind"]): Promise<string> {
  const db = await getDb();
  const id = newId();
  await db.query(`INSERT INTO broker_runs (id, mode, kind, started_at) VALUES ($1, $2, $3, now())`, [id, mode, kind]);
  return id;
}

export async function finishRun(id: string, r: { ok: boolean; error?: string | null; steps: RunStep[]; summary: Record<string, unknown>; kind: BrokerRun["kind"] }) {
  const db = await getDb();
  await db.query(
    `UPDATE broker_runs SET finished_at = now(), ok = $2, error = $3, steps = $4::text::jsonb, summary = $5::text::jsonb WHERE id = $1`,
    [id, r.ok, r.error ?? null, JSON.stringify(r.steps), JSON.stringify(r.summary)],
  );
  if (r.kind === "check") return;
  await ensureState(db);
  await db.query(
    `UPDATE broker_state SET last_run_at = now(), last_ok_at = CASE WHEN $1 THEN now() ELSE last_ok_at END, updated_at = now() WHERE id = 1`,
    [r.ok],
  );
}

export async function listRuns(limit = 30, onlyFailed = false): Promise<BrokerRun[]> {
  const db = await getDb();
  const rows = await db.query(
    `SELECT * FROM broker_runs ${onlyFailed ? "WHERE ok = false" : ""} ORDER BY started_at DESC LIMIT $1`,
    [limit],
  );
  return rows.map(toRun);
}

/** Last attempt of a close sync (for the schedule). */
export async function lastRunOfKind(kind: SyncKind): Promise<Date | null> {
  const db = await getDb();
  const r = await db.query<{ t: unknown }>(`SELECT max(started_at) AS t FROM broker_runs WHERE kind = $1`, [kind]);
  return date(r[0]?.t);
}

// ---------------------------------------------------------------------------
// Snapshot and balance

/**
 * Stores the snapshot and writes the KRW balance into the 일반-시스템 account
 * (equity = 추정예탁자산, cash = D+2 추정예수금). In mock mode the balance the
 * owner had before is saved first, so "모의 데이터 정리" can restore it.
 */
export async function saveSnapshot(s: BrokerSnapshot): Promise<{ balanceApplied: boolean; equity: number | null; cash: number | null }> {
  const db = await getDb();
  return db.transaction(async (tx) => {
    await ensureState(tx);
    const state = await getBrokerState(tx);
    await tx.query(`UPDATE broker_state SET snapshot = $1::text::jsonb, mode = $2, updated_at = now() WHERE id = 1`, [JSON.stringify(s), s.mode]);
    const kr = s.kr;
    const cash = kr ? (kr.cash.d2 ?? kr.cash.deposit) : null;
    const equity = kr ? (kr.equity ?? (cash != null && kr.totalEval != null ? cash + kr.totalEval : null)) : null;
    if (!kr || cash == null || equity == null) return { balanceApplied: false, equity, cash };
    const rows = await tx.query<{ data: unknown }>(`SELECT data FROM settings WHERE id = 1`);
    const settings = mergeSettings(json(rows[0]?.data, {}));
    const cur = settings.accounts["general-system"].balances.KRW;
    if (s.mode === "mock" && !state.savedBalance)
      await tx.query(`UPDATE broker_state SET saved_balance = $1::text::jsonb WHERE id = 1`, [JSON.stringify(cur)]);
    settings.accounts["general-system"].balances.KRW = { equity, cash };
    await saveSettings(settings, tx);
    return { balanceApplied: true, equity, cash };
  });
}

// ---------------------------------------------------------------------------
// KRX code → app symbol (.KS / .KQ)

export async function resolveKrSymbols(codes: string[], q?: Queryable): Promise<Map<string, { symbol: string; guessed: boolean }>> {
  const db = q ?? (await getDb());
  const out = new Map<string, { symbol: string; guessed: boolean }>();
  const want = [...new Set(codes)];
  if (!want.length) return out;
  const like = want.flatMap((c) => [`${c}.KS`, `${c}.KQ`]);
  const sources = [
    `SELECT symbol FROM universe_members WHERE market = 'kr' AND symbol = ANY($1)`,
    `SELECT symbol FROM price_symbols WHERE symbol = ANY($1)`,
    `SELECT symbol FROM positions WHERE symbol = ANY($1)`,
    `SELECT symbol FROM plans WHERE symbol = ANY($1)`,
  ];
  for (const sql of sources) {
    const rows = await db.query<{ symbol: string }>(sql, [like]).catch(() => []);
    for (const r of rows) {
      const c = krCode(r.symbol);
      if (!out.has(c)) out.set(c, { symbol: r.symbol, guessed: false });
    }
  }
  // The committed universe fallback (data/universe/kr.json), for a database without universe rows yet.
  if (want.some((c) => !out.has(c))) {
    try {
      const fs = await import("node:fs/promises");
      const path = await import("node:path");
      const rows = JSON.parse(await fs.readFile(path.join(process.cwd(), "data", "universe", "kr.json"), "utf8")) as { symbol: string }[];
      for (const r of rows) {
        const c = krCode(r.symbol);
        if (want.includes(c) && !out.has(c)) out.set(c, { symbol: r.symbol, guessed: false });
      }
    } catch {
      // no file: fall through to the .KS guess
    }
  }
  for (const c of want) if (!out.has(c)) out.set(c, { symbol: `${c}.KS`, guessed: true });
  return out;
}

// ---------------------------------------------------------------------------
// Orders (applied fills)

export type BrokerOrderRow = {
  mode: BrokerMode;
  tradeDate: string;
  orderNo: string;
  code: string;
  name: string;
  side: "buy" | "sell";
  orderQty: number | null;
  orderPrice: number | null;
  filledQty: number;
  avgPrice: number | null;
  appliedQty: number;
  appliedValue: number;
  appliedFees: number;
  feeBasis: string | null;
  planId: string | null;
  createdPositionId: string | null;
  positionIds: string[];
  tradeIds: string[];
  notes: string[];
  updatedAt: Date | null;
};

const toOrder = (r: Row): BrokerOrderRow => ({
  mode: isBrokerMode(r.mode) ? r.mode : "mock",
  tradeDate: str(r.trade_date),
  orderNo: str(r.order_no),
  code: str(r.code),
  name: str(r.name),
  side: str(r.side) as "buy" | "sell",
  orderQty: num(r.order_qty),
  orderPrice: num(r.order_price),
  filledQty: Number(r.filled_qty ?? 0),
  avgPrice: num(r.avg_price),
  appliedQty: Number(r.applied_qty ?? 0),
  appliedValue: Number(r.applied_value ?? 0),
  appliedFees: Number(r.applied_fees ?? 0),
  feeBasis: r.fee_basis == null ? null : str(r.fee_basis),
  planId: r.plan_id == null ? null : str(r.plan_id),
  createdPositionId: r.created_position_id == null ? null : str(r.created_position_id),
  positionIds: json<string[]>(r.position_ids, []),
  tradeIds: json<string[]>(r.trade_ids, []),
  notes: json<string[]>(r.notes, []),
  updatedAt: date(r.updated_at),
});

export async function listBrokerOrders(limit = 50, mode?: BrokerMode): Promise<BrokerOrderRow[]> {
  const db = await getDb();
  const rows = mode
    ? await db.query(`SELECT * FROM broker_orders WHERE mode = $2 ORDER BY trade_date DESC, updated_at DESC LIMIT $1`, [limit, mode])
    : await db.query(`SELECT * FROM broker_orders ORDER BY trade_date DESC, updated_at DESC LIMIT $1`, [limit]);
  return rows.map(toOrder);
}

async function getOrder(q: Queryable, mode: BrokerMode, tradeDate: string, orderNo: string): Promise<BrokerOrderRow | null> {
  const r = await q.query(`SELECT * FROM broker_orders WHERE mode = $1 AND trade_date = $2 AND order_no = $3 FOR UPDATE`, [mode, tradeDate, orderNo]);
  return r[0] ? toOrder(r[0]) : null;
}

async function saveOrder(q: Queryable, o: BrokerOrderRow, raw: unknown) {
  await q.query(
    `INSERT INTO broker_orders (mode, trade_date, order_no, code, name, side, order_qty, order_price, filled_qty, avg_price,
       applied_qty, applied_value, applied_fees, fee_basis, plan_id, created_position_id, position_ids, trade_ids, notes, raw, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17::text::jsonb,$18::text::jsonb,$19::text::jsonb,$20::text::jsonb, now())
     ON CONFLICT (mode, trade_date, order_no) DO UPDATE SET name = EXCLUDED.name, order_qty = EXCLUDED.order_qty,
       order_price = EXCLUDED.order_price, filled_qty = EXCLUDED.filled_qty, avg_price = EXCLUDED.avg_price,
       applied_qty = EXCLUDED.applied_qty, applied_value = EXCLUDED.applied_value, applied_fees = EXCLUDED.applied_fees,
       fee_basis = EXCLUDED.fee_basis, plan_id = EXCLUDED.plan_id, created_position_id = EXCLUDED.created_position_id,
       position_ids = EXCLUDED.position_ids, trade_ids = EXCLUDED.trade_ids, notes = EXCLUDED.notes, raw = EXCLUDED.raw, updated_at = now()`,
    [
      o.mode, o.tradeDate, o.orderNo, o.code, o.name, o.side, o.orderQty, o.orderPrice, o.filledQty, o.avgPrice,
      o.appliedQty, o.appliedValue, o.appliedFees, o.feeBasis, o.planId, o.createdPositionId,
      JSON.stringify(o.positionIds), JSON.stringify(o.tradeIds), JSON.stringify(o.notes), JSON.stringify(raw ?? null),
    ],
  );
}

async function loadProgress(mode: BrokerMode, fills: BrokerFill[]): Promise<Map<string, OrderProgress>> {
  const db = await getDb();
  const dates = [...new Set(fills.map((f) => f.tradeDate))];
  const out = new Map<string, OrderProgress>();
  if (!dates.length) return out;
  const rows = await db.query(`SELECT * FROM broker_orders WHERE mode = $1 AND trade_date = ANY($2)`, [mode, dates]);
  for (const r of rows.map(toOrder))
    out.set(`${r.tradeDate}:${r.orderNo}`, { appliedQty: r.appliedQty, appliedValue: r.appliedValue, appliedFees: r.appliedFees });
  return out;
}

export type ApplySummary = {
  orders: number;
  applied: number;
  positionsCreated: number;
  positionsAdded: number;
  plansExecuted: number;
  tradesRecorded: number;
  feeEstimated: number;
  notes: string[];
};

const TAG = "키움 자동";

/** Positions the sync may change for one code, oldest first. */
async function openSynced(q: Queryable, mode: BrokerMode, code: string): Promise<Position[]> {
  const rows = await q.query(`SELECT id FROM positions WHERE status = 'open' AND account_id = 'general-system' AND market = 'kr' AND (symbol = $1 OR symbol = $2)`, [
    `${code}.KS`,
    `${code}.KQ`,
  ]);
  const ps = (await Promise.all(rows.map((r) => getPosition(str(r.id), q)))).filter((p): p is Position => !!p);
  return syncedPositions(ps, mode).sort((a, b) => (a.entryDate + a.createdAt).localeCompare(b.entryDate + b.createdAt));
}

async function activePlanFor(q: Queryable, code: string): Promise<Plan | null> {
  const rows = await q.query(
    `SELECT id FROM plans WHERE status = 'active' AND account_id = 'general-system' AND market = 'kr' AND (symbol = $1 OR symbol = $2)
     ORDER BY updated_at DESC LIMIT 1`,
    [`${code}.KS`, `${code}.KQ`],
  );
  return rows[0] ? getPlan(str(rows[0].id), q) : null;
}

function newPosition(mode: BrokerMode, d: FillDelta, symbol: string, plan: Plan | null, note: string): Position {
  const now = new Date().toISOString();
  return {
    id: newId(),
    accountId: "general-system",
    planId: plan?.id ?? null,
    symbol,
    name: d.fill.name || plan?.name || symbol,
    market: "kr",
    currency: "KRW",
    strategy: plan?.strategy ?? "",
    entryDate: d.fill.tradeDate,
    entryPrice: d.price,
    initialQty: d.qty,
    qty: d.qty,
    initialStop: plan?.stop ?? null,
    plannedStop: plan?.stop ?? null,
    stop: plan?.stop ?? null,
    stopHistory: [],
    targets: plan?.targets ?? [],
    entryFees: d.fees,
    // 사유는 사용자가 채운다: 계획서의 사유가 있으면 그대로 두고, 없으면 비워 둔다.
    entryReason: "",
    notes: note,
    status: "open",
    exitPlan: DEFAULT_EXIT_PLAN,
    holdCard: null,
    brokerMode: mode,
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * Applies the not-yet-applied part of each broker order to positions and the
 * journal (일반-시스템, KRW):
 * - buy:  existing position of the same order → add; else an 실행 대기 plan for the code → position from
 *         the plan (stop, targets) and the plan becomes 체결됨; else an open synced position → add (추가 매수);
 *         else a new position without plan and stop (warned by the reconciliation).
 * - sell: closes synced positions of the code oldest first (partial closes allowed); each close is a journal
 *         row tagged 키움 자동 with the reason and review left empty for the owner. A sell larger than the app's
 *         positions is noted, never invented.
 */
export async function applyFills(mode: BrokerMode, fills: BrokerFill[]): Promise<ApplySummary> {
  const settings = await getSettings();
  const progress = await loadProgress(mode, fills);
  const { deltas, anomalies } = fillDeltas(fills, progress, settings.costs.kr);
  const symbols = await resolveKrSymbols(deltas.map((d) => d.fill.code));
  const sum: ApplySummary = { orders: fills.length, applied: 0, positionsCreated: 0, positionsAdded: 0, plansExecuted: 0, tradesRecorded: 0, feeEstimated: 0, notes: [...anomalies] };
  const db = await getDb();
  const modeKo = BROKER_MODE_LABEL[mode];

  for (const d of deltas) {
    const f = d.fill;
    await db.transaction(async (tx) => {
      const prev = await getOrder(tx, mode, f.tradeDate, f.orderNo);
      // Re-check inside the transaction: another run may have applied it meanwhile.
      if (prev && prev.appliedQty >= f.filledQty - 1e-9) return;
      const order: BrokerOrderRow = prev ?? {
        mode, tradeDate: f.tradeDate, orderNo: f.orderNo, code: f.code, name: f.name, side: f.side,
        orderQty: f.orderQty, orderPrice: f.orderPrice, filledQty: 0, avgPrice: null, appliedQty: 0, appliedValue: 0, appliedFees: 0,
        feeBasis: null, planId: null, createdPositionId: null, positionIds: [], tradeIds: [], notes: [], updatedAt: null,
      };
      const sym = symbols.get(f.code) ?? { symbol: `${f.code}.KS`, guessed: true };
      const notes: string[] = [];
      if (sym.guessed) notes.push(`${f.code}: 시장 구분을 찾지 못해 ${sym.symbol}로 기록 (코스닥이면 수정 필요)`);
      const stamp = `키움 ${modeKo} 주문 ${f.orderNo} ${f.tradeDate} ${f.time}`;

      if (f.side === "buy") {
        let target: Position | null = null;
        for (const id of order.positionIds) {
          const p = await getPosition(id, tx);
          if (p && p.status === "open") target = p;
        }
        let plan: Plan | null = null;
        if (!target) {
          plan = await activePlanFor(tx, f.code);
          if (!plan) target = (await openSynced(tx, mode, f.code)).at(-1) ?? null;
        }
        if (target) {
          const qty = target.qty + d.qty;
          const entryPrice = (target.entryPrice * target.qty + d.price * d.qty) / qty;
          const same = order.positionIds.includes(target.id);
          await upsertPosition(
            {
              ...target,
              qty,
              initialQty: target.initialQty + d.qty,
              entryPrice: Math.round(entryPrice * 100) / 100,
              entryFees: target.entryFees + d.fees,
              notes: [target.notes, `${same ? "추가 체결" : "추가 매수"} ${d.qty}주 @${d.price} (${stamp})`].filter(Boolean).join("\n"),
              updatedAt: new Date().toISOString(),
            },
            tx,
          );
          if (!same) {
            order.positionIds.push(target.id);
            sum.positionsAdded++;
            notes.push(`기존 포지션에 추가 매수: 평균 진입가 ${Math.round(entryPrice * 100) / 100}로 변경, 초기 손절가는 그대로 (R 기준 재확인 필요)`);
          }
        } else {
          const note = plan
            ? `${stamp}로 계획서에서 생성${plan.qty != null && plan.qty !== d.qty ? ` (계획 수량 ${plan.qty}주, 이번 체결 ${d.qty}주)` : ""}`
            : `${stamp}로 자동 생성 — 계획서 없음, 손절가 미설정`;
          const p = newPosition(mode, d, plan?.symbol ?? sym.symbol, plan, note);
          await upsertPosition(p, tx);
          if (plan) {
            await upsertPlan({ ...plan, status: "executed", positionId: p.id, updatedAt: new Date().toISOString() }, tx);
            order.planId = plan.id;
            sum.plansExecuted++;
          }
          order.createdPositionId = p.id;
          order.positionIds.push(p.id);
          sum.positionsCreated++;
        }
      } else {
        let left = d.qty;
        const ps = await openSynced(tx, mode, f.code);
        for (const p of ps) {
          if (left <= 1e-9) break;
          const q = Math.min(left, p.qty);
          const t = await closePositionTx(tx, p.id, {
            exitDate: f.tradeDate,
            exitPrice: d.price,
            qty: q,
            fees: Math.round(((d.fees * q) / d.qty) * 100) / 100,
            exitType: "",
            exitReason: "",
            tags: [TAG, ...(mode === "mock" ? ["모의"] : []), ...(d.feeBasis === "추정" ? ["비용 추정"] : [])],
            brokerMode: mode,
          });
          order.tradeIds.push(t.id);
          if (!order.positionIds.includes(p.id)) order.positionIds.push(p.id);
          left -= q;
          sum.tradesRecorded++;
        }
        if (left > 1e-9) notes.push(`매도 ${left}주는 앱의 열린 포지션보다 많아 일지에 기록하지 못했습니다 (앱에 없는 보유를 판 경우).`);
      }

      if (d.feeBasis === "추정") sum.feeEstimated++;
      notes.push(`${d.qty}주 @${d.price} 반영, 비용 ${d.fees}원 (${d.feeBasis}: ${d.feeDetail})`);
      await saveOrder(
        tx,
        {
          ...order,
          name: f.name || order.name,
          orderQty: f.orderQty,
          orderPrice: f.orderPrice,
          filledQty: f.filledQty,
          avgPrice: f.avgPrice,
          appliedQty: d.next.appliedQty,
          appliedValue: d.next.appliedValue,
          appliedFees: d.next.appliedFees,
          feeBasis: d.feeBasis,
          notes: [...order.notes, ...notes],
        },
        f,
      );
      sum.applied++;
      sum.notes.push(...notes.filter((n) => !n.includes("반영, 비용")).map((n) => `${f.name || f.code}: ${n}`));
    });
  }
  return sum;
}

// ---------------------------------------------------------------------------
// Mock data (모의 데이터): count and cleanup

export async function mockArtifacts(q?: Queryable): Promise<{ orders: number; positions: number; trades: number }> {
  const db = q ?? (await getDb());
  const c = async (sql: string) => Number((await db.query<{ n: unknown }>(sql))[0]?.n ?? 0);
  const [orders, positions, trades] = await Promise.all([
    c(`SELECT count(*) AS n FROM broker_orders WHERE mode = 'mock'`),
    c(`SELECT count(*) AS n FROM positions WHERE broker_mode = 'mock'`),
    c(`SELECT count(*) AS n FROM trades WHERE broker_mode = 'mock'`),
  ]);
  return { orders, positions, trades };
}

/**
 * Removes what the mock sync created: its positions and journal rows, its order
 * progress; plans it marked 체결됨 go back to 실행 대기; the 일반-시스템 KRW
 * balance from before the first mock sync is restored. Hand-entered data is untouched.
 */
export async function cleanupMock(): Promise<{ positions: number; trades: number; orders: number; plans: number; balanceRestored: boolean }> {
  const db = await getDb();
  return db.transaction(async (tx) => {
    const before = await mockArtifacts(tx);
    const planRows = await tx.query<{ plan_id: string }>(`SELECT DISTINCT plan_id FROM broker_orders WHERE mode = 'mock' AND plan_id IS NOT NULL`);
    let plans = 0;
    for (const { plan_id } of planRows) {
      const p = await getPlan(plan_id, tx);
      if (p && p.status === "executed") {
        await upsertPlan({ ...p, status: "active", positionId: null, updatedAt: new Date().toISOString() }, tx);
        plans++;
      }
    }
    await tx.query(`DELETE FROM trades WHERE broker_mode = 'mock'`);
    await tx.query(`DELETE FROM positions WHERE broker_mode = 'mock'`);
    await tx.query(`DELETE FROM broker_orders WHERE mode = 'mock'`);
    const state = await getBrokerState(tx);
    let balanceRestored = false;
    if (state.savedBalance) {
      const rows = await tx.query<{ data: unknown }>(`SELECT data FROM settings WHERE id = 1`);
        const s = mergeSettings(json(rows[0]?.data, {}));
      s.accounts["general-system"].balances.KRW = state.savedBalance;
      await saveSettings(s, tx);
      balanceRestored = true;
    }
    await tx.query(
      `UPDATE broker_state SET saved_balance = NULL, snapshot = CASE WHEN ${jsonbValue("snapshot")}->>'mode' = 'mock' THEN NULL ELSE snapshot END, updated_at = now() WHERE id = 1`,
    );
    return { ...before, plans, balanceRestored };
  });
}

/** The last broker snapshot's KR part (its mode is `state.snapshot.mode`). */
export function krSnapshotFor(state: BrokerState): BrokerKrSnapshot | null {
  return state.snapshot?.kr ?? null;
}
