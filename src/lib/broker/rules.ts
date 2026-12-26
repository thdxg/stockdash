// Kiwoom sync rules (outside the book: broker plumbing). Pure: no I/O, safe to
// import from the worker, server components and client components.
//
// What lives here:
// - BROKER_ASSUMED: sync timing, stale threshold, stop-limit ticks (all 가정값,
//   tagged BROKER_ASSUMPTIONS_VERSION; changing a number means a new version)
// - KST calendar helpers and the sync schedule (장중 N분 + 장 마감 후)
// - fill deltas: what part of a broker order is not yet applied (idempotent sync)
// - fee basis: the fill's own fee/tax, else an estimate from the settings (추정)
// - reconciliation: broker holdings vs the app's positions (경고)
// - sync health: last success vs when one was expected (멈춤 감지)
// - order drafts: an 실행 대기 plan → a copyable order, only if the risk budget
//   and account limits pass
//
// Nothing here changes chart-layer outputs (A–F, wait flags, decisions).

import { isCovered, isTradingDay, sessionHours } from "../calendar";
import type { AppliedBudget } from "../risk-budget/bundle";
import { budgetWarnings } from "../risk-budget/rules";
import type { BrokerMode, MarketCosts, Plan, Position, Settings } from "../portfolio-types";
import { ACCOUNT_LABEL } from "../portfolio-types";

export const BROKER_ASSUMPTIONS_VERSION = "연동 가정값 v2";

export const BROKER_ASSUMED = {
  /** Intraday sync interval during the KRX regular session, minutes (worker default; SYNC_INTERVAL_MIN overrides). */
  intervalMin: 10,
  /** KRX regular session, KST minutes from midnight. */
  sessionOpen: 9 * 60,
  sessionClose: 15 * 60 + 30,
  /** After-close syncs (KST): after the closing auction, and after 시간외 단일가 (16:00–18:00). */
  closeSyncs: [15 * 60 + 45, 18 * 60 + 15],
  /** During the session, no successful sync for this long = stalled. */
  staleIntradayMin: 30,
  /** After a scheduled close sync time, allow this long before calling it missed. */
  closeGraceMin: 30,
  /** Worker heartbeat older than this = worker not running. */
  heartbeatStaleMin: 5,
  /** 강한종목 외국인 5일 순매수 (v2): earliest KST time on the trade date, after the investor totals settle. */
  flowsAt: 18 * 60 + 20,
  /** At most this many stocks per run, one call each. */
  flowsMaxSymbols: 80,
  /** Stop the run after this many failures in a row (nothing more to gain from hammering). */
  flowsMaxFailures: 3,
  /** A run that could not finish is tried again after this long, at most flowsMaxRuns times per trade date. */
  flowsRetryMin: 30,
  flowsMaxRuns: 3,
  /** Stop-limit order: limit price this many ticks below the trigger (gap/slippage room). */
  stopLimitTicks: 5,
} as const;

// ---------------------------------------------------------------------------
// KST calendar (UTC+9, no DST)

const KST_MS = 9 * 3600_000;

export type KstParts = { ymd: string; minutes: number; weekday: number };

export function kst(d: Date): KstParts {
  const k = new Date(d.getTime() + KST_MS);
  const ymd = k.toISOString().slice(0, 10);
  return { ymd, minutes: k.getUTCHours() * 60 + k.getUTCMinutes(), weekday: k.getUTCDay() };
}

/** The UTC instant of a KST date (YYYY-MM-DD) and minute of day. */
export function kstInstant(ymd: string, minutes: number): Date {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 0, minutes) - KST_MS);
}

export const isWeekday = (weekday: number) => weekday >= 1 && weekday <= 5;

/** KRX trading day: the holiday calendar where it covers the year, else weekdays. */
export function isKrxDay(p: KstParts): boolean {
  return isCovered(p.ymd) ? isTradingDay("kr", p.ymd) : isWeekday(p.weekday);
}

/** KRX regular session (holiday calendar; 개장 지연·마감 연장 days shift the window by the same minutes). */
export function inSession(now: Date, a = BROKER_ASSUMED): boolean {
  const p = kst(now);
  if (!isKrxDay(p)) return false;
  const h = isCovered(p.ymd) ? sessionHours("kr", p.ymd) : null;
  const openShift = h ? h.open - 9 * 60 : 0;
  const closeShift = h ? h.close - (15 * 60 + 30) : 0;
  return p.minutes >= a.sessionOpen + openShift && p.minutes < a.sessionClose + closeShift;
}

