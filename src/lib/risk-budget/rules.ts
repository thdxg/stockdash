// Risk budget per account: outside the book (CLAUDE.md "Analysis scope").
// Pure functions only, checked by scripts/check-risk-budget.ts.
//
// Inputs are read, never changed: the book's market stage per index (chart
// layer), volatility (VIX for the US, the benchmark's 20-day realized
// volatility for Korea) and the macro context flags. Outputs are limits for new
// risk: max gross exposure, a multiple on the per-trade risk %, and the open-risk
// ceiling. They do not touch A–F types, wait flags or 매수 검토/관망/배제.
//
// Every number below is a 가정값 tagged with RISK_BUDGET_ASSUMPTIONS_VERSION.

import type { MarketStage } from "../analysis";
import type { ContextFlag, ContextFlagId, FlagStatus } from "../macro/rules";
import type { AccountId, AccountRules, Market } from "../portfolio-types";
import { RISK_BUDGET_ASSUMPTIONS_VERSION } from "./version";

export { RISK_BUDGET_ASSUMPTIONS_VERSION };

export type BudgetLevel = 0 | 1 | 2;

export type LevelDef = { level: BudgetLevel; label: string; exposurePct: number; riskMult: number };

export const BUDGET_ASSUMED = {
  /** Budget levels: max gross exposure (% of the account's equity in that currency) and the per-trade risk multiple. */
  levels: [
    { level: 0, label: "정상", exposurePct: 100, riskMult: 1.0 },
    { level: 1, label: "축소", exposurePct: 70, riskMult: 0.7 },
    { level: 2, label: "방어", exposurePct: 50, riskMult: 0.5 },
  ] as LevelDef[],
  /** Starting level from the book's market stage of the stock's index. */
  stageLevel: { active: 0, reduce: 1, hold: 2 } as Record<MarketStage, BudgetLevel>,
  /** A stage that could not be loaded counts as the most defensive level. */
  unknownStageLevel: 2 as BudgetLevel,
  /** One raised context flag moves the level down this many steps. */
  oneFlagSteps: 1,
  /** With at least this many raised flags the level is the most defensive one. */
  manyFlags: 2,
  /** High volatility moves the level down this many steps. */
  highVolSteps: 1,
  /** US: VIX at or above this is high volatility. */
  highVix: 25,
  /** Korea: 20-day realized volatility of the benchmark at or above this (% annualized). */
  highRealizedVolPct: 25,
} as const;

export type VolInput = { kind: "vix"; value: number; label: string } | { kind: "realized"; valuePct: number; label: string } | null;

export type Budget = LevelDef & {
  stage: MarketStage | null;
  highVol: boolean | null;
  volText: string;
  raised: ContextFlagId[];
  unknown: ContextFlagId[];
  /** Why the level is what it is, step by step. */
  steps: string[];
  version: string;
};

export const STAGE_SHORT: Record<MarketStage, string> = { active: "적극 검토", reduce: "규모 줄여 검토", hold: "신규 매수 보류" };

export function levelDef(level: BudgetLevel, a = BUDGET_ASSUMED): LevelDef {
  return a.levels[level];
}

export function isHighVol(vol: VolInput, a = BUDGET_ASSUMED): boolean | null {
  if (!vol) return null;
  return vol.kind === "vix" ? vol.value >= a.highVix : vol.valuePct >= a.highRealizedVolPct;
}

