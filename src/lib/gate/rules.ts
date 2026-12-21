// 전업 전환 게이트 (outside the book). Pure: profit and return net of cash flows, the
// system account's conditions (trades, expectancy after costs, flow-adjusted drawdown,
// rule compliance) and the capital stages. Thresholds come from GateSettings (가정값,
// GATE_ASSUMPTIONS_VERSION). Nothing here changes a chart decision; "증액 검토 가능" is a
// label only, the owner changes the stage by hand.

import { GATE_ASSUMPTIONS_VERSION, type GateAccount, type GateSettings } from "./settings";

export const GATE_ACCOUNTS: GateAccount[] = ["irp", "general-long", "general-system"];

// ---------------------------------------------------------------- cash flows

export type CashFlowKind = "deposit" | "withdrawal" | "transfer";
export const CASH_FLOW_KO: Record<CashFlowKind, string> = { deposit: "입금", withdrawal: "출금", transfer: "이체" };

export type CashFlow = {
  id: string;
  date: string;
  account: GateAccount;
  kind: CashFlowKind;
  /** Positive KRW amount. */
  amountKrw: number;
  /** Transfer destination. */
  toAccount: GateAccount | null;
  memo: string;
};

/** Signed flows into each account: deposit +, withdrawal −, transfer − from / + to. */
export function signedFlows(flows: CashFlow[]): { date: string; account: GateAccount; amount: number }[] {
  return flows.flatMap((f) => {
    if (f.kind === "deposit") return [{ date: f.date, account: f.account, amount: f.amountKrw }];
    if (f.kind === "withdrawal") return [{ date: f.date, account: f.account, amount: -f.amountKrw }];
    if (!f.toAccount || f.toAccount === f.account) return [];
    return [
      { date: f.date, account: f.account, amount: -f.amountKrw },
      { date: f.date, account: f.toAccount, amount: f.amountKrw },
    ];
  });
}

const dayNum = (d: string) => Math.round(Date.parse(`${d}T00:00:00Z`) / 86_400_000);

// ---------------------------------------------------------------- profit and return

export type AccountResult = {
  account: GateAccount;
  start: number;
  now: number;
  /** Net inflow since the start (deposits − withdrawals ± transfers). */
  netFlow: number;
  /** now − start − netFlow. */
  profit: number;
  /** Share of the total profit (null when the total is 0). */
  shareOfProfit: number | null;
  /** Modified Dietz return over the period (null when the base is not positive). */
  returnMd: number | null;
};

export type ProfitResult = {
  startDate: string;
  endDate: string;
  days: number;
  byAccount: AccountResult[];
  total: Omit<AccountResult, "account" | "shareOfProfit">;
  /** profit / target (1 = 100 %). */
  progress: number | null;
  targetKrw: number;
  method: string;
};

/**
 * Modified Dietz: R = (E1 − E0 − F) / (E0 + Σ wᵢ·Fᵢ), wᵢ = (T − tᵢ) / T where tᵢ is the
 * days from the start to flow i. Start equity is the value before flows dated on the start
 * day, so a start-day flow has weight 1. A same-day period (T = 0) has no return.
 */
export function modifiedDietz(start: number, end: number, flows: { date: string; amount: number }[], startDate: string, endDate: string): number | null {
  const T = dayNum(endDate) - dayNum(startDate);
  if (T <= 0) return null;
  let F = 0;
  let weighted = 0;
  for (const f of flows) {
    const t = dayNum(f.date) - dayNum(startDate);
    if (t < 0 || t > T) continue;
    F += f.amount;
    weighted += ((T - t) / T) * f.amount;
  }
  const base = start + weighted;
  return base > 0 ? (end - start - F) / base : null;
}

