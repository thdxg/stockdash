// Structural stop candidates (ch03, ch26) and exit criteria for held positions
// (ch27). Chart-judgement layer: pure, on confirmed daily bars only.
//
// - A stop is chosen from chart structure first (swing low, breakout zone, a
//   moving average with a buffer); ATR distance is shown for comparison only.
// - Exit status is 유지 / 재검토 / 청산 기준 도달. It is the plan's condition
//   being met or not, never a "매도 신호", and nothing here places an order.
// - The stop price is an observation/trigger level; the fill can be worse
//   (갭, 가격제한, 거래정지): "손절가 ≠ 체결가" is shown with the last year's
//   opening-gap distribution.
// Every number below is a 가정값 under ASSUMPTIONS_VERSION (analysis.ts).

import type { Bar } from "../market-data";
import { smaSeries } from "../indicators";
import { atr } from "../risk";
import { SWING_ASSUMED, swingPoints, trendStructure, type TrendState } from "../swing";

export const EXIT_ASSUMED = {
  /** Stop below a moving average: this far under the SMA (완충). */
  maBuffer: 0.01,
  /** Breakout zone: a close above the prior N-session closing high … */
  breakoutLookback: 60,
  /** … within the last M sessions, and the close still above that level. */
  breakoutRecent: 20,
  /** ATR-distance stop, comparison only (최적 배수 아님). */
  atrMult: 2,
  /** "Near the exit line": closer than this many ATRs. */
  nearAtr: 1,
  /** Gap distribution window (≈ 1 year of sessions) and the upper percentile shown. */
  gapWindow: 252,
  gapPercentile: 95,
  /** Example review periods offered in the form (거래일). No default: the owner chooses (ch27). */
  reviewDayOptions: [10, 20, 40, 60] as const,
} as const;

/** KRX daily price limit (ch19): a stop below it may not fill the same day. */
export const KRX_PRICE_LIMIT = 0.3;

// ---------------------------------------------------------------- stop candidates

export type StopCandidateId = "swingLow" | "breakoutZone" | "sma20" | "sma60" | "atr";

export type StopCandidate = {
  id: StopCandidateId;
  label: string;
  price: number;
  /** price / reference − 1 (negative: below). */
  distPct: number;
  /** What a close below this level means (the rule to write in the plan). */
  basis: string;
  comparisonOnly: boolean;
};

const lastSma = (closes: number[], p: number) => {
  const s = smaSeries(closes, p);
  return (s[s.length - 1] as number | null) ?? null;
};

/** Most recent close above the prior N-session closing high within the last M sessions, still held. */
export function breakoutZone(bars: Bar[]): { low: number; high: number; t: number } | null {
  const N = EXIT_ASSUMED.breakoutLookback;
  const M = EXIT_ASSUMED.breakoutRecent;
  const n = bars.length;
  const close = bars[n - 1]?.c;
  const isBreak = (j: number) => j >= N && bars[j].c > Math.max(...bars.slice(j - N, j).map((b) => b.c));
  // The first bar of the latest run of new N-session closing highs = the bar that left the old range.
  for (let i = n - 1; i >= Math.max(N, n - M); i--) {
    const prior = bars.slice(i - N, i);
    const closeHigh = Math.max(...prior.map((b) => b.c));
    if (isBreak(i) && !isBreak(i - 1)) {
      if (close < closeHigh) return null; // back inside the old range: no zone to lean on
      const intradayHigh = Math.max(...prior.map((b) => b.h));
      return { low: closeHigh, high: Math.max(closeHigh, intradayHigh), t: bars[i].t };
    }
  }
  return null;
}

