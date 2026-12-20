// 보유 판단 카드 (일반-장기 etc.): outside the book.
//
// The owner writes why they hold, what would make them re-judge (a sentence)
// and how often to check. They may also pick chart conditions to watch. The
// conditions only READ chart-layer outputs (SMA200 close, A–F type, 60-day
// slope, swing structure): they are observed facts, kept apart from the
// owner's judgement, and never change the chart decision. A met condition
// means "다시 판단할 때", not "sell". Thresholds here are 가정값 under
// HOLD_ASSUMPTIONS_VERSION.

import type { MaPositionCode } from "../ma-position";
import type { TrendState } from "../swing";

export const HOLD_ASSUMPTIONS_VERSION = "보유판단 가정값 v1";

export const HOLD_ASSUMED = {
  /** Example check cycles offered in the form (calendar days). */
  cycleOptions: [7, 14, 30, 90] as const,
  defaultCycleDays: 30,
  /** Flat 60-day slope band (same as the chart layer's flatSlope) is read, not redefined. */
} as const;

export type HoldConditionId = "below200" | "typeF" | "sma60Down" | "below60" | "swingLowBreak" | "structureDown";

export const HOLD_CONDITIONS: { id: HoldConditionId; label: string; hint: string }[] = [
  { id: "below200", label: "200일선 종가 이탈", hint: "확정 종가 < 200일선" },
  { id: "typeF", label: "F형 전환", hint: "20·60·200일선 모두 아래 (A~F 위치 유형)" },
  { id: "sma60Down", label: "60일선 하향 전환", hint: "60일선 5일 기울기가 하락" },
  { id: "below60", label: "60일선 종가 이탈", hint: "확정 종가 < 60일선" },
  { id: "swingLowBreak", label: "직전 스윙 저점 이탈", hint: "확정 종가 < 직전 확정 스윙 저점 (좌우 N봉)" },
  { id: "structureDown", label: "스윙 구조 하락", hint: "스윙 고점·저점이 모두 낮아짐" },
];

export const HOLD_CONDITION_IDS = HOLD_CONDITIONS.map((c) => c.id);

export type HoldCard = {
  /** 보유 이유 (the owner's thesis). */
  reason: string;
  /** "무엇이 깨지면 다시 판단할지" in one sentence. */
  breakIf: string;
  cycleDays: number;
  conditions: HoldConditionId[];
  /** Last date the owner reviewed the card (YYYY-MM-DD); null = never. */
  lastReviewed: string | null;
};

/** Chart-layer outputs the conditions read. */
export type HoldFacts = {
  close: number;
  closeDate: string;
  sma60: number | null;
  sma200: number | null;
  slope60: number | null;
  flatSlope: number;
  positionCode: MaPositionCode;
  positionLabel: string;
  swingLow: number | null;
  structure: TrendState | null;
};

export type ConditionState = { id: HoldConditionId; label: string; met: boolean | null; observed: string };

export type HoldExposure = {
  value: number;
  equity: number;
  /** Single-stock weight of the account equity, %. */
  weightPct: number | null;
  maxWeightPct: number;
  /** Account gross exposure (cost basis) vs the risk budget's exposure ceiling. */
  accountInvested: number;
  accountExposurePct: number | null;
  budgetExposurePct: number | null;
  budgetLabel: string | null;
  /** Share of the budget ceiling this one stock takes, %. */
  shareOfBudgetPct: number | null;
};

export type HoldView = {
  card: HoldCard;
  conditions: ConditionState[];
  metCount: number;
  nextReview: string;
  reviewDue: boolean;
  exposure: HoldExposure | null;
  warnings: string[];
  version: string;
};