export function budgetFor(input: { stage: MarketStage | null; vol: VolInput; flags: Pick<ContextFlag, "id" | "status" | "label">[] }, a = BUDGET_ASSUMED): Budget {
  const steps: string[] = [];
  let level: number;
  if (input.stage) {
    level = a.stageLevel[input.stage];
    steps.push(`시장 단계 '${STAGE_SHORT[input.stage]}' → ${a.levels[level].label}`);
  } else {
    level = a.unknownStageLevel;
    steps.push(`시장 단계 미확인 → ${a.levels[level].label} (보수적으로 간주)`);
  }
  const raised = input.flags.filter((f) => f.status === "raised");
  const unknown = input.flags.filter((f) => f.status === "unknown");
  if (raised.length >= a.manyFlags) {
    if (level < 2) steps.push(`맥락 플래그 ${raised.length}개(${raised.map((f) => f.label).join("·")}) → ${a.levels[2].label}`);
    else steps.push(`맥락 플래그 ${raised.length}개 (이미 ${a.levels[2].label})`);
    level = 2;
  } else if (raised.length === 1) {
    const next = Math.min(2, level + a.oneFlagSteps);
    steps.push(`맥락 플래그 1개(${raised[0].label}) → ${next > level ? `한 단계 낮춤: ${a.levels[next].label}` : `이미 ${a.levels[2].label}`}`);
    level = next;
  } else {
    steps.push("맥락 플래그 0개 → 조정 없음");
  }
  if (unknown.length) steps.push(`미확인 플래그 ${unknown.map((f) => f.label).join("·")}: 데이터 없음 (통과로 보지 않음, 직접 확인)`);

  const hv = isHighVol(input.vol, a);
  const vol = input.vol;
  const volText =
    vol == null
      ? "변동성 미확인"
      : vol.kind === "vix"
        ? `${vol.label} ${vol.value.toFixed(1)} (기준 ${a.highVix} 이상 = 고변동성)`
        : `${vol.label} 20일 실현변동성 연 ${vol.valuePct.toFixed(0)}% (기준 ${a.highRealizedVolPct}% 이상 = 고변동성)`;
  if (hv) {
    const next = Math.min(2, level + a.highVolSteps);
    steps.push(`고변동성 → ${next > level ? `한 단계 낮춤: ${a.levels[next].label}` : `이미 ${a.levels[2].label}`}`);
    level = next;
  } else if (hv === false) steps.push("변동성 기준 미만 → 조정 없음");
  else steps.push("변동성 미확인 → 조정 없음 (직접 확인)");

  const def = a.levels[level as BudgetLevel];
  return {
    ...def,
    stage: input.stage,
    highVol: hv,
    volText,
    raised: raised.map((f) => f.id),
    unknown: unknown.map((f) => f.id),
    steps,
    version: RISK_BUDGET_ASSUMPTIONS_VERSION,
  };
}

/** The connection table shown on screen: stage × raised flags (volatility normal). */
export function budgetMatrix(a = BUDGET_ASSUMED): { stage: MarketStage; cells: { flags: string; def: LevelDef }[] }[] {
  const stages: MarketStage[] = ["active", "reduce", "hold"];
  const cols = [
    { flags: "0개", n: 0 },
    { flags: "1개", n: 1 },
    { flags: `${a.manyFlags}개 이상`, n: a.manyFlags },
  ];
  return stages.map((stage) => ({
    stage,
    cells: cols.map((c) => {
      const flags = Array.from({ length: c.n }, (_, i) => ({ id: (["credit", "dollar", "rates"] as const)[i % 3], status: "raised" as FlagStatus, label: "" }));
      return { flags: c.flags, def: levelDef(budgetFor({ stage, vol: null, flags }, a).level, a) };
    }),
  }));
}

// ---------------------------------------------------------------- per account

/** How each account uses the budget. */
export const ACCOUNT_BUDGET_MODE: Record<AccountId, { mode: "enforce" | "compare" | "context"; text: string }> = {
  "general-system": { mode: "enforce", text: "포지션 계산기·매매계획서에 배수를 적용하고, 한도를 넘으면 경고" },
  "general-long": { mode: "compare", text: "강제하지 않음: 현재 노출과 예산을 나란히 비교만 표시" },
  irp: { mode: "context", text: "IRP 목표 비중 계산은 그대로 두고 맥락 플래그만 함께 표시" },
};

export type AccountLimits = {
  /** Per-trade risk % after the multiple. */
  riskPerTradePct: number;
  /** Open-risk ceiling % after the multiple. */
  maxOpenRiskPct: number;
  /** Max gross exposure % of equity. */
  maxExposurePct: number;
  riskMult: number;
  base: Pick<AccountRules, "riskPerTradePct" | "maxOpenRiskPct">;
};