/** Structural stop candidates below `ref` (default: the last confirmed close). Order: structure first, ATR last. */
export function stopCandidates(bars: Bar[], ref?: number, digits = 0): StopCandidate[] {
  if (bars.length < 2) return [];
  const closes = bars.map((b) => b.c);
  const price = ref ?? closes[closes.length - 1];
  const f = (x: number) => x.toLocaleString("ko-KR", { maximumFractionDigits: digits });
  const n = SWING_ASSUMED.n;
  const out: StopCandidate[] = [];
  const push = (c: Omit<StopCandidate, "distPct">) => {
    if (c.price > 0 && c.price < price) out.push({ ...c, distPct: c.price / price - 1 });
  };

  const lows = swingPoints(bars, n).filter((p) => p.kind === "low" && p.confirmed && p.price < price);
  const sl = lows.at(-1);
  if (sl) push({ id: "swingLow", label: `직전 스윙 저점 (좌우 ${n}봉)`, price: sl.price, basis: `종가가 ${f(sl.price)} 아래면 직전 저점 이탈: 매수 가설 무효화`, comparisonOnly: false });

  const z = breakoutZone(bars);
  if (z) push({ id: "breakoutZone", label: "돌파 구간 하단", price: z.low, basis: `돌파한 ${EXIT_ASSUMED.breakoutLookback}일 종가 고점 구간(${f(z.low)}~${f(z.high)}) 아래 종가 = 돌파 실패`, comparisonOnly: false });

  const b = EXIT_ASSUMED.maBuffer;
  const s20 = lastSma(closes, 20);
  const s60 = lastSma(closes, 60);
  if (s20 != null) push({ id: "sma20", label: `20일선 −${b * 100}% (완충)`, price: s20 * (1 - b), basis: `20일선 ${f(s20)} 아래 ${b * 100}% 종가 이탈 (이평은 후행·정확한 반등 보장 없음)`, comparisonOnly: false });
  if (s60 != null) push({ id: "sma60", label: `60일선 −${b * 100}% (완충)`, price: s60 * (1 - b), basis: `60일선 ${f(s60)} 아래 ${b * 100}% 종가 이탈`, comparisonOnly: false });

  const a = atr(bars, 14);
  if (a != null) push({ id: "atr", label: `${EXIT_ASSUMED.atrMult}×ATR(14) (비교용)`, price: price - EXIT_ASSUMED.atrMult * a, basis: "변동성 거리 비교용. 구조 근거가 아니므로 단독 손절 근거로 쓰지 않음", comparisonOnly: true });
  return out;
}

/** First resistance above `ref`: last confirmed swing high or the 52-week closing high, whichever is nearer. */
export function firstResistance(bars: Bar[], ref: number): { price: number; label: string } | null {
  const highs = swingPoints(bars).filter((p) => p.kind === "high" && p.confirmed);
  const sh = highs.at(-1);
  const high52 = Math.max(...bars.slice(-252).map((b) => b.c));
  const c = [
    sh && sh.price > ref ? { price: sh.price, label: "직전 스윙 고점" } : null,
    high52 > ref ? { price: high52, label: "52주 종가 고점" } : null,
  ].filter((x): x is { price: number; label: string } => x != null);
  return c.length ? c.reduce((a, b) => (b.price < a.price ? b : a)) : null;
}

// ---------------------------------------------------------------- gap risk

export type GapStats = {
  n: number;
  /** Largest |open / previous close − 1|. */
  maxAbs: number;
  /** Upper-percentile |gap| (EXIT_ASSUMED.gapPercentile). */
  pAbs: number;
  /** Worst downward gap (≤ 0). */
  maxDown: number;
  /** Date (unix s) of the worst downward gap. */
  maxDownT: number | null;
};

/** Opening gaps over the last year (ch27): how far a fill can land from the stop. */
export function gapStats(bars: Bar[]): GapStats | null {
  const w = bars.slice(-(EXIT_ASSUMED.gapWindow + 1));
  const gaps: { g: number; t: number }[] = [];
  for (let i = 1; i < w.length; i++) if (w[i - 1].c > 0 && w[i].o > 0) gaps.push({ g: w[i].o / w[i - 1].c - 1, t: w[i].t });
  if (gaps.length < 20) return null;
  const abs = gaps.map((x) => Math.abs(x.g)).sort((a, b) => a - b);
  const idx = Math.min(abs.length - 1, Math.ceil((EXIT_ASSUMED.gapPercentile / 100) * abs.length) - 1);
  const down = gaps.reduce((a, b) => (b.g < a.g ? b : a));
  return { n: gaps.length, maxAbs: abs[abs.length - 1], pAbs: abs[idx], maxDown: Math.min(0, down.g), maxDownT: down.g < 0 ? down.t : null };
}

// ---------------------------------------------------------------- exit criteria

export type TrailMode = "none" | "swing" | "sma20" | "sma60";

export const TRAIL_KO: Record<TrailMode, string> = {
  none: "고정 손절만",
  swing: "스윙 저점 추적 (래칫)",
  sma20: "20일선 종가 이탈",
  sma60: "60일선 종가 이탈",
};

export type ExitPlan = {
  trail: TrailMode;
  /** Re-review after this many trading days from entry; null = not set. */
  reviewDays: number | null;
  /** The owner's invalidation in words (what makes the entry thesis wrong). */
  invalidation: string;
};

