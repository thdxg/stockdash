// Macro context: outside the book (CLAUDE.md "Analysis scope"). Pure functions
// only (no fetching, no Next imports) so scripts can check them.
//
// What this shows are observed facts about each series — where it sits against
// its own 20/60/200-day averages, how much it moved over 1/4/12 weeks, and where
// the last value falls in its own 1-year range. No direction is forecast.
//
// The three context flags are our own assumptions (가정값, tagged with
// RISK_BUDGET_ASSUMPTIONS_VERSION). They never change chart-layer outputs: the
// risk budget reads them next to the market stage, nothing else does.

import { RISK_BUDGET_ASSUMPTIONS_VERSION } from "../risk-budget/version";

export { RISK_BUDGET_ASSUMPTIONS_VERSION };

/** A daily series keyed by trading date ('YYYY-MM-DD'), ascending. */
export type Series = { dates: string[]; values: number[] };

/**
 * `yield`: values are percent yields, changes are shown in basis points (difference).
 * `level` / `ratio`: changes are shown in percent.
 */
export type MacroUnit = "yield" | "level" | "ratio";

export type MacroDef = {
  id: MacroId;
  label: string;
  unit: MacroUnit;
  /** Yahoo symbol, the two legs of a ratio (numerator / denominator), or a Naver bond code. */
  source: { symbol: string } | { ratio: [string, string] } | { naverBond: string };
  /** What the series stands for (a proxy is named as one). */
  note: string;
  digits: number;
};

export type MacroId = "us10y" | "us2y" | "dxy" | "usdkrw" | "hygIef" | "hygLqd" | "copperGold" | "wti" | "vix";

export const MACRO_DEFS: MacroDef[] = [
  { id: "us10y", label: "미 10년물 금리", unit: "yield", source: { symbol: "^TNX" }, note: "Yahoo ^TNX (%)", digits: 2 },
  {
    id: "us2y",
    label: "미 2년물 금리",
    unit: "yield",
    // Yahoo's 2YY=F returns one bar or a few months at random; Naver's bond page has ~300 daily closes.
    source: { naverBond: "US2YT=RR" },
    note: "네이버 증권 미국 국채 2년 (US2YT=RR, 뉴욕 17:05 종가, %)",
    digits: 2,
  },
  { id: "dxy", label: "달러 인덱스", unit: "level", source: { symbol: "DX-Y.NYB" }, note: "ICE DXY", digits: 2 },
  { id: "usdkrw", label: "원/달러", unit: "level", source: { symbol: "KRW=X" }, note: "Yahoo KRW=X (24시간 호가)", digits: 1 },
  {
    id: "hygIef",
    label: "HYG/IEF",
    unit: "ratio",
    source: { ratio: ["HYG", "IEF"] },
    note: "하이일드 회사채 ÷ 7–10년 국채 ETF 가격 비율 (신용 스프레드 대리지표: 낮아질수록 스프레드 확대 방향)",
    digits: 4,
  },
  {
    id: "hygLqd",
    label: "HYG/LQD",
    unit: "ratio",
    source: { ratio: ["HYG", "LQD"] },
    note: "하이일드 ÷ 투자등급 회사채 ETF 가격 비율 (신용 스프레드 대리지표)",
    digits: 4,
  },
  {
    id: "copperGold",
    label: "구리/금",
    unit: "ratio",
    source: { ratio: ["HG=F", "GC=F"] },
    note: "구리 선물(달러/파운드) ÷ 금 선물(달러/온스), 근월물 연결",
    digits: 5,
  },
  { id: "wti", label: "WTI", unit: "level", source: { symbol: "CL=F" }, note: "WTI 원유 선물 근월물 (달러/배럴)", digits: 2 },
  { id: "vix", label: "VIX", unit: "level", source: { symbol: "^VIX" }, note: "S&P 500 옵션 내재변동성 (향후 약 30일 기대 변동폭)", digits: 2 },
];

/** 1, 4 and 12 weeks in trading sessions. */
export const CHANGE_WINDOWS = [
  { key: "w1", label: "1주", sessions: 5 },
  { key: "w4", label: "4주", sessions: 20 },
  { key: "w12", label: "12주", sessions: 60 },
] as const;
export type ChangeKey = (typeof CHANGE_WINDOWS)[number]["key"];

export const PERCENTILE_WINDOW = 252;