export function accountLimits(rules: Pick<AccountRules, "riskPerTradePct" | "maxOpenRiskPct">, b: Pick<Budget, "riskMult" | "exposurePct">): AccountLimits {
  const r = (x: number) => Math.round(x * 1000) / 1000;
  return {
    riskPerTradePct: r(rules.riskPerTradePct * b.riskMult),
    maxOpenRiskPct: r(rules.maxOpenRiskPct * b.riskMult),
    maxExposurePct: b.exposurePct,
    riskMult: b.riskMult,
    base: { riskPerTradePct: rules.riskPerTradePct, maxOpenRiskPct: rules.maxOpenRiskPct },
  };
}

export type UsagePosition = { accountId: AccountId; market: Market; entryPrice: number; qty: number; stop: number | null };

/** Current use of one account in one currency: invested at cost and open risk (entry − stop) × qty. */
export function accountUsage(positions: UsagePosition[], account: AccountId, market: Market) {
  const mine = positions.filter((p) => p.accountId === account && p.market === market);
  let invested = 0;
  let openRisk = 0;
  let unknownRisk = 0;
  for (const p of mine) {
    invested += p.entryPrice * p.qty;
    if (p.stop == null) unknownRisk++;
    else openRisk += Math.max(0, (p.entryPrice - p.stop) * p.qty);
  }
  return { invested, openRisk, unknownRisk, positions: mine.length };
}

export type BudgetUsage = ReturnType<typeof accountUsage>;

/**
 * Warnings for a new trade against the account's budget. `plannedLoss` is the
 * money lost at the stop (1R), `positionValue` the buy amount.
 */
export function budgetWarnings(input: {
  equity: number;
  plannedLoss: number;
  positionValue: number;
  usage: Pick<BudgetUsage, "invested" | "openRisk" | "unknownRisk">;
  limits: AccountLimits;
  levelLabel: string;
}): string[] {
  const { equity, plannedLoss, positionValue, usage, limits } = input;
  const out: string[] = [];
  if (!(equity > 0)) return out;
  const pct = (x: number) => `${x.toFixed(2)}%`;
  const tradeRisk = (plannedLoss / equity) * 100;
  if (tradeRisk > limits.riskPerTradePct + 1e-9)
    out.push(
      `거래당 위험 ${pct(tradeRisk)} > 위험 예산 ${pct(limits.riskPerTradePct)} (기본 ${limits.base.riskPerTradePct}% × ${limits.riskMult}배, ${input.levelLabel})`,
    );
  const openAfter = ((usage.openRisk + plannedLoss) / equity) * 100;
  if (openAfter > limits.maxOpenRiskPct + 1e-9)
    out.push(
      `진입 후 열린 위험 ${pct(openAfter)} > 예산 한도 ${pct(limits.maxOpenRiskPct)} (기본 ${limits.base.maxOpenRiskPct}% × ${limits.riskMult}배)`,
    );
  const expAfter = ((usage.invested + positionValue) / equity) * 100;
  if (expAfter > limits.maxExposurePct + 1e-9)
    out.push(`진입 후 총노출 ${expAfter.toFixed(1)}% > 예산 최대 노출 ${limits.maxExposurePct}% (매입가 기준)`);
  if (usage.unknownRisk > 0) out.push(`손절가 없는 보유 ${usage.unknownRisk}개: 열린 위험 합계가 실제보다 작게 계산됩니다.`);
  return out;
}

/** Largest quantity that keeps the trade inside the per-trade risk, open-risk and exposure budgets. */
export function budgetQtyCap(input: {
  equity: number;
  entry: number;
  perShareRisk: number;
  usage: Pick<BudgetUsage, "invested" | "openRisk">;
  limits: AccountLimits;
  fractional?: boolean;
}): number {
  const { equity, entry, perShareRisk, usage, limits } = input;
  if (!(equity > 0) || !(entry > 0) || !(perShareRisk > 0)) return 0;
  const byRisk = (equity * limits.riskPerTradePct) / 100 / perShareRisk;
  const byOpen = Math.max(0, (equity * limits.maxOpenRiskPct) / 100 - usage.openRisk) / perShareRisk;
  const byExp = Math.max(0, (equity * limits.maxExposurePct) / 100 - usage.invested) / entry;
  const q = Math.min(byRisk, byOpen, byExp);
  return input.fractional ? Math.floor(q * 10000) / 10000 : Math.floor(q + 1e-9);
}