export const DEFAULT_EXIT_PLAN: ExitPlan = { trail: "none", reviewDays: null, invalidation: "" };

export type ExitStatus = "hold" | "review" | "reached";

export const EXIT_STATUS_KO: Record<ExitStatus, string> = {
  hold: "유지",
  review: "재검토",
  reached: "청산 기준 도달",
};

export type ExitReason = { kind: "stop" | "trail" | "touch" | "near" | "target" | "time" | "ma20" | "structure" | "noStop"; text: string; status: ExitStatus };

export type ExitInput = {
  entryDate: string; // YYYY-MM-DD (exchange-local)
  entryPrice: number;
  initialStop: number | null;
  stop: number | null;
  targets: number[];
  plan: ExitPlan;
  /** Exchange time zone for bar dates (Asia/Seoul / America/New_York). */
  tz: string;
  krx: boolean;
};

export type ExitView = {
  close: number;
  closeDate: string;
  low: number;
  stop: number | null;
  initialStop: number | null;
  trail: { mode: TrailMode; line: number | null; text: string };
  /** The line a close is judged against: max(stop, swing trail) or the SMA in SMA modes. */
  exitLine: number | null;
  atrCompare: { line: number; text: string } | null;
  sma20: number | null;
  sma60: number | null;
  structure: TrendState | null;
  tradingDays: number;
  reviewDue: boolean;
  gap: GapStats | null;
  /** Possible fill if the stop triggers on an opening gap of the upper-percentile / worst size. */
  fill: { atP: number; atMax: number } | null;
  status: ExitStatus;
  reasons: ExitReason[];
  /** Per-bar series since entry, for the chart overlay. */
  series: { t: number; stop: number | null; trail: number | null }[];
};

export const barDate = (t: number, tz: string) => new Date(t * 1000).toLocaleDateString("sv-SE", { timeZone: tz });