export type MacroStat = {
  id: MacroId;
  label: string;
  unit: MacroUnit;
  note: string;
  digits: number;
  ok: boolean;
  error: string | null;
  last: number | null;
  lastDate: string | null;
  sessions: number;
  sma: Record<20 | 60 | 200, number | null>;
  /** close ≥ SMA (null when the average cannot be computed). */
  above: Record<20 | 60 | 200, boolean | null>;
  /** % change for level/ratio, bp difference for yields. */
  change: Record<ChangeKey, number | null>;
  /** Share of the last 252 sessions at or below the last value, 0–100; null when shorter. */
  percentile1y: number | null;
  spark: number[];
};

function smaLast(values: number[], n: number): number | null {
  if (values.length < n) return null;
  let s = 0;
  for (let i = values.length - n; i < values.length; i++) s += values[i];
  return s / n;
}

export function changeOver(values: number[], sessions: number, unit: MacroUnit): number | null {
  if (values.length <= sessions) return null;
  const last = values[values.length - 1];
  const past = values[values.length - 1 - sessions];
  if (!Number.isFinite(last) || !Number.isFinite(past)) return null;
  if (unit === "yield") return (last - past) * 100; // percentage points → basis points
  return past ? (last / past - 1) * 100 : null;
}

/** Percent of the last `window` values (last included) that are ≤ the last value. */
export function percentileRank(values: number[], window = PERCENTILE_WINDOW): number | null {
  if (values.length < window) return null;
  const w = values.slice(-window);
  const last = w[w.length - 1];
  return (w.filter((v) => v <= last).length / w.length) * 100;
}

export function macroStat(def: MacroDef, series: Series | null, error: string | null = null): MacroStat {
  const v = series?.values ?? [];
  const empty = { 20: null, 60: null, 200: null } as const;
  if (!series || v.length === 0) {
    return {
      id: def.id,
      label: def.label,
      unit: def.unit,
      note: def.note,
      digits: def.digits,
      ok: false,
      error: error ?? "데이터 없음",
      last: null,
      lastDate: null,
      sessions: 0,
      sma: { ...empty },
      above: { ...empty },
      change: { w1: null, w4: null, w12: null },
      percentile1y: null,
      spark: [],
    };
  }
  const last = v[v.length - 1];
  const sma = { 20: smaLast(v, 20), 60: smaLast(v, 60), 200: smaLast(v, 200) };
  const above = {
    20: sma[20] == null ? null : last >= sma[20],
    60: sma[60] == null ? null : last >= sma[60],
    200: sma[200] == null ? null : last >= sma[200],
  };
  const change = Object.fromEntries(CHANGE_WINDOWS.map((w) => [w.key, changeOver(v, w.sessions, def.unit)])) as Record<ChangeKey, number | null>;
  return {
    id: def.id,
    label: def.label,
    unit: def.unit,
    note: def.note,
    digits: def.digits,
    ok: true,
    error,
    last,
    lastDate: series.dates[series.dates.length - 1] ?? null,
    sessions: v.length,
    sma,
    above,
    change,
    percentile1y: percentileRank(v),
    spark: v.slice(-60),
  };
}

/** Ratio of two series on the dates both have (no filling or interpolation). */
export function ratioSeries(num: Series, den: Series): Series {
  const d = new Map(den.dates.map((x, i) => [x, den.values[i]]));
  const dates: string[] = [];
  const values: number[] = [];
  num.dates.forEach((x, i) => {
    const b = d.get(x);
    const a = num.values[i];
    if (b != null && b > 0 && Number.isFinite(a)) {
      dates.push(x);
      values.push(a / b);
    }
  });
  return { dates, values };
}

// ---------------------------------------------------------------- context flags (가정값)

/**
 * Context flag thresholds. Our own assumptions, not from the book and not
 * validated; changing a number means bumping RISK_BUDGET_ASSUMPTIONS_VERSION.
 */
export const FLAG_ASSUMED = {
  /** 신용 스트레스: HYG/IEF below its 60-day average AND its 4-week change at or below this (%). */
  creditChange4wPct: -1.5,
  /** 달러 급등: 원/달러 1-week change at or above this (%)… */
  krwChange1wPct: 1.5,
  /** …or 4-week change at or above this (%). */
  krwChange4wPct: 3.0,
  /** 금리 급변: |미 10년물 1-week change| at or above this (bp)… */
  rateChange1wBp: 20,
  /** …or |4-week change| at or above this (bp). */
  rateChange4wBp: 40,
} as const;