/** Profit = current net worth − start net worth − net inflow, per account and in total. */
export function profitResult(input: { settings: GateSettings; now: Record<GateAccount, number>; flows: CashFlow[]; today: string }): ProfitResult | null {
  const { settings: g, now, today } = input;
  if (!g.startDate) return null;
  const startDate = g.startDate;
  const inPeriod = signedFlows(input.flows).filter((f) => f.date >= startDate && f.date <= today);
  const rows = GATE_ACCOUNTS.map((a) => {
    const mine = inPeriod.filter((f) => f.account === a);
    const netFlow = mine.reduce((s, f) => s + f.amount, 0);
    const start = g.startEquity[a];
    return { account: a, start, now: now[a], netFlow, profit: now[a] - start - netFlow, returnMd: modifiedDietz(start, now[a], mine, startDate, today) };
  });
  const tStart = rows.reduce((s, r) => s + r.start, 0);
  const tNow = rows.reduce((s, r) => s + r.now, 0);
  const tFlow = rows.reduce((s, r) => s + r.netFlow, 0);
  const tProfit = tNow - tStart - tFlow;
  // Transfers net to zero over all accounts: only external flows enter the total's return.
  const external = signedFlows(input.flows.filter((f) => f.kind !== "transfer")).filter((f) => f.date >= startDate && f.date <= today);
  return {
    startDate,
    endDate: today,
    days: dayNum(today) - dayNum(startDate),
    byAccount: rows.map((r) => ({ ...r, shareOfProfit: tProfit !== 0 ? r.profit / tProfit : null })),
    total: { start: tStart, now: tNow, netFlow: tFlow, profit: tProfit, returnMd: modifiedDietz(tStart, tNow, external, startDate, today) },
    progress: g.profitTargetKrw > 0 ? tProfit / g.profitTargetKrw : null,
    targetKrw: g.profitTargetKrw,
    method: "수정 Dietz: (기말 − 기초 − 순유입) ÷ (기초 + Σ 유입×남은 기간 비중). 기초는 시작일 입출금 전 평가액.",
  };
}

// ---------------------------------------------------------------- flow-adjusted drawdown

export type EquityPoint = { date: string; equity: number };

/**
 * Time-weighted index of one account from dated net worth and its flows: on each step
 * rₜ = (Eₜ − Fₜ) / Eₜ₋₁ with Fₜ the net inflow dated in (dₜ₋₁, dₜ] (the first step also takes
 * flows dated on the start day). A deposit is not a gain, a withdrawal is not a loss.
 */
export function flowAdjustedIndex(points: EquityPoint[], flows: { date: string; amount: number }[]): { date: string; index: number }[] {
  const pts = [...points].sort((a, b) => a.date.localeCompare(b.date));
  if (!pts.length) return [];
  const out = [{ date: pts[0].date, index: 1 }];
  for (let i = 1; i < pts.length; i++) {
    const prev = pts[i - 1];
    const cur = pts[i];
    const lo = prev.date;
    const F = flows.filter((f) => (i === 1 ? f.date >= lo : f.date > lo) && f.date <= cur.date).reduce((s, f) => s + f.amount, 0);
    const r = prev.equity > 0 ? (cur.equity - F) / prev.equity : 1;
    out.push({ date: cur.date, index: out[out.length - 1].index * (Number.isFinite(r) && r > 0 ? r : 1) });
  }
  return out;
}

/** Max peak-to-trough fall of a series, as a fraction of the peak. */
export function maxDrawdownPct(series: number[]): number {
  let peak = -Infinity;
  let worst = 0;
  for (const v of series) {
    peak = Math.max(peak, v);
    if (peak > 0) worst = Math.max(worst, (peak - v) / peak);
  }
  return worst;
}

// ---------------------------------------------------------------- system trades

export type GateTrade = {
  id: string;
  date: string; // exit date
  sortKey: string;
  pnlKrw: number; // net of costs
  r: number | null;
  planned: boolean;
  stopSet: boolean;
  /** A lowered stop without a written reason (or, when the history is gone, a widened stop). */
  unjustifiedLowering: boolean;
  recorded: boolean;
  symbol: string;
  name: string;
};

export const COMPLIANCE_RULES = [
  { key: "planned", label: "계획 있는 진입" },
  { key: "stopSet", label: "손절 설정" },
  { key: "noLowering", label: "근거 없는 손절 하향 없음" },
  { key: "recorded", label: "기록 완료 (복기 분류·과정 점수)" },
] as const;

export const compliant = (t: GateTrade) => t.planned && t.stopSet && !t.unjustifiedLowering && t.recorded;

/** Deterministic PRNG (mulberry32) so the bootstrap range does not change on reload. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/** Percentile bootstrap range of the mean. */
export function bootstrapMean(xs: number[], level: number, iters: number, seed = 1): { lo: number; hi: number } | null {
  if (xs.length < 2) return null;
  const r = rng(seed);
  const means: number[] = [];
  for (let b = 0; b < iters; b++) {
    let s = 0;
    for (let i = 0; i < xs.length; i++) s += xs[Math.floor(r() * xs.length)];
    means.push(s / xs.length);
  }
  means.sort((a, b) => a - b);
  const q = (p: number) => means[Math.min(means.length - 1, Math.max(0, Math.floor(p * (means.length - 1))))];
  return { lo: q((1 - level) / 2), hi: q(1 - (1 - level) / 2) };
}