/** Exit criteria for one held position on confirmed bars (ch27). Close basis throughout. */
export function evaluateExit(bars: Bar[], x: ExitInput, digits = 0): ExitView | null {
  const n = bars.length;
  if (n < 2) return null;
  const f = (v: number) => v.toLocaleString("ko-KR", { maximumFractionDigits: digits });
  const last = bars[n - 1];
  const close = last.c;
  const closes = bars.map((b) => b.c);
  const s20 = smaSeries(closes, 20);
  const s60 = smaSeries(closes, 60);
  const sma20 = (s20[n - 1] as number | null) ?? null;
  const sma60 = (s60[n - 1] as number | null) ?? null;
  let entryIdx = bars.findIndex((b) => barDate(b.t, x.tz) >= x.entryDate);
  if (entryIdx < 0) entryIdx = n - 1;
  const tradingDays = n - 1 - entryIdx;

  // Swing trail: confirmed swing lows formed on/after the entry bar; the line only ratchets up.
  const lows = swingPoints(bars).filter((p) => p.kind === "low" && p.confirmed && p.index >= entryIdx);
  const series: ExitView["series"] = [];
  let ratchet: number | null = null;
  for (let i = entryIdx; i < n; i++) {
    for (const p of lows) if (p.confirmedAt === i) ratchet = ratchet == null ? p.price : Math.max(ratchet, p.price);
    const trail = x.plan.trail === "swing" ? ratchet : x.plan.trail === "sma20" ? (s20[i] as number | null) : x.plan.trail === "sma60" ? (s60[i] as number | null) : null;
    series.push({ t: bars[i].t, stop: x.stop, trail: trail ?? null });
  }
  const swingLine = ratchet;

  let trailLine: number | null = null;
  let trailText = "추적 없음: 손절가(무효화 가격) 고정";
  if (x.plan.trail === "swing") {
    trailLine = swingLine;
    trailText = swingLine != null ? `진입 후 확정 스윙 저점 중 최고 ${f(swingLine)} (내려가지 않음)` : "진입 후 확정된 스윙 저점 없음: 손절가 기준";
  } else if (x.plan.trail === "sma20") {
    trailLine = sma20;
    trailText = sma20 != null ? `20일선 ${f(sma20)} 아래 종가` : "20일선 자료 부족";
  } else if (x.plan.trail === "sma60") {
    trailLine = sma60;
    trailText = sma60 != null ? `60일선 ${f(sma60)} 아래 종가` : "60일선 자료 부족";
  }
  const exitLine =
    x.plan.trail === "swing"
      ? Math.max(x.stop ?? -Infinity, swingLine ?? -Infinity)
      : x.plan.trail === "none"
        ? x.stop
        : trailLine;
  const line = exitLine != null && Number.isFinite(exitLine) ? exitLine : null;

  const a = atr(bars, 14);
  const highClose = Math.max(...closes.slice(entryIdx));
  const atrCompare =
    a != null ? { line: highClose - EXIT_ASSUMED.atrMult * a, text: `진입 후 최고 종가 ${f(highClose)} − ${EXIT_ASSUMED.atrMult}×ATR ${f(a)} (비교용, 최적 배수 아님)` } : null;

  const ts = trendStructure(bars, close, SWING_ASSUMED.n, digits);
  const gap = gapStats(bars);
  const trigger = line ?? x.stop;
  const fill = gap && trigger != null ? { atP: trigger * (1 - gap.pAbs), atMax: trigger * (1 + gap.maxDown) } : null;

  const reasons: ExitReason[] = [];
  if (x.stop == null) reasons.push({ kind: "noStop", status: "review", text: "손절가(무효화 가격) 미설정: 위험 예산 밖 보유" });
  if (x.stop != null && close < x.stop) reasons.push({ kind: "stop", status: "reached", text: `종가 ${f(close)} < 손절가 ${f(x.stop)}: 계획한 무효화 조건 충족` });
  if (x.plan.trail !== "none" && trailLine != null && close < trailLine && !(x.stop != null && close < x.stop))
    reasons.push({ kind: "trail", status: "reached", text: `종가 ${f(close)} < 추적선 ${f(trailLine)} (${TRAIL_KO[x.plan.trail]})` });
  if (line != null && close >= line && last.l < line)
    reasons.push({ kind: "touch", status: "review", text: `장중 저가 ${f(last.l)}가 기준선 ${f(line)} 아래였지만 종가는 위: 판단 기준(종가)을 다시 확인` });
  if (line != null && close >= line && a != null && close - line < EXIT_ASSUMED.nearAtr * a)
    reasons.push({ kind: "near", status: "review", text: `기준선까지 ${f(close - line)} (< ${EXIT_ASSUMED.nearAtr} ATR): 갭·체결 계획 확인` });
  const t1 = x.targets[0];
  if (t1 != null && close >= t1) reasons.push({ kind: "target", status: "review", text: `첫 목표 ${f(t1)} 도달: 청산을 검토할 영역 (계획한 수량·주문 방식대로)` });
  const reviewDue = x.plan.reviewDays != null && tradingDays >= x.plan.reviewDays;
  if (reviewDue) reasons.push({ kind: "time", status: "review", text: `진입 후 ${tradingDays}거래일 ≥ 재검토 기준 ${x.plan.reviewDays}거래일` });
  if (x.plan.trail === "swing" && sma20 != null && close < sma20)
    reasons.push({ kind: "ma20", status: "review", text: `종가가 20일선 ${f(sma20)} 아래: 스윙 보유의 재검토 이유 (청산 기준은 아님)` });
  if (ts.state === "weakening" || ts.state === "down")
    reasons.push({ kind: "structure", status: "review", text: `스윙 구조: ${ts.state === "down" ? "하락 구조 (고점↓·저점↓)" : "상승 구조 약화 (직전 스윙 저점 하회)"}` });

  const status: ExitStatus = reasons.some((r) => r.status === "reached") ? "reached" : reasons.length ? "review" : "hold";
  return {
    close,
    closeDate: barDate(last.t, x.tz),
    low: last.l,
    stop: x.stop,
    initialStop: x.initialStop,
    trail: { mode: x.plan.trail, line: trailLine, text: trailText },
    exitLine: line,
    atrCompare,
    sma20,
    sma60,
    structure: ts.state,
    tradingDays,
    reviewDue,
    gap,
    fill,
    status,
    reasons,
    series,
  };
}

const TRAIL_MODES: TrailMode[] = ["none", "swing", "sma20", "sma60"];

export function normalizeExitPlan(v: unknown): ExitPlan {
  const o = v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  const days = Number(o.reviewDays);
  return {
    trail: TRAIL_MODES.includes(o.trail as TrailMode) ? (o.trail as TrailMode) : "none",
    reviewDays: o.reviewDays != null && Number.isFinite(days) && days >= 1 ? Math.round(days) : null,
    invalidation: typeof o.invalidation === "string" ? o.invalidation : "",
  };
}