export type ContextFlagId = "credit" | "dollar" | "rates";
export const CONTEXT_FLAG_KO: Record<ContextFlagId, string> = {
  credit: "신용 스트레스",
  dollar: "달러 급등",
  rates: "금리 급변",
};

/** raised: the rule holds; clear: it does not; unknown: data missing (never read as "clear"). */
export type FlagStatus = "raised" | "clear" | "unknown";

export type ContextFlag = {
  id: ContextFlagId;
  label: string;
  status: FlagStatus;
  /** The rule in words, with its thresholds. */
  rule: string;
  /** The observed numbers the rule was checked against. */
  observed: string;
};

const sg = (x: number, d = 1) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(d)}`;

export function contextFlags(stats: MacroStat[], a: typeof FLAG_ASSUMED = FLAG_ASSUMED): ContextFlag[] {
  const by = (id: MacroId) => stats.find((s) => s.id === id);

  const credit = by("hygIef");
  const cChg = credit?.change.w4 ?? null;
  const cBelow = credit?.above[60] == null ? null : !credit.above[60];
  const creditFlag: ContextFlag = {
    id: "credit",
    label: CONTEXT_FLAG_KO.credit,
    status: cChg == null || cBelow == null ? "unknown" : cBelow && cChg <= a.creditChange4wPct ? "raised" : "clear",
    rule: `HYG/IEF 비율이 60일선 아래이고 4주 변화 ≤ ${a.creditChange4wPct}%`,
    observed:
      cChg == null || cBelow == null
        ? "HYG/IEF 데이터 부족"
        : `HYG/IEF 60일선 ${cBelow ? "아래" : "위"}, 4주 ${sg(cChg, 2)}%`,
  };

  const krw = by("usdkrw");
  const k1 = krw?.change.w1 ?? null;
  const k4 = krw?.change.w4 ?? null;
  const dollarFlag: ContextFlag = {
    id: "dollar",
    label: CONTEXT_FLAG_KO.dollar,
    status:
      k1 == null && k4 == null
        ? "unknown"
        : (k1 != null && k1 >= a.krwChange1wPct) || (k4 != null && k4 >= a.krwChange4wPct)
          ? "raised"
          : k1 == null || k4 == null
            ? "unknown"
            : "clear",
    rule: `원/달러 1주 변화 ≥ +${a.krwChange1wPct}% 또는 4주 변화 ≥ +${a.krwChange4wPct}%`,
    observed: `원/달러 1주 ${k1 == null ? "—" : `${sg(k1, 2)}%`}, 4주 ${k4 == null ? "—" : `${sg(k4, 2)}%`}`,
  };

  const y = by("us10y");
  const r1 = y?.change.w1 ?? null;
  const r4 = y?.change.w4 ?? null;
  const ratesFlag: ContextFlag = {
    id: "rates",
    label: CONTEXT_FLAG_KO.rates,
    status:
      r1 == null && r4 == null
        ? "unknown"
        : (r1 != null && Math.abs(r1) >= a.rateChange1wBp) || (r4 != null && Math.abs(r4) >= a.rateChange4wBp)
          ? "raised"
          : r1 == null || r4 == null
            ? "unknown"
            : "clear",
    rule: `미 10년물 |1주 변화| ≥ ${a.rateChange1wBp}bp 또는 |4주 변화| ≥ ${a.rateChange4wBp}bp (상승·하락 모두)`,
    observed: `미 10년물 1주 ${r1 == null ? "—" : `${sg(r1, 0)}bp`}, 4주 ${r4 == null ? "—" : `${sg(r4, 0)}bp`}`,
  };

  return [creditFlag, dollarFlag, ratesFlag];
}

/** 10Y − 2Y on the latest date both have, in percentage points (an observation only). */
export function curveSpread(stats: MacroStat[]): { value: number; date: string } | null {
  const a = stats.find((s) => s.id === "us10y");
  const b = stats.find((s) => s.id === "us2y");
  if (a?.last == null || b?.last == null || !a.lastDate || !b.lastDate) return null;
  return { value: a.last - b.last, date: a.lastDate < b.lastDate ? a.lastDate : b.lastDate };
}