/** Normal-approximation interval of the mean (shown next to the bootstrap; both are rough at small N). */
export function meanCi(xs: number[], level: number): { lo: number; hi: number } | null {
  const m = mean(xs);
  if (m == null || xs.length < 2) return null;
  const sd = Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1));
  const z = level >= 0.99 ? 2.576 : level >= 0.95 ? 1.96 : level >= 0.9 ? 1.645 : 1.282;
  const h = (z * sd) / Math.sqrt(xs.length);
  return { lo: m - h, hi: m + h };
}

export type ConditionId = "trades" | "expectancy" | "drawdown" | "compliance";
export const CONDITION_KO: Record<ConditionId, string> = {
  trades: "실전 거래 수",
  expectancy: "비용 차감 후 기대값",
  drawdown: "최대낙폭 (입출금 보정)",
  compliance: "규칙 준수율",
};

export type Condition = {
  id: ConditionId;
  label: string;
  /** Current value in display units (count, KRW per trade, %, %). */
  value: number | null;
  threshold: string;
  /** null = no data to judge. */
  met: boolean | null;
  /** Recent window vs all (same units). */
  recent: number | null;
  all: number | null;
  note: string;
};

export type SystemResult = {
  n: number;
  expectancy: number | null;
  expectancyR: number | null;
  nR: number;
  boot: { lo: number; hi: number } | null;
  ci: { lo: number; hi: number } | null;
  smallSample: boolean;
  drawdown: { pct: number | null; method: string; recentPct: number | null };
  compliance: {
    items: number;
    ok: number;
    pct: number | null;
    byRule: { key: string; label: string; violations: number }[];
    brokerUnplanned: number;
    recentPct: number | null;
  };
  conditions: Condition[];
  allMet: boolean;
};

/**
 * The system account's conditions. `equityPoints` and `flows` are the system account's own
 * (dated net worth and signed flows); with fewer than two points the drawdown falls back to
 * the realized-P/L curve on the start equity (open positions' unrealized P/L not included).
 */
export function systemResult(input: {
  settings: GateSettings;
  trades: GateTrade[];
  brokerUnplanned: number;
  equityPoints: EquityPoint[];
  flows: { date: string; amount: number }[];
  startEquity: number;
}): SystemResult {
  const g = input.settings.system;
  const trades = [...input.trades].sort((a, b) => a.sortKey.localeCompare(b.sortKey));
  const recent = trades.slice(-g.recentN);
  const pnl = trades.map((t) => t.pnlKrw);
  const n = trades.length;
  const E = mean(pnl);
  const withR = trades.filter((t) => t.r != null).map((t) => t.r!);
  const ER = mean(withR);
  const boot = bootstrapMean(pnl, g.ciLevel, g.bootstrapIters);
  const ci = meanCi(pnl, g.ciLevel);

  // Drawdown
  let ddPct: number | null = null;
  let method: string;
  const tradeCurve = (ts: GateTrade[]) => ts.reduce((acc, t) => [...acc, acc[acc.length - 1] + t.pnlKrw], [input.startEquity]);
  if (input.equityPoints.length >= 2) {
    ddPct = maxDrawdownPct(flowAdjustedIndex(input.equityPoints, input.flows).map((p) => p.index)) * 100;
    method = `일일 순자산 ${input.equityPoints.length}개, 입출금 보정 시간가중 지수 기준`;
  } else if (input.startEquity > 0 && n > 0) {
    ddPct = maxDrawdownPct(tradeCurve(trades)) * 100;
    method = "순자산 기록 부족: 시작 순자산 + 실현 손익 누적 기준 (평가손익 미포함)";
  } else {
    method = input.startEquity > 0 ? "거래·순자산 기록 없음" : "시작 순자산이 설정되지 않아 계산할 수 없음";
  }
  const recentDd = input.startEquity > 0 && recent.length ? maxDrawdownPct(tradeCurve(recent)) * 100 : null;

  // Compliance
  const rate = (ts: GateTrade[], extra = 0) => (ts.length + extra ? (ts.filter(compliant).length / (ts.length + extra)) * 100 : null);
  const items = n + input.brokerUnplanned;
  const ok = trades.filter(compliant).length;
  const compPct = items ? (ok / items) * 100 : null;
  const byRule = [
    { key: "planned", label: COMPLIANCE_RULES[0].label, violations: trades.filter((t) => !t.planned).length + input.brokerUnplanned },
    { key: "stopSet", label: COMPLIANCE_RULES[1].label, violations: trades.filter((t) => !t.stopSet).length },
    { key: "noLowering", label: COMPLIANCE_RULES[2].label, violations: trades.filter((t) => t.unjustifiedLowering).length },
    { key: "recorded", label: COMPLIANCE_RULES[3].label, violations: trades.filter((t) => !t.recorded).length },
  ];

  const smallSample = n < g.minTrades;
  const conditions: Condition[] = [
    {
      id: "trades",
      label: CONDITION_KO.trades,
      value: n,
      threshold: `≥ ${g.minTrades}건`,
      met: n >= g.minTrades,
      recent: null,
      all: n,
      note: "실전(모의 제외) 청산 기록 수. 일부 청산은 매매일지처럼 각각 1건",
    },
    {
      id: "expectancy",
      label: CONDITION_KO.expectancy,
      value: E,
      threshold: "> 0원/거래",
      met: E == null ? null : E > 0,
      recent: mean(recent.map((t) => t.pnlKrw)),
      all: E,
      note: boot
        ? `부트스트랩 ${Math.round(g.ciLevel * 100)}% 범위 ${Math.round(boot.lo).toLocaleString("ko-KR")} ~ ${Math.round(boot.hi).toLocaleString("ko-KR")}원${boot.lo > 0 ? " (하한도 0 초과)" : " (0을 포함: 우연과 구분되지 않음)"}`
        : "거래 2건 미만: 범위 계산 불가",
    },
    {
      id: "drawdown",
      label: CONDITION_KO.drawdown,
      value: ddPct,
      threshold: `≤ ${g.maxDrawdownPct}%`,
      met: ddPct == null ? null : ddPct <= g.maxDrawdownPct,
      recent: recentDd,
      all: ddPct,
      note: method,
    },
    {
      id: "compliance",
      label: CONDITION_KO.compliance,
      value: compPct,
      threshold: `≥ ${g.minCompliancePct}%`,
      met: compPct == null ? null : compPct >= g.minCompliancePct,
      recent: rate(recent),
      all: compPct,
      note: input.brokerUnplanned ? `키움 대조 '계획 없는 매수' ${input.brokerUnplanned}건을 위반으로 포함` : "거래마다 4개 규칙 모두 지켜야 준수",
    },
  ];
  return {
    n,
    expectancy: E,
    expectancyR: ER,
    nR: withR.length,
    boot,
    ci,
    smallSample,
    drawdown: { pct: ddPct, method, recentPct: recentDd },
    compliance: { items, ok, pct: compPct, byRule, brokerUnplanned: input.brokerUnplanned, recentPct: rate(recent) },
    conditions,
    allMet: conditions.every((c) => c.met === true),
  };
}

