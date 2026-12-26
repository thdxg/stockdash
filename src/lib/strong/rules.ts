// 강한종목발굴 (Korea only): a daily list of stocks that beat the market, with a
// volume increase and a breakout. The rules come from 임감독's videos as the owner
// settled them on 2026-12-26 (five required conditions, three reference ones).
//
// A separate strategy from 추천종목 (chart decisions): neither list filters, ranks or explains the
// other. scripts/check-strong.ts fails if the two sides import each other.
//
// Outside the book: this is NOT 「차트로 결정한다」. It reads price bars only and never
// changes A–F types, wait flags or 매수 검토/관망/배제. Every number is a 가정값 tagged
// STRONG_ASSUMPTIONS_VERSION; changing one means a new version.
//
// Pure: no network, no database (scripts/check-strong.ts).

import type { Bar } from "../market-data";

export const STRONG_ASSUMPTIONS_VERSION = "강한종목 가정값 v1";

export const STRONG_ASSUMED = {
  /** 거래대금 ÷ mean of the 20 sessions before it (required). */
  minValueRatio: 1.5,
  /** Sessions of the average trading value and of the closing high that must be beaten. */
  lookback: 20,
  /** Daily return minus the index's, at least (reference). */
  minDayExcess: 0.03,
  /** Closing low window and the 초기 후보 / 늦음 line (label only, never a filter). */
  lowWindow: 60,
  earlyMax: 0.5,
  /** 대형 / 중소형 line in KRW, and the list size of each. */
  largeCap: 5_000_000_000_000,
  perTier: 15,
} as const;

export const STRONG_REQUIRED = ["value", "rs5", "rs20", "ma5", "high20"] as const;
export const STRONG_SIGNALS = [...STRONG_REQUIRED, "day", "foreign"] as const;
export type StrongSignal = (typeof STRONG_SIGNALS)[number];

export const STRONG_SIGNAL_KO: Record<StrongSignal, { short: string; label: string }> = {
  value: { short: "거래대금", label: "거래대금이 앞선 20거래일 평균의 1.5배 이상" },
  rs5: { short: "5일 강세", label: "5일 상승률이 시장보다 높음" },
  rs20: { short: "20일 강세", label: "20일 상승률이 시장보다 높음" },
  ma5: { short: "5일선 위", label: "종가가 오르는 5일선 위" },
  high20: { short: "20일 고점", label: "앞선 20거래일 최고 종가 돌파" },
  day: { short: "당일 강세", label: "당일 상승률이 시장보다 3%p 이상 높음" },
  foreign: { short: "외국인", label: "외국인 5거래일 순매수" },
};

export type StrongFacts = {
  /** Trading date of the confirmed bar the facts are from. */
  date: string;
  /** null = not checked (never counted as met). */
  signals: Record<StrongSignal, boolean | null>;
  /** Signals met, required and reference together. */
  n: number;
  close: number;
  dayChange: number;
  /** Excess returns vs the stock's index, as fractions (0.03 = 3%p). */
  dayExcess: number;
  excess5: number;
  excess20: number;
  valueRatio: number;
  /** Close ÷ closing low of the last 60 sessions − 1. */
  fromLow: number;
  early: boolean;
};

/**
 * The facts on the last confirmed bar, or null when they cannot be computed (short
 * history, no trading that day, or the index lacks one of the dates).
 * `bars` and `index` are confirmed daily bars, oldest first. Index closes are matched
 * by date, so a halted stock's gaps do not shift its comparison window.
 */
export function strongFacts(bars: Bar[], index: Bar[], foreign5d: number | null = null): StrongFacts | null {
  const L = STRONG_ASSUMED.lookback;
  const i = bars.length - 1;
  if (i < L) return null;
  const last = bars[i];
  if (!(last.v > 0) || !(last.c > 0)) return null;
  const indexClose = new Map(index.map((b) => [dayKey(b.t), b.c]));
  const excess = (n: number): number | null => {
    const from = bars[i - n];
    const m0 = indexClose.get(dayKey(from.t));
    const m1 = indexClose.get(dayKey(last.t));
    if (!m0 || !m1 || !(from.c > 0)) return null;
    return last.c / from.c - m1 / m0;
  };
  const dayExcess = excess(1);
  const excess5 = excess(5);
  const excess20 = excess(20);
  if (dayExcess == null || excess5 == null || excess20 == null) return null;

  const before = bars.slice(i - L, i);
  const avgValue = before.reduce((s, b) => s + b.c * b.v, 0) / L;
  if (!(avgValue > 0)) return null;
  const valueRatio = (last.c * last.v) / avgValue;
  const mean5 = (end: number) => bars.slice(end - 4, end + 1).reduce((s, b) => s + b.c, 0) / 5;
  const ma5 = mean5(i);
  const low = Math.min(...bars.slice(-STRONG_ASSUMED.lowWindow).map((b) => b.c));
  const fromLow = last.c / low - 1;

  const signals: StrongFacts["signals"] = {
    value: valueRatio >= STRONG_ASSUMED.minValueRatio,
    rs5: excess5 > 0,
    rs20: excess20 > 0,
    ma5: last.c > ma5 && ma5 > mean5(i - 1),
    high20: last.c > Math.max(...before.map((b) => b.c)),
    day: dayExcess >= STRONG_ASSUMED.minDayExcess,
    foreign: foreign5d == null ? null : foreign5d > 0,
  };
  return {
    date: dayKey(last.t),
    signals,
    n: countSignals(signals),
    close: last.c,
    dayChange: last.c / bars[i - 1].c - 1,
    dayExcess,
    excess5,
    excess20,
    valueRatio,
    fromLow,
    early: fromLow <= STRONG_ASSUMED.earlyMax,
  };
}

