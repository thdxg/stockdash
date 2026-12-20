// Derived numbers for open positions and account-level risk (ch03, ch27, ch28).
// Pure: takes stored positions, quotes and settings; returns display rows.

import { openRisk, rMultiple, riskFromPrice } from "./risk";
import { type AccountId, type Market, type Position, type Settings, balanceOf, wasStopWidened } from "./portfolio-types";

export type PositionView = {
  p: Position;
  price: number | null;
  priceTime: number | null;
  atr: number | null;
  value: number | null;
  unrealized: number | null;
  unrealizedPct: number | null;
  r: number | null;
  /** (price − stop) / price, % */
  distToStopPct: number | null;
  /** (entry − stop) × qty: planned risk still open (0 once the stop is at/above entry). */
  openRisk: number | null;
  openRiskPct: number | null;
  /** (price − stop) × qty: what a gap-free exit at the stop would give back from here. */
  giveBack: number | null;
  weightPct: number | null;
  status: { label: string; tone: "danger" | "warn" | "ok" | "info" };
  warnings: string[];
};

export function viewPosition(p: Position, q: { price: number; marketTime: number; atr: number | null } | undefined, s: Settings): PositionView {
  const equity = balanceOf(s, p.accountId, p.market).equity;
  const rules = s.accounts[p.accountId].rules;
  const price = q?.price ?? null;
  const warnings: string[] = [];
  const value = price != null ? price * p.qty : null;
  const unrealized = price != null ? (price - p.entryPrice) * p.qty : null;
  const oRisk = openRisk(p.entryPrice, p.stop, p.qty);
  const giveBack = price != null ? riskFromPrice(price, p.stop, p.qty) : null;
  const distToStopPct = price != null && p.stop != null ? ((price - p.stop) / price) * 100 : null;
  const weightPct = value != null && equity > 0 ? (value / equity) * 100 : null;

  if (p.stop == null) warnings.push("손절가 없음 — 무효화 조건이 없는 보유는 위험 예산 밖입니다.");
  if (wasStopWidened(p)) warnings.push("손절선이 계획·최초보다 낮아졌습니다 (위험 확대). 근거와 수량 재계산을 확인하세요.");
  if (weightPct != null && weightPct > rules.maxPositionWeightPct) {
    warnings.push(`비중 ${weightPct.toFixed(1)}% > 한도 ${rules.maxPositionWeightPct}% (가정값)`);
  }
  if (!p.planId) warnings.push("매매계획서 없이 진입한 포지션");

  let status: PositionView["status"] = { label: "유지", tone: "ok" };
  if (price == null) status = { label: "시세 없음", tone: "info" };
  else if (p.stop == null) status = { label: "손절 미설정", tone: "danger" };
  else if (price <= p.stop) status = { label: "현재가 ≤ 손절가 (종가 확인)", tone: "danger" };
  else if (q?.atr && price - p.stop < q.atr) status = { label: "손절가 근접 (<1 ATR)", tone: "warn" };
  else if (p.targets[0] != null && price >= p.targets[0]) status = { label: "목표 구간", tone: "info" };

  return {
    p,
    price,
    priceTime: q?.marketTime ?? null,
    atr: q?.atr ?? null,
    value,
    unrealized,
    unrealizedPct: price != null ? ((price - p.entryPrice) / p.entryPrice) * 100 : null,
    r: price != null ? rMultiple(p.entryPrice, p.initialStop, price) : null,
    distToStopPct,
    openRisk: oRisk,
    openRiskPct: oRisk != null && equity > 0 ? (oRisk / equity) * 100 : null,
    giveBack,
    weightPct,
    status,
    warnings,
  };
}

export type AccountSummary = {
  account: AccountId;
  market: Market;
  currency: string;
  equity: number;
  cash: number;
  positions: number;
  invested: number;
  unrealized: number;
  openRisk: number;
  openRiskPct: number | null;
  maxOpenRiskPct: number;
  /** Positions without a stop make the total risk unknown. */
  unknownRisk: number;
  overLimit: boolean;
};

/** One account in one currency (e.g. 일반-시스템 KRW): risk limits are applied per account and currency. */
export function summarize(account: AccountId, market: Market, currency: string, rows: PositionView[], s: Settings): AccountSummary {
  const mine = rows.filter((r) => r.p.accountId === account && r.p.market === market);
  const bal = balanceOf(s, account, market);
  const equity = bal.equity;
  const maxOpen = s.accounts[account].rules.maxOpenRiskPct;
  const openR = mine.reduce((a, r) => a + (r.openRisk ?? 0), 0);
  const pct = equity > 0 ? (openR / equity) * 100 : null;
  return {
    account,
    market,
    currency,
    equity,
    cash: bal.cash,
    positions: mine.length,
    invested: mine.reduce((a, r) => a + (r.value ?? r.p.entryPrice * r.p.qty), 0),
    unrealized: mine.reduce((a, r) => a + (r.unrealized ?? 0), 0),
    openRisk: openR,
    openRiskPct: pct,
    maxOpenRiskPct: maxOpen,
    unknownRisk: mine.filter((r) => r.openRisk == null).length,
    overLimit: pct != null && pct > maxOpen,
  };
}