export type SyncKind = "intraday" | "close" | "manual";
export const SYNC_KIND_KO: Record<SyncKind, string> = { intraday: "장중", close: "장 마감 후", manual: "수동" };

/**
 * Which sync is due now, if any. `lastRunAt` = last attempt (ok or not) of any kind,
 * `lastCloseAt` = last attempt of a close sync. KRX trading days only (holiday calendar).
 */
export function dueSync(
  now: Date,
  last: { lastRunAt: Date | null; lastCloseAt: Date | null; requestedAt?: Date | null },
  intervalMin: number = BROKER_ASSUMED.intervalMin,
  a = BROKER_ASSUMED,
): SyncKind | null {
  if (last.requestedAt && (!last.lastRunAt || last.requestedAt > last.lastRunAt)) return "manual";
  const p = kst(now);
  if (!isKrxDay(p)) return null;
  // A close sync whose time has passed today and that has not run since.
  for (const t of [...a.closeSyncs].reverse()) {
    if (p.minutes < t) continue;
    const at = kstInstant(p.ymd, t);
    if (!last.lastCloseAt || last.lastCloseAt < at) return "close";
    break; // the latest passed slot is done; earlier slots are superseded
  }
  if (inSession(now, a)) {
    if (!last.lastRunAt || now.getTime() - last.lastRunAt.getTime() >= intervalMin * 60_000) return "intraday";
  }
  return null;
}

/** Is the once-a-day foreign-flow lookup due for the latest recorded 강한종목 list? */
export function flowsDue(
  now: Date,
  s: { tradeDate: string | null; pending: number; runs: number; lastRunAt: Date | null },
  a = BROKER_ASSUMED,
): boolean {
  if (!s.tradeDate || s.pending === 0 || s.runs >= a.flowsMaxRuns) return false;
  if (now < kstInstant(s.tradeDate, a.flowsAt)) return false;
  return !s.lastRunAt || now.getTime() - s.lastRunAt.getTime() >= a.flowsRetryMin * 60_000;
}

// ---------------------------------------------------------------------------
// Numbers and prices