const countSignals = (s: StrongFacts["signals"]) => STRONG_SIGNALS.filter((k) => s[k] === true).length;
const dayKey = (t: number) => new Date(t * 1000).toISOString().slice(0, 10);

export type StrongInput = {
  symbol: string;
  name: string;
  /** Market cap in KRW when the universe was refreshed; null = unknown. */
  marketCap: number | null;
  themes: string[];
  facts: StrongFacts | null;
};

export type StrongTier = "large" | "mid";
export const STRONG_TIER_KO: Record<StrongTier, string> = { large: "대형주", mid: "중소형주" };

export type StrongPick = Omit<StrongInput, "facts"> & StrongFacts & { tier: StrongTier; rank: number };

export type StrongList = {
  version: string;
  /** Stocks whose conditions could be computed. */
  scanned: number;
  /** Universe members left out (no or stale bars, short history, no trading). */
  skipped: number;
  /** Met the five required conditions, before the per-tier cap. */
  passed: number;
  picks: StrongPick[];
  /** Met them too, ranked after the cap. Missing on snapshots stored before it was kept. */
  rest?: StrongPick[];
  /** Trading date of the list (last confirmed close); null when nothing could be computed. */
  tradeDate?: string | null;
};

/** What the ranking needs of a stock that met the required conditions. */
type Ranked = Pick<StrongPick, "tier" | "n" | "dayExcess" | "rank">;

/** Per tier: more signals first, then the stronger day. `picks` = within the cap, `rest` = after it. */
export function rankStrong<T extends Omit<Ranked, "rank">>(rows: T[]): { picks: (T & { rank: number })[]; rest: (T & { rank: number })[] } {
  const ranked = (["large", "mid"] as const).flatMap((tier) =>
    rows
      .filter((r) => r.tier === tier)
      .sort((a, b) => b.n - a.n || b.dayExcess - a.dayExcess)
      .map((r, i) => ({ ...r, rank: i + 1 })),
  );
  return { picks: ranked.filter((r) => r.rank <= STRONG_ASSUMED.perTier), rest: ranked.filter((r) => r.rank > STRONG_ASSUMED.perTier) };
}

/** Net 5-session foreign buying by symbol; null or absent = 미확인. */
export type ForeignFlows = Map<string, number | null>;

/** Sets the foreign signal where a value is known; without one the stock keeps what it had. */
export function withForeign<T extends Pick<StrongPick, "symbol" | "signals" | "n">>(rows: T[], flows: ForeignFlows): T[] {
  return rows.map((r) => {
    const v = flows.get(r.symbol);
    if (v == null) return r;
    const signals = { ...r.signals, foreign: v > 0 };
    return { ...r, signals, n: countSignals(signals) };
  });
}

/** The list with known foreign flows applied: same required conditions, re-ranked. */
export function applyForeign(list: StrongList, flows: ForeignFlows): StrongList {
  return { ...list, ...rankStrong(withForeign([...list.picks, ...(list.rest ?? [])], flows)) };
}

/** Required conditions, then per tier: more signals first, then the stronger day. */
export function strongList(rows: StrongInput[]): StrongList {
  const scanned = rows.filter((r): r is StrongInput & { facts: StrongFacts } => r.facts != null);
  const passed = scanned.filter((r) => STRONG_REQUIRED.every((k) => r.facts.signals[k] === true));
  const ranked = rankStrong(
    passed.map(({ facts, ...r }) => ({ ...r, ...facts, tier: ((r.marketCap ?? 0) >= STRONG_ASSUMED.largeCap ? "large" : "mid") as StrongTier })),
  );
  const tradeDate = scanned.reduce<string | null>((max, r) => (max == null || r.facts.date > max ? r.facts.date : max), null);
  return { version: STRONG_ASSUMPTIONS_VERSION, scanned: scanned.length, skipped: rows.length - scanned.length, passed: passed.length, ...ranked, tradeDate };
}

/**
 * What the rule did on past data (2026-09-11 ~ 12-24, myMoney daily snapshots, measured
 * outside this app). Shown so the list is not read as a validated signal.
 */
export const STRONG_RECORD = {
  period: "2026-09-11 ~ 12-24",
  hits: 16,
  mentioned: 24,
  excess5: -0.75,
  excess20: -2.89,
} as const;
