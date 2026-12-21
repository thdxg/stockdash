// The author's A–F moving-average position types (docs/chart-lessons/ch13).
// Close vs SMA 20/60/200, "above" means close >= SMA. Observation only:
// the type is not a buy/sell signal and is never changed by flows or derivatives.

import { sma, smaSeries } from "./indicators";

export type MaPositionCode = "A" | "B" | "C" | "D" | "E" | "F" | "watch" | "ignore" | "na";

export type MaPosition = {
  code: MaPositionCode;
  label: string;
  above20: boolean | null;
  above60: boolean | null;
  above200: boolean | null;
  sma20: number | null;
  sma60: number | null;
  sma200: number | null;
};

const TYPES: Record<string, { code: MaPositionCode; label: string }> = {
  "111": { code: "A", label: "A유형: 20·60·200일선 모두 위" },
  "011": { code: "B", label: "B유형: 20일선 아래, 60·200일선 위" },
  "101": { code: "C", label: "C유형: 20일선 위, 60일선 아래, 200일선 위" },
  "001": { code: "D", label: "D유형: 20·60일선 아래, 200일선 위" },
  "110": { code: "E", label: "E유형: 20·60일선 위, 200일선 아래" },
  "000": { code: "F", label: "F유형: 20·60·200일선 모두 아래" },
  "100": { code: "watch", label: "관심종목으로 관찰해야 한다 (20일선 위, 60·200일선 아래)" },
  "010": { code: "ignore", label: "관심 가질 필요가 없다 (20일선 아래, 60일선 위, 200일선 아래)" },
};

export function classifyMaPosition(closes: number[]): MaPosition {
  const close = closes.at(-1);
  const sma20 = sma(closes, 20);
  const sma60 = sma(closes, 60);
  const sma200 = sma(closes, 200);
  const above = (m: number | null) => (close == null || m == null ? null : close >= m);
  const a20 = above(sma20);
  const a60 = above(sma60);
  const a200 = above(sma200);
  if (a20 == null || a60 == null || a200 == null) {
    return {
      code: "na",
      label: "판정 불가 (200봉 미만)",
      above20: a20,
      above60: a60,
      above200: a200,
      sma20,
      sma60,
      sma200,
    };
  }
  const key = `${+a20}${+a60}${+a200}`;
  return { ...TYPES[key], above20: a20, above60: a60, above200: a200, sma20, sma60, sma200 };
}

// ---------------------------------------------------------------- duration and transitions (ch13 권장)

const KEY_TYPE: Record<string, MaPositionCode> = Object.fromEntries(Object.entries(TYPES).map(([k, v]) => [k, v.code]));

export type MaLine = "20" | "60" | "200";

export type MaTransition = {
  /** Date of the first close in the new type. */
  date: string;
  from: MaPositionCode;
  to: MaPositionCode;
  /** Which comparisons flipped, and what moved: the close crossing yesterday's average (price) or the average moving through an unchanged side (sma). */
  changed: { line: MaLine; nowAbove: boolean; cause: "price" | "sma" }[];
};

export type MaTypeHistory = {
  code: MaPositionCode;
  /** Confirmed sessions in the current type, today included. */
  days: number;
  /** First date of the current run. */
  since: string | null;
  /** The run started before the first classifiable bar (days is a lower bound: "N일 이상"). */
  capped: boolean;
  /** Type before the current run (null when capped or unclassifiable). */
  prev: MaPositionCode | null;
  /** Most recent first, within the lookback. */
  transitions: MaTransition[];
  lookback: number;
};

/**
 * How long the stock has been in its current A–F type and the recent changes, on
 * confirmed closes only. Observation, not a rule: nothing here says "N일 연속이면 매도".
 * @param dates confirmed bar dates (YYYY-MM-DD), same length as closes
 */
export function maTypeHistory(closes: number[], dates: string[], lookback = 250, maxTransitions = 8): MaTypeHistory {
  const n = closes.length;
  const s = { "20": smaSeries(closes, 20), "60": smaSeries(closes, 60), "200": smaSeries(closes, 200) };
  const bits = (i: number) => {
    const a = (["20", "60", "200"] as MaLine[]).map((l) => {
      const m = s[l][i];
      return m == null ? null : closes[i] >= m;
    });
    return a.some((x) => x == null) ? null : (a as boolean[]);
  };
  const typeAt = (i: number): MaPositionCode => {
    const b = bits(i);
    return b ? KEY_TYPE[b.map((x) => +x).join("")] : "na";
  };
  const code = n ? typeAt(n - 1) : "na";
  const empty: MaTypeHistory = { code, days: 0, since: null, capped: false, prev: null, transitions: [], lookback };
  if (code === "na") return empty;
  const start = Math.max(199, n - lookback);
  let days = 0;
  let i = n - 1;
  while (i >= start && typeAt(i) === code) {
    days++;
    i--;
  }
  const capped = i < start;
  const transitions: MaTransition[] = [];
  for (let j = n - 1; j > start && transitions.length < maxTransitions; j--) {
    const a = typeAt(j - 1);
    const b = typeAt(j);
    if (a === b || a === "na") continue;
    const pb = bits(j - 1)!;
    const nb = bits(j)!;
    const changed = (["20", "60", "200"] as MaLine[]).flatMap((l, k) => {
      if (pb[k] === nb[k]) return [];
      const prevSma = s[l][j - 1] as number;
      // Did the close alone cross yesterday's average? Then price moved; otherwise the average did.
      const priceCross = closes[j] >= prevSma !== pb[k];
      return [{ line: l, nowAbove: nb[k], cause: priceCross ? ("price" as const) : ("sma" as const) }];
    });
    transitions.push({ date: dates[j], from: a, to: b, changed });
  }
  return {
    code,
    days,
    since: capped ? null : dates[n - days],
    capped,
    prev: capped ? null : typeAt(n - days - 1),
    transitions,
    lookback,
  };
}

export const MA_SHORT: Record<MaPositionCode, string> = {
  A: "A",
  B: "B",
  C: "C",
  D: "D",
  E: "E",
  F: "F",
  watch: "관찰",
  ignore: "비관심",
  na: "판정 불가",
};

/** "B 12일째", "A 250일 이상", "B→A 전환 첫날" (days count confirmed closes). */
export function durationLabel(h: Pick<MaTypeHistory, "code" | "days" | "capped" | "prev">): string {
  if (h.code === "na") return "판정 불가";
  if (h.capped) return `${MA_SHORT[h.code]} ${h.days}일 이상`;
  if (h.days === 1 && h.prev) return `${MA_SHORT[h.prev]}→${MA_SHORT[h.code]} 전환 첫날`;
  return `${MA_SHORT[h.code]} ${h.days}일째`;
}