/** Kiwoom sends numbers as zero-padded strings, sometimes signed ("+0001234", "-000050", ""). */
export function knum(v: unknown): number | null {
  if (v == null) return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const s = String(v).trim().replace(/,/g, "");
  if (s === "" || s === "-" || s === "+") return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** Price fields carry a direction sign (+ up / − down vs the previous close): the price is the absolute value. */
export const kprice = (v: unknown): number | null => {
  const n = knum(v);
  return n == null ? null : Math.abs(n);
};

/** "A005930" / "005930" / "005930_NX" → "005930". */
export function codeOf(raw: string): string {
  const s = String(raw).trim().toUpperCase().replace(/_(NX|AL)$/, "");
  const m = s.match(/(\d{6}|[0-9A-Z]{6})$/);
  return m ? m[1] : s.replace(/^[AJQ]/, "");
}

/** App symbol ("005930.KS") → 6-digit KRX code. */
export const krCode = (symbol: string) => symbol.trim().toUpperCase().replace(/\.(KS|KQ)$/, "");

/** KRX tick size (KOSPI and KOSDAQ unified since 2023-01-25). */
export function krTick(price: number): number {
  if (price < 2_000) return 1;
  if (price < 5_000) return 5;
  if (price < 20_000) return 10;
  if (price < 50_000) return 50;
  if (price < 200_000) return 100;
  if (price < 500_000) return 500;
  return 1_000;
}

/** Round to a valid KRX price: down for a buy limit (never pay more than planned), down for a sell stop. */
export function krRoundDown(price: number): number {
  const t = krTick(price);
  return Math.floor(price / t + 1e-9) * t;
}

/** `n` ticks below a price (tick size taken at each step). */
export function krTicksBelow(price: number, n: number): number {
  let p = krRoundDown(price);
  for (let i = 0; i < n; i++) p = krRoundDown(p - krTick(p - 1));
  return p;
}

// ---------------------------------------------------------------------------
// Broker data (normalized, mode-independent)

export type BrokerHolding = {
  code: string;
  name: string;
  qty: number;
  sellableQty: number | null;
  avgPrice: number | null;
  lastPrice: number | null;
  evalAmount: number | null;
  pnl: number | null;
};

export type BrokerCash = {
  /** 예수금 */
  deposit: number | null;
  /** D+2 추정예수금 (cash after unsettled trades). */
  d2: number | null;
  /** 주문가능금액 */
  orderable: number | null;
};

export type BrokerKrSnapshot = {
  asOf: string;
  cash: BrokerCash;
  /** 추정예탁자산 (cash + holdings at market), else cash + evaluation. */
  equity: number | null;
  totalPurchase: number | null;
  totalEval: number | null;
  holdings: BrokerHolding[];
};

export type BrokerUsStatus = { status: "unsupported" | "ok" | "error"; message: string };

export type BrokerSnapshot = { mode: BrokerMode; kr: BrokerKrSnapshot | null; us: BrokerUsStatus };

/** One broker order with its cumulative fill (ka10076 reports per order, cumulative). */
export type BrokerFill = {
  orderNo: string;
  tradeDate: string; // YYYY-MM-DD (KST)
  code: string;
  name: string;
  side: "buy" | "sell";
  orderQty: number | null;
  orderPrice: number | null;
  filledQty: number;
  /** Average fill price of the cumulative quantity. */
  avgPrice: number;
  /** Cumulative commission and tax of the order as reported; null = not reported. */
  fee: number | null;
  tax: number | null;
  time: string;
  status: string;
};

/** What is already applied for an order (broker_orders). */
export type OrderProgress = { appliedQty: number; appliedValue: number; appliedFees: number };

export type FillDelta = {
  fill: BrokerFill;
  qty: number;
  /** Average price of the newly applied part: (cum value − applied value) ÷ Δqty. */
  price: number;
  fees: number;
  feeBasis: "체결" | "추정";
  feeDetail: string;
  /** Cumulative values after applying (to store as the new progress). */
  next: OrderProgress;
};

const r2 = (x: number) => Math.round(x * 100) / 100;

/** Fees of a fill part: reported cumulative fee+tax minus what was applied, else an estimate from settings. */
export function feesFor(
  fill: Pick<BrokerFill, "fee" | "tax" | "side">,
  value: number,
  cumValue: number,
  applied: OrderProgress,
  costs: MarketCosts,
): { fees: number; basis: "체결" | "추정"; detail: string; cumFees: number } {
  const reported = (fill.fee ?? 0) + (fill.tax ?? 0);
  if ((fill.fee != null || fill.tax != null) && reported > 0) {
    const fees = Math.max(0, reported - applied.appliedFees);
    return { fees: r2(fees), basis: "체결", detail: `체결 데이터: 수수료 ${fill.fee ?? 0} + 세금 ${fill.tax ?? 0}`, cumFees: reported };
  }
  const pct = costs.commissionPct + (fill.side === "sell" ? costs.sellTaxPct : 0);
  const fees = r2((value * pct) / 100);
  const cum = r2((cumValue * pct) / 100);
  return {
    fees,
    basis: "추정",
    detail: `체결 데이터에 수수료·세금 없음 → 설정값 추정 (수수료 ${costs.commissionPct}%${fill.side === "sell" ? ` + 매도세 ${costs.sellTaxPct}%` : ""}, 가정값)`,
    cumFees: cum,
  };
}

/** The not-yet-applied part of each order. A cumulative quantity that went down is reported, never applied. */
export function fillDeltas(
  fills: BrokerFill[],
  progress: Map<string, OrderProgress>,
  costs: MarketCosts,
): { deltas: FillDelta[]; anomalies: string[] } {
  const deltas: FillDelta[] = [];
  const anomalies: string[] = [];
  for (const f of fills) {
    if (!(f.filledQty > 0) || !(f.avgPrice > 0)) continue;
    const p = progress.get(`${f.tradeDate}:${f.orderNo}`) ?? { appliedQty: 0, appliedValue: 0, appliedFees: 0 };
    const dq = f.filledQty - p.appliedQty;
    if (dq < -1e-9) {
      anomalies.push(`주문 ${f.orderNo} ${f.name || f.code}: 누적 체결 수량이 줄었습니다 (적용 ${p.appliedQty} → 보고 ${f.filledQty}). 반영하지 않음.`);
      continue;
    }
    if (dq <= 1e-9) continue;
    const cumValue = f.avgPrice * f.filledQty;
    const value = Math.max(0, cumValue - p.appliedValue);
    const price = value / dq;
    const fee = feesFor(f, value, cumValue, p, costs);
    deltas.push({
      fill: f,
      qty: dq,
      price: r2(price),
      fees: fee.fees,
      feeBasis: fee.basis,
      feeDetail: fee.detail,
      next: { appliedQty: f.filledQty, appliedValue: cumValue, appliedFees: p.appliedFees + fee.fees },
    });
  }
  // Buys before sells within a sync, each in time order, so a same-day round trip opens before it closes.
  deltas.sort((a, b) => (a.fill.side === b.fill.side ? a.fill.time.localeCompare(b.fill.time) : a.fill.side === "buy" ? -1 : 1));
  return { deltas, anomalies };
}

// ---------------------------------------------------------------------------
// Reconciliation: broker holdings vs app positions (일반-시스템, KRW)

export type ReconcileKind = "unplannedHolding" | "qtyMismatch" | "appOnly" | "noStop" | "noPlan";

export const RECONCILE_KO: Record<ReconcileKind, string> = {
  unplannedHolding: "앱에 없는 보유",
  qtyMismatch: "수량 불일치",
  appOnly: "앱에만 있는 포지션",
  noStop: "손절가 미설정",
  noPlan: "계획 없는 매수",
};

export type ReconcileIssue = {
  kind: ReconcileKind;
  severity: "high" | "medium";
  code: string;
  name: string;
  positionIds: string[];
  text: string;
};

type PosLike = Pick<Position, "id" | "symbol" | "name" | "qty" | "stop" | "planId" | "status" | "accountId" | "market" | "brokerMode">;

/** Positions the sync in `mode` is responsible for: 일반-시스템 KR, open; mock touches only mock rows. */
export function syncedPositions<T extends PosLike>(positions: T[], mode: BrokerMode): T[] {
  return positions.filter(
    (p) =>
      p.status === "open" &&
      p.accountId === "general-system" &&
      p.market === "kr" &&
      (mode === "mock" ? p.brokerMode === "mock" : p.brokerMode !== "mock"),
  );
}

export function reconcile(holdings: BrokerHolding[], positions: PosLike[], mode: BrokerMode): ReconcileIssue[] {
  const mine = syncedPositions(positions, mode);
  const byCode = new Map<string, PosLike[]>();
  for (const p of mine) {
    const c = krCode(p.symbol);
    byCode.set(c, [...(byCode.get(c) ?? []), p]);
  }
  const out: ReconcileIssue[] = [];
  const seen = new Set<string>();
  for (const h of holdings) {
    if (!(h.qty > 0)) continue;
    seen.add(h.code);
    const ps = byCode.get(h.code) ?? [];
    const appQty = ps.reduce((a, p) => a + p.qty, 0);
    if (!ps.length) {
      out.push({
        kind: "unplannedHolding",
        severity: "high",
        code: h.code,
        name: h.name,
        positionIds: [],
        text: `${h.name || h.code} ${h.qty}주: 키움에는 보유, 앱에는 포지션 없음 (계획 없는 매수이거나 체결 반영 누락). 계획·손절가를 등록하세요.`,
      });
    } else if (Math.abs(appQty - h.qty) > 1e-9) {
      out.push({
        kind: "qtyMismatch",
        severity: "high",
        code: h.code,
        name: h.name,
        positionIds: ps.map((p) => p.id),
        text: `${h.name || h.code}: 키움 ${h.qty}주 ≠ 앱 ${appQty}주 (차이 ${h.qty - appQty > 0 ? "+" : ""}${h.qty - appQty}). 누락된 체결이나 수기 수정을 확인하세요.`,
      });
    }
  }
  for (const [code, ps] of byCode) {
    if (!seen.has(code))
      out.push({
        kind: "appOnly",
        severity: "medium",
        code,
        name: ps[0].name || ps[0].symbol,
        positionIds: ps.map((p) => p.id),
        text: `${ps[0].name || ps[0].symbol} ${ps.reduce((a, p) => a + p.qty, 0)}주: 앱에는 열린 포지션, 키움 잔고에는 없음 (매도 체결 누락 또는 다른 계좌).`,
      });
  }
  for (const p of mine) {
    if (p.stop == null)
      out.push({
        kind: "noStop",
        severity: "high",
        code: krCode(p.symbol),
        name: p.name || p.symbol,
        positionIds: [p.id],
        text: `${p.name || p.symbol}: 손절가 미설정. 매수 전에 정하는 것이 원칙입니다 (ch03). 포트폴리오에서 손절가를 입력하세요.`,
      });
    if (!p.planId)
      out.push({
        kind: "noPlan",
        severity: "medium",
        code: krCode(p.symbol),
        name: p.name || p.symbol,
        positionIds: [p.id],
        text: `${p.name || p.symbol}: 매매계획서 없이 체결된 포지션 (ch26). 복기 때 '계획 없이 매수'로 분류할지 판단하세요.`,
      });
  }
  const rank = { high: 0, medium: 1 } as const;
  return out.sort((a, b) => rank[a.severity] - rank[b.severity] || a.code.localeCompare(b.code));
}

// ---------------------------------------------------------------------------
// Sync health (멈춤 감지)

export type SyncHealthInput = {
  lastOkAt: Date | null;
  lastRunAt: Date | null;
  lastRunOk: boolean | null;
  heartbeatAt: Date | null;
};

export type SyncHealth = {
  status: "ok" | "stale" | "never" | "failing";
  /** When a successful sync was last expected by (the stale cut-off). */
  expectedBy: Date | null;
  reasons: string[];
};

/** The latest instant by which a successful sync should have happened. */
export function expectedSyncBy(now: Date, a = BROKER_ASSUMED): Date | null {
  const cands: Date[] = [];
  const p = kst(now);
  if (inSession(now, a) && p.minutes - a.sessionOpen >= a.staleIntradayMin) cands.push(new Date(now.getTime() - a.staleIntradayMin * 60_000));
  // Latest trading-day close-sync slot whose grace period has passed (look back up to 14 days: 설·추석 연휴).
  for (let back = 0; back < 14 && cands.length < 2; back++) {
    const day = kst(new Date(now.getTime() - back * 86_400_000));
    if (!isKrxDay(day)) continue;
    const slots = [...a.closeSyncs].reverse();
    const hit = slots.map((t) => kstInstant(day.ymd, t)).find((at) => at.getTime() + a.closeGraceMin * 60_000 <= now.getTime());
    if (hit) {
      cands.push(hit);
      break;
    }
  }
  return cands.length ? new Date(Math.max(...cands.map((d) => d.getTime()))) : null;
}

export function syncHealth(s: SyncHealthInput, now: Date, a = BROKER_ASSUMED): SyncHealth {
  const reasons: string[] = [];
  const fmt = (d: Date) => {
    const k = kst(d);
    return `${k.ymd} ${String(Math.floor(k.minutes / 60)).padStart(2, "0")}:${String(k.minutes % 60).padStart(2, "0")} KST`;
  };
  if (!s.lastRunAt && !s.lastOkAt) return { status: "never", expectedBy: null, reasons: ["동기화 기록이 없습니다. 워커가 아직 실행되지 않았습니다."] };
  const expectedBy = expectedSyncBy(now, a);
  let stale = false;
  if (expectedBy && (!s.lastOkAt || s.lastOkAt < expectedBy)) {
    stale = true;
    reasons.push(`마지막 성공 ${s.lastOkAt ? fmt(s.lastOkAt) : "없음"} — ${fmt(expectedBy)} 이후 성공한 동기화가 있어야 합니다 (가정값).`);
  }
  if (s.heartbeatAt && now.getTime() - s.heartbeatAt.getTime() > a.heartbeatStaleMin * 60_000) {
    reasons.push(`워커 응답 없음: 마지막 신호 ${fmt(s.heartbeatAt)} (${a.heartbeatStaleMin}분 초과, 가정값).`);
    stale = true;
  } else if (!s.heartbeatAt) {
    reasons.push("워커 신호(heartbeat) 기록 없음.");
  }
  if (s.lastRunOk === false) reasons.push("마지막 동기화가 실패했습니다. 실패 내역을 확인하세요.");
  const status = stale ? "stale" : s.lastRunOk === false ? "failing" : "ok";
  return { status, expectedBy, reasons };
}

// ---------------------------------------------------------------------------
// Order drafts (C): an 실행 대기 plan → a copyable order, only if every check passes

export type OrderDraft = {
  planId: string;
  symbol: string;
  code: string;
  name: string;
  side: "buy";
  qty: number;
  /** 지정가: the plan's entry rounded down to a valid tick. */
  limitPrice: number;
  maxEntry: number | null;
  stop: {
    trigger: number;
    limitPrice: number;
    ticks: number;
    text: string;
  };
  amount: number;
  plannedLoss: number;
  accountRiskPct: number;
  weightPct: number;
  /** Text to paste into the HTS/MTS memo, or to read while entering the order. */
  text: string;
  /** kt10000 (매수) and the stop as kt10001 스톱지정가 bodies — for reference; the worker does not send them. */
  payloads: { buy: Record<string, string>; stop: Record<string, string> };
  checks: string[];
};

export type DraftResult = { ok: true; draft: OrderDraft } | { ok: false; planId: string; symbol: string; name: string; reasons: string[] };

export function orderDraft(input: {
  plan: Plan;
  settings: Settings;
  budget: AppliedBudget | null;
  a?: typeof BROKER_ASSUMED;
}): DraftResult {
  const { plan, settings, budget } = input;
  const a = input.a ?? BROKER_ASSUMED;
  const reasons: string[] = [];
  const fail = () => ({ ok: false as const, planId: plan.id, symbol: plan.symbol, name: plan.name, reasons });
  if (plan.status !== "active") reasons.push("실행 대기 상태의 계획서만 주문 초안을 만듭니다.");
  if (plan.accountId !== "general-system") reasons.push(`${ACCOUNT_LABEL[plan.accountId]} 계좌 계획서: 키움 연동은 일반-시스템 계좌만 대상입니다.`);
  if (plan.market !== "kr") reasons.push("미국 주식: 키움 REST 해외주식 주문 TR이 확인되지 않아 초안을 만들지 않습니다.");
  if (plan.decision !== "buy") reasons.push("판단이 '매수 검토'가 아닙니다.");
  const entry = plan.entry, stop = plan.stop, qty = plan.qty;
  if (entry == null || !(entry > 0)) reasons.push("진입가가 없습니다.");
  if (stop == null || !(stop > 0)) reasons.push("손절가가 없습니다.");
  if (qty == null || !(qty > 0) || !Number.isInteger(qty)) reasons.push("수량이 없거나 정수가 아닙니다.");
  if (reasons.length || entry == null || stop == null || qty == null) return fail();
  if (!(stop < entry)) reasons.push("손절가가 진입가보다 낮아야 합니다.");

  const acct = settings.accounts["general-system"];
  const bal = acct.balances.KRW;
  const rules = acct.rules;
  const limit = krRoundDown(entry);
  if (plan.maxEntry != null && limit > plan.maxEntry) reasons.push(`지정가 ${limit}가 허용 최대 진입가 ${plan.maxEntry}를 넘습니다.`);
  const stopDist = ((limit - stop) / limit) * 100;
  if (stopDist > rules.maxStopDistancePct + 1e-9)
    reasons.push(`손절 거리 ${stopDist.toFixed(1)}% > 계좌 한도 ${rules.maxStopDistancePct}% (가정값).`);
  if (!(bal.equity > 0)) reasons.push("일반-시스템 원화 평가금액이 0입니다 (설정 또는 키움 동기화 필요).");

  const amount = limit * qty;
  const buyFee = (amount * settings.costs.kr.commissionPct) / 100;
  const plannedLoss = (limit - stop) * qty;
  if (bal.equity > 0) {
    const weight = (amount / bal.equity) * 100;
    if (weight > rules.maxPositionWeightPct + 1e-9) reasons.push(`비중 ${weight.toFixed(1)}% > 계좌 한도 ${rules.maxPositionWeightPct}% (가정값).`);
    const tradeRiskPct = (plannedLoss / bal.equity) * 100;
    if (tradeRiskPct > rules.riskPerTradePct + 1e-9) reasons.push(`거래당 위험 ${tradeRiskPct.toFixed(2)}% > 계좌 규칙 ${rules.riskPerTradePct}% (가정값).`);
  }
  if (amount + buyFee > bal.cash + 1e-9) reasons.push(`필요 금액 ${Math.round(amount + buyFee).toLocaleString()}원 > 주문 가능 현금 ${Math.round(bal.cash).toLocaleString()}원.`);

  if (!budget) reasons.push("위험 예산을 불러오지 못했습니다 (시장 국면 미확인): 검사를 통과한 것으로 보지 않습니다.");
  else if (bal.equity > 0) {
    const w = budgetWarnings({
      equity: bal.equity,
      plannedLoss,
      positionValue: amount,
      usage: budget.usage,
      limits: budget.limits,
      levelLabel: `${budget.index.label} ${budget.index.budget.label}`,
    });
    reasons.push(...w.map((x) => `위험 예산: ${x}`));
  }
  if (reasons.length) return fail();

  const trigger = krRoundDown(stop);
  const stopLimit = krTicksBelow(trigger, a.stopLimitTicks);
  const code = krCode(plan.symbol);
  const who = plan.name || plan.symbol;
  const stopText = `현재가 ≤ ${trigger.toLocaleString()}원이면 ${stopLimit.toLocaleString()}원 지정가로 ${qty}주 매도 (스톱지정가, 조건가 = 손절가, 주문가 = ${a.stopLimitTicks}틱 아래, 가정값). 갭 하락 시 체결가는 손절가보다 낮을 수 있습니다.`;
  const lines = [
    `[주문 초안 · 일반-시스템] ${who} (${code})`,
    `매수 ${qty}주 · 지정가 ${limit.toLocaleString()}원 · 금액 ${amount.toLocaleString()}원`,
    plan.maxEntry != null ? `허용 최대 진입가 ${plan.maxEntry.toLocaleString()}원: 넘으면 주문하지 않음` : "",
    `손절 예약: ${stopText}`,
    `1R(손절 시 손실) ${Math.round(plannedLoss).toLocaleString()}원 = 평가금액의 ${((plannedLoss / bal.equity) * 100).toFixed(2)}%`,
    plan.cancelConditions ? `취소 조건: ${plan.cancelConditions}` : "",
    `계획서 ${plan.id.slice(0, 8)} · ${BROKER_ASSUMPTIONS_VERSION}`,
  ].filter(Boolean);
  return {
    ok: true,
    draft: {
      planId: plan.id,
      symbol: plan.symbol,
      code,
      name: who,
      side: "buy",
      qty,
      limitPrice: limit,
      maxEntry: plan.maxEntry,
      stop: { trigger, limitPrice: stopLimit, ticks: a.stopLimitTicks, text: stopText },
      amount,
      plannedLoss,
      accountRiskPct: (plannedLoss / bal.equity) * 100,
      weightPct: (amount / bal.equity) * 100,
      text: lines.join("\n"),
      payloads: {
        buy: { dmst_stex_tp: "KRX", stk_cd: code, ord_qty: String(qty), ord_uv: String(limit), trde_tp: "0", cond_uv: "" },
        stop: { dmst_stex_tp: "KRX", stk_cd: code, ord_qty: String(qty), ord_uv: String(stopLimit), trde_tp: "28", cond_uv: String(trigger) },
      },
      checks: [
        `거래당 위험·열린 위험·총노출: 위험 예산 통과 (${budget!.index.label} ${budget!.index.budget.label}, ${budget!.limits.riskPerTradePct}%/${budget!.limits.maxOpenRiskPct}%/${budget!.limits.maxExposurePct}%)`,
        `비중 ${((amount / bal.equity) * 100).toFixed(1)}% ≤ ${rules.maxPositionWeightPct}% · 손절 거리 ${stopDist.toFixed(1)}% ≤ ${rules.maxStopDistancePct}%`,
        `현금 ${Math.round(bal.cash).toLocaleString()}원 ≥ 필요 ${Math.round(amount + buyFee).toLocaleString()}원`,
      ],
    },
  };
}