const addDays = (date: string, days: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

export function conditionState(id: HoldConditionId, x: HoldFacts, digits = 0): ConditionState {
  const label = HOLD_CONDITIONS.find((c) => c.id === id)?.label ?? id;
  const f = (v: number) => v.toLocaleString("ko-KR", { maximumFractionDigits: digits });
  const unknown = (why: string): ConditionState => ({ id, label, met: null, observed: why });
  switch (id) {
    case "below200":
      return x.sma200 == null ? unknown("200일선 자료 부족") : { id, label, met: x.close < x.sma200, observed: `종가 ${f(x.close)} vs 200일선 ${f(x.sma200)}` };
    case "below60":
      return x.sma60 == null ? unknown("60일선 자료 부족") : { id, label, met: x.close < x.sma60, observed: `종가 ${f(x.close)} vs 60일선 ${f(x.sma60)}` };
    case "typeF":
      return x.positionCode === "na" ? unknown(x.positionLabel) : { id, label, met: x.positionCode === "F", observed: x.positionLabel };
    case "sma60Down":
      return x.slope60 == null
        ? unknown("60일선 기울기 자료 부족")
        : { id, label, met: x.slope60 < -x.flatSlope, observed: `60일선 5일 기울기 ${(x.slope60 * 100).toFixed(2)}%` };
    case "swingLowBreak":
      return x.swingLow == null ? unknown("확정 스윙 저점 없음") : { id, label, met: x.close < x.swingLow, observed: `종가 ${f(x.close)} vs 직전 스윙 저점 ${f(x.swingLow)}` };
    case "structureDown":
      return x.structure == null
        ? unknown("확정 스윙 부족")
        : { id, label, met: x.structure === "down", observed: `스윙 구조: ${x.structure === "up" ? "상승" : x.structure === "down" ? "하락" : x.structure === "weakening" ? "상승 약화" : "혼재"}` };
  }
}

export function holdView(input: {
  card: HoldCard;
  facts: HoldFacts | null;
  entryDate: string;
  today: string;
  exposure: HoldExposure | null;
  digits?: number;
}): HoldView {
  const { card, facts, today } = input;
  const conditions = card.conditions.map((id) =>
    facts ? conditionState(id, facts, input.digits) : { id, label: HOLD_CONDITIONS.find((c) => c.id === id)?.label ?? id, met: null, observed: "시세 없음" },
  );
  const nextReview = addDays(card.lastReviewed ?? input.entryDate, card.cycleDays);
  const warnings: string[] = [];
  if (!card.reason.trim()) warnings.push("보유 이유가 비어 있습니다.");
  if (!card.breakIf.trim()) warnings.push("'무엇이 깨지면 다시 판단할지'가 비어 있습니다: 무기한 보유가 되기 쉽습니다.");
  const e = input.exposure;
  if (e?.weightPct != null && e.weightPct > e.maxWeightPct) warnings.push(`단일 종목 비중 ${e.weightPct.toFixed(1)}% > 계좌 한도 ${e.maxWeightPct}% (가정값)`);
  if (e?.accountExposurePct != null && e.budgetExposurePct != null && e.accountExposurePct > e.budgetExposurePct)
    warnings.push(`계좌 노출 ${e.accountExposurePct.toFixed(0)}% > 위험 예산 노출 상한 ${e.budgetExposurePct}% (${e.budgetLabel})`);
  return {
    card,
    conditions,
    metCount: conditions.filter((c) => c.met === true).length,
    nextReview,
    reviewDue: today >= nextReview,
    exposure: e,
    warnings,
    version: HOLD_ASSUMPTIONS_VERSION,
  };
}

export function normalizeHoldCard(v: unknown): HoldCard | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const cycle = Number(o.cycleDays);
  return {
    reason: typeof o.reason === "string" ? o.reason : "",
    breakIf: typeof o.breakIf === "string" ? o.breakIf : "",
    cycleDays: Number.isFinite(cycle) && cycle >= 1 ? Math.round(cycle) : HOLD_ASSUMED.defaultCycleDays,
    conditions: Array.isArray(o.conditions) ? (o.conditions.filter((c) => HOLD_CONDITION_IDS.includes(c as HoldConditionId)) as HoldConditionId[]) : [],
    lastReviewed: typeof o.lastReviewed === "string" && /^\d{4}-\d{2}-\d{2}$/.test(o.lastReviewed) ? o.lastReviewed : null,
  };
}