// ---------------------------------------------------------------- capital stages

export type StageView = {
  index: number;
  capitalKrw: number;
  minTrades: number;
  current: boolean;
  /** The next stage's evidence bar is met: show "증액 검토 가능" (label only). */
  nextReady: boolean;
  /** Why the next stage is not ready yet. */
  missing: string[];
};

export function stageViews(settings: GateSettings, sys: SystemResult): { stages: StageView[]; nextReady: boolean; missing: string[] } {
  const cur = settings.stageIndex;
  const next = settings.stages[cur + 1];
  const missing: string[] = [];
  if (!next) missing.push("마지막 단계입니다");
  else {
    if (sys.n < next.minTrades) missing.push(`실전 거래 ${sys.n}/${next.minTrades}건`);
    for (const c of sys.conditions) if (c.id !== "trades" && c.met !== true) missing.push(`${c.label} ${c.met == null ? "판단 불가" : "미충족"}`);
  }
  const nextReady = !!next && missing.length === 0;
  return {
    stages: settings.stages.map((s, i) => ({ index: i, capitalKrw: s.capitalKrw, minTrades: s.minTrades, current: i === cur, nextReady: i === cur + 1 && nextReady, missing: i === cur + 1 ? missing : [] })),
    nextReady,
    missing,
  };
}

// ---------------------------------------------------------------- daily record

export type GateRecord = {
  date: string;
  conditions: Record<ConditionId, boolean | null>;
  allMet: boolean;
  progressPct: number | null;
  stageIndex: number;
  nextStageReady: boolean;
  version: string;
};

export function gateRecord(date: string, profit: ProfitResult | null, sys: SystemResult, stageIndex: number, nextReady: boolean): GateRecord {
  return {
    date,
    conditions: Object.fromEntries(sys.conditions.map((c) => [c.id, c.met])) as Record<ConditionId, boolean | null>,
    allMet: sys.allMet,
    progressPct: profit?.progress != null ? profit.progress * 100 : null,
    stageIndex,
    nextStageReady: nextReady,
    version: GATE_ASSUMPTIONS_VERSION,
  };
}

/** 0, 25, 50, 75 or 100 (the last band reached). */
export function progressBand(pct: number | null): number {
  if (pct == null || !Number.isFinite(pct) || pct < 25) return 0;
  return Math.min(100, Math.floor(pct / 25) * 25);
}
