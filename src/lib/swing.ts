// Swing highs/lows and trend structure (ch05). Pure: takes confirmed daily bars.
//
// Rule (fixed before use, ch05 rule 1): a swing high is a bar whose high is above
// the highs of the N bars to its left and not below the N bars to its right; a
// swing low mirrors it on lows. The book's example is N = 3. A point whose right
// N bars have not all closed yet is only a candidate (`confirmed: false`) and is
// never used for structure or stops: that would be look-ahead (ch05, ch29).

import type { Bar } from "./market-data";

/** 가정값: N is the book's teaching example, not a validated setting. */
export const SWING_ASSUMED = {
  /** Bars on each side (좌우 N봉). */
  n: 3,
} as const;

export type SwingKind = "high" | "low";

export type SwingPoint = {
  kind: SwingKind;
  index: number; // bar index in the input array
  t: number; // unix seconds of the swing bar
  price: number; // the bar's high (swing high) or low (swing low)
  confirmed: boolean; // right N bars have closed
  /** Index of the bar that confirmed it (index + N); null for a candidate. */
  confirmedAt: number | null;
};

/** Swing points on bars, oldest first. Candidates in the last N bars are flagged unconfirmed. */
export function swingPoints(bars: Bar[], n: number = SWING_ASSUMED.n): SwingPoint[] {
  const out: SwingPoint[] = [];
  const len = bars.length;
  for (let i = n; i < len; i++) {
    const hi = bars[i].h;
    const lo = bars[i].l;
    let isHigh = true;
    let isLow = true;
    for (let j = i - n; j < i; j++) {
      if (!(hi > bars[j].h)) isHigh = false;
      if (!(lo < bars[j].l)) isLow = false;
    }
    const right = Math.min(len - 1, i + n);
    for (let j = i + 1; j <= right; j++) {
      if (hi < bars[j].h) isHigh = false;
      if (lo > bars[j].l) isLow = false;
    }
    const confirmed = i + n <= len - 1;
    if (isHigh) out.push({ kind: "high", index: i, t: bars[i].t, price: hi, confirmed, confirmedAt: confirmed ? i + n : null });
    if (isLow) out.push({ kind: "low", index: i, t: bars[i].t, price: lo, confirmed, confirmedAt: confirmed ? i + n : null });
  }
  return out;
}

export type TrendState = "up" | "down" | "sideways" | "weakening";

export const TREND_KO: Record<TrendState, string> = {
  up: "상승 구조",
  down: "하락 구조",
  sideways: "혼재·횡보",
  weakening: "상승 구조 약화",
};

export type TrendStructure = {
  /** null: fewer than two confirmed swing highs and lows. */
  state: TrendState | null;
  lastHigh: SwingPoint | null;
  prevHigh: SwingPoint | null;
  lastLow: SwingPoint | null;
  prevLow: SwingPoint | null;
  /** Up structure whose higher lows rise by less each time (ch05 rule 4, stage ②). */
  slowing: boolean;
  /** Unconfirmed candidates at the right edge (shown, never used). */
  candidates: SwingPoint[];
  text: string;
};

/**
 * HH/HL vs LH/LL on the last two confirmed swing highs and lows (ch05 rules 2–4):
 * - up: higher high and higher low, close still at/above the last swing low
 * - weakening: was up, but the close is below the last (higher) swing low —
 *   one break is not a reversal (rule 3), so it is its own state
 * - down: lower high and lower low
 * - sideways: anything else (higher high + lower low, lower high + higher low)
 */
export function trendStructure(bars: Bar[], close: number, n: number = SWING_ASSUMED.n, digits = 0): TrendStructure {
  const pts = swingPoints(bars, n);
  const conf = pts.filter((p) => p.confirmed);
  const highs = conf.filter((p) => p.kind === "high");
  const lows = conf.filter((p) => p.kind === "low");
  const lastHigh = highs.at(-1) ?? null;
  const prevHigh = highs.at(-2) ?? null;
  const lastLow = lows.at(-1) ?? null;
  const prevLow = lows.at(-2) ?? null;
  const candidates = pts.filter((p) => !p.confirmed);
  const f = (x: number) => x.toLocaleString("ko-KR", { maximumFractionDigits: digits });

  if (!lastHigh || !prevHigh || !lastLow || !prevLow)
    return { state: null, lastHigh, prevHigh, lastLow, prevLow, slowing: false, candidates, text: `확정 스윙 고점·저점 부족 (좌우 ${n}봉 기준)` };

  const hh = lastHigh.price > prevHigh.price;
  const hl = lastLow.price > prevLow.price;
  const lh = lastHigh.price < prevHigh.price;
  const ll = lastLow.price < prevLow.price;
  let state: TrendState = "sideways";
  if (hh && hl) state = close < lastLow.price ? "weakening" : "up";
  else if (lh && ll) state = "down";

  // Stage ② of the three-step reading: higher lows, but each rise smaller than the last.
  const low3 = lows.at(-3);
  const slowing = state === "up" && low3 != null && lastLow.price - prevLow.price < prevLow.price - low3.price;

  const word = state === "up" ? "고점↑·저점↑" : state === "down" ? "고점↓·저점↓" : state === "weakening" ? "고점↑·저점↑ 후 직전 저점 하회" : "혼재";
  const text =
    `스윙(좌우 ${n}봉) 고점 ${f(prevHigh.price)}→${f(lastHigh.price)}, 저점 ${f(prevLow.price)}→${f(lastLow.price)}: ${word}` +
    (slowing ? " (저점 상승 폭 둔화)" : "") +
    (state === "up" || state === "sideways"
      ? close < lastLow.price
        ? `. 종가가 직전 스윙 저점 ${f(lastLow.price)} 아래: 지지 이탈 관찰`
        : `. 직전 스윙 저점 ${f(lastLow.price)} 아래 종가 시 판단 수정`
      : "") +
    (state === "weakening" ? ". 한 번의 이탈은 하락 전환이 아님: 반등이 직전 고점을 못 넘고 저점이 더 낮아지는지 관찰" : "") +
    (state === "down" ? `. 직전 스윙 고점 ${f(lastHigh.price)} 위 종가 회복 전까지 하락 구조` : "");
  return { state, lastHigh, prevHigh, lastLow, prevLow, slowing, candidates, text };
}
