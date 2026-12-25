// Daily trend analysis following 「차트로 결정한다」 (docs/chart-lessons).
//
// - Signals use confirmed daily closes only. An intraday bar is "장중 잠정":
//   shown as the current price, never fed into a signal (ch09).
// - Price position = the author's A–F types on SMA 20/60/200 with close >= SMA
//   meaning "above" (ch13). It is an observation, not a buy signal.
// - The output per stock is a decision (매수 검토 / 관망 / 배제) with reasons,
//   wait flags (ch25) and 재검토 조건. A negative market stage overrides any
//   stock-level evidence for new buys (ch02).
// - The 0–100 score is secondary and every threshold below is a 가정값
//   (illustrative / unvalidated assumption), surfaced as such in the UI.

import type { Bar, History } from "./market-data";
import { atr, change, macd, mean, median, rsi, smaSeries, smaSlope, volatility } from "./indicators";
import { SWING_ASSUMED, trendStructure, type TrendState } from "./swing";
import { classifyMaPosition, maTypeHistory, type MaPosition, type MaPositionCode, type MaTypeHistory } from "./ma-position";
import { nearEvents, offsetLabel, upcomingEvents, type NearEvent } from "./events/classify";
import { conflicts, leadership, type Leadership } from "./chart-facts";
import { EVENT_KIND_KO, type AlertLevel, type CoverageStatus, type RiskTag, type StockEvents } from "./events/types";

// ---------------------------------------------------------------- 가정값

/** Version tag shown next to every score/threshold ("가정값·미검증"). */
export const ASSUMPTIONS_VERSION = "가정값 v7";

/**
 * Every number the rules below use. None of these is validated (ch29): they are
 * the author's teaching examples or our own placeholders.
 */
export const ASSUMED = {
  /** SMA slope: change of the average over this many sessions. */
  slopeLookback: 5,
  /** |slope| below this counts as flat (횡보), neither rising nor falling. */
  flatSlope: 0.001,
  /** 20일선 이격률 above this → "이격 과다" (the author sets no cutoff). */
  extendedDist20: 0.1,
  /** Close crossing SMA20 this many times in `crossLookback` sessions → trend unclear. */
  crossLookback: 20,
  maxCrosses: 4,
  /** Swing highs/lows: 좌우 N봉 (ch05, the book's example N = 3). Replaces the v3 20-day windows. */
  swingN: SWING_ASSUMED.n,
  /** Failed breakouts: intraday above the prior N-day closing high, close back below. */
  breakoutLookback: 20,
  maxFailedBreakouts: 3,
  /** Late stage: closes in the lower third of the day's range, out of the last 5 sessions. */
  lateStageLowerCloses: 3,
  /** Minimum 20-day median trading value (price × volume). The author sets no cutoff. */
  minTradingValue: { USD: 10_000_000, KRW: 3_000_000_000 } as Record<string, number>,
  /**
   * Stop (pullback low or last confirmed swing low) farther than this below the close →
   * "손절 거리 과대" (ch03, ch32: a good stock is not a trade when the stop is too far). v6.
   */
  maxStopDistance: 0.15,
  /** Trailing sessions with zero volume and an unchanged close → "거래정지·체결 없음 추정" (ch19). v6. */
  noTradeDays: 1,
  /** Planned reward/risk below this → "손익비 불리". */
  minRewardRisk: 1,
  /** "Resistance" = highest close of the prior N sessions; breakout needs RVOL ≥ this. */
  resistanceLookback: 60,
  breakoutRvol: 2,
  /** Pullback candidate (ch21). */
  pullback: {
    highLookback: 30, // where to look for the recent swing high
    advanceWindow: 40, // sessions before that high to find the advance's start
    minAdvance: 0.1, // prior advance of at least +10%
    minDepth: 0.03, // pulled back at least 3% from the high (closing basis)
    maxDepth: 0.2, // and at most 20%
    nearMa: 0.03, // close within ±3% of SMA20 or SMA60
    maxVolContraction: 1, // pullback avg volume ≤ advance avg volume
  },
  /**
   * Event wait flag (ch25 #9): a 실적 or major disclosure (유상증자, CB/BW, 최대주주 변경,
   * 주식담보) within this many trading days of the last confirmed close → 관망.
   */
  eventWindowDays: 3,
  /** High-volatility warning (ch16): ATR% at or above this universe percentile … */
  highAtrPercentile: 80,
  /** … with a major event scheduled within this many trading days ahead. */
  eventWarnDays: 10,
  /** Sector trading value: top member's share at or above this → "쏠림" note (ch32; the author gives no number). */
  sectorConcentration: 0.5,
  /** Sector stance by rank: top/bottom N with these score bounds. */
  stance: { topN: 3, minTopScore: 55, maxBottomScore: 50 },
} as const;

// ---------------------------------------------------------------- types

export const RS_WINDOWS = [5, 20, 60, 120, 252] as const;
export type RsWindow = (typeof RS_WINDOWS)[number];

/**
 * Relative strength over one window. Two different measures, never mixed (ch12):
 * - excess: R_stock − R_bench, a fraction shown as %p ((R_s − R_b) × 100)
 * - ratio: (P_t/P_t−n) / (B_t/B_t−n) − 1, a fraction shown as %
 * Both null when either series is shorter than the window (no pro-rating).
 */
export type RsValue = {
  excess: number | null;
  ratio: number | null;
  /** The stock's own return over the window, shown beside RS: RS ≠ 절대 수익 (ch12, ch25). */
  abs?: number | null;
};
export type RsTable = Record<RsWindow, RsValue>;

export type Pullback = {
  candidate: boolean;
  highClose: number; // recent swing high (closing basis)
  highDaysAgo: number;
  advance: number; // prior advance into that high, fraction
  depth: number; // close / highClose − 1 (≤ 0)
  low: number; // lowest low since the high (confirmed bars only)
  stopDistance: number; // close / low − 1: distance to the pullback low
  volContraction: number | null; // avg volume since high ÷ avg volume during the advance
  nearMa: "20" | "60" | null;
  checks: { label: string; ok: boolean | null }[];
};

export type Metrics = {
  price: number; // latest price; may be a provisional intraday value
  provisional: boolean; // last bar is 장중 잠정 (excluded from all signals)
  close: number; // last confirmed daily close: signals use this
  closeTime: number; // unix seconds of that bar
  bars: number; // confirmed bars available
  change1d: number | null; // latest price vs previous confirmed close
  change1w: number | null; // 5 sessions
  change1m: number | null; // 20 sessions
  change3m: number | null; // 60 sessions
  change6m: number | null; // 120 sessions
  changeYtd: number | null;
  sma20: number | null;
  sma60: number | null;
  sma200: number | null;
  slope20: number | null; // SMA change over ASSUMED.slopeLookback sessions
  slope60: number | null;
  slope200: number | null;
  position: MaPosition;
  /** Days in the current A–F type and recent transitions (ch13), confirmed closes. */
  typeHistory: MaTypeHistory;
  dist20: number | null; // 이격률: close / SMA20 − 1
  dist60: number | null;
  dist200: number | null;
  rsi: number | null;
  macdHist: number | null;
  macdRising: boolean;
  high52: number; // highest close of the last 252 sessions (closing basis, incl. today)
  low52: number; // lowest close of the last 252 sessions
  fromHigh: number; // close / high52 − 1 (≤ 0)
  priorHigh252: number | null; // highest close of the 252 sessions before today
  isNewHigh: boolean | null; // close ≥ priorHigh252 (52주 종가 신고가); null if < 253 bars
  isNewLow: boolean | null; // close ≤ lowest of the prior 252 closes
  vol20: number | null; // annualized
  atr14: number | null; // Wilder ATR(14), gaps included
  atrPct: number | null; // atr14 / close
  volumeRatio: number | null; // last confirmed volume ÷ mean of the prior 20 (today excluded)
  volumeRatioMedian: number | null; // ÷ median of the prior 20
  tradingValue20: number | null; // median of close × volume over the last 20 confirmed sessions
  closeLocation: number | null; // (c − l) / (h − l) of the last confirmed bar
  breakoutOnVolume: boolean; // close above the prior 60-session closing high with RVOL ≥ 2
  breakdownOnVolume: boolean; // close below the prior 60-session closing low with RVOL ≥ 2
  swingLow: number | null; // last confirmed swing low (좌우 N봉, bar low)
  swingHigh: number | null; // last confirmed swing high (bar high)
  structure: TrendState | null; // HH/HL vs LH/LL on confirmed swings (ch05)
  structureText: string;
  /** Nearest level above the close: last swing high or the 52-week closing high (ch26 first target). */
  firstResistance: { price: number; label: string } | null;
  smaCrosses20: number | null; // close crossed SMA20 this many times in 20 sessions
  failedBreakouts: number | null; // in the last 20 sessions; 0 once a breakout holds
  lowerThirdCloses: number | null; // of the last 5 sessions
  rs: RsTable; // vs benchmark
  rsSector: RsTable | null; // vs sector ETF
  pullback: Pullback | null;
  /** Structural stop the decision uses (pullback low, else last confirmed swing low) and its distance. */
  stop: number | null;
  stopDistance: number | null; // close / stop − 1; null when no stop below the close
  noTradeDays: number; // trailing zero-volume, unchanged-close sessions (거래정지·체결 없음 추정)
  tradingValueTrend: number | null; // 5-session ÷ 20-session median trading value
  leadership: { id: Leadership; detail: string };
};

export type Decision = "review" | "wait" | "exclude";

export type WaitFlagId =
  | "insufficientData"
  | "trendUnclear"
  | "extended"
  | "supportBroken"
  | "failedBreakouts"
  | "lateStage"
  | "bearRally"
  | "marketConflict"
  | "sectorWeak"
  | "weakRS"
  | "illiquid"
  | "poorRR"
  | "stopDistance"
  | "event"
  | "tradingRisk";

export type WaitFlag = { id: WaitFlagId; label: string; detail: string; recheck: string };

export type StockDecision = {
  decision: Decision;
  summary: string;
  flags: WaitFlag[]; // reasons to wait (ch25)
  recheck: string[]; // 재검토 조건, one per flag
  marketOverride: boolean; // the market stage alone forced 관망
  /** Disclosure coverage the decision was made with; null = the events layer was not consulted. */
  eventCheck: CoverageStatus | null;
};

/** What the chart layer reads from the events layer (outside the book) for one stock. */
export type EventContext = {
  coverage: CoverageStatus;
  near: NearEvent[]; // major events within ASSUMED.eventWindowDays
  halted: boolean | null;
  managed: boolean | null;
  alert: AlertLevel | null; // null = 미확인
};

/** Event facts carried with each analysis (screener/picks badges, stock page). */
export type EventSummary = {
  coverage: CoverageStatus;
  note: string;
  near: NearEvent[];
  upcoming: NearEvent[]; // major events within ASSUMED.eventWarnDays ahead
  risk: RiskTag[];
};

export type MarketStage = "active" | "reduce" | "hold";

export type ScoreParts = {
  structure: number; // /40 price position + slope
  relative: number; // /30 RS vs benchmark
  momentum: number; // /10 MACD histogram sign
  participation: number; // /10 volume at resistance/support
  sector: number; // /10 sector score
};

export const SCORE_MAX: Record<keyof ScoreParts, number> = {
  structure: 40,
  relative: 30,
  momentum: 10,
  participation: 10,
  sector: 10,
};

export type Stance = "Overweight" | "Neutral" | "Underweight";

export type StockAnalysis = Metrics & {
  symbol: string;
  name: string;
  currency: string;
  benchmarkLabel: string;
  sectorId: string | null;
  sectorName: string | null;
  sectorEtf: string | null;
  technicalScore: number; // 0–100 without the sector part rescaled (가정값)
  score: number; // 0–100 (가정값·미검증), secondary to `decision`
  parts: ScoreParts;
  decision: StockDecision;
  stage: MarketStage | null; // stage of this stock's own benchmark index
  rsPct: Record<RsWindow, number | null>; // percentile of the window return within the universe
  rsN: Record<RsWindow, number>; // population size per window
  reasons: string[]; // supporting facts
  risks: string[]; // facts to be careful about
  conflicts: string[]; // evidence pointing the other way (ch26), listed apart from reasons
  spark: number[];
  events: EventSummary | null; // null = events layer not consulted
  atrPctPct: number | null; // percentile of atrPct within the universe
  volEventWarning: string | null; // high ATR% + scheduled event (ch16), a warning only
};

export type BreadthValue = {
  value: number | null; // share of stocks with close ≥ SMA, 0–1
  change5: number | null; // change over 5 sessions, fraction (×100 = %p)
  n: number; // stocks with enough history
  excluded: number; // stocks without enough history
};

export type Breadth = {
  universe: number; // tracked stocks (ETFs excluded)
  b20: BreadthValue;
  b60: BreadthValue;
  b200: BreadthValue;
  advancers: number;
  decliners: number;
  unchanged: number;
  newHighs: number; // 52주 종가 신고가 (close ≥ prior 252-session max close)
  newLows: number;
  highLowEligible: number; // stocks with ≥ 253 confirmed bars
  /** A–F type counts across the universe (ch13): a distribution, not a score. */
  types?: Partial<Record<MaPositionCode, number>>;
};

export type SectorAnalysis = Metrics & {
  id: string;
  name: string;
  etf: string;
  score: number; // 가정값
  stance: Stance;
  rank: number;
  breadth: Breadth;
  avgStockScore: number | null;
  /**
   * 거래대금 집중도 (ch32 필수): the largest member's share of the sector's 20-session trading value.
   * A sector "strong" on one stock is that stock, not the sector. Shown, never scored.
   */
  concentration: { symbol: string; name: string; share: number; concentrated: boolean } | null;
  reasons: string[];
  spark: number[];
};

export type IndexState = {
  symbol: string;
  label: string;
  stage: MarketStage;
  close: number;
  provisional: boolean;
  position: MaPosition;
  slope20: number | null;
  slope60: number | null;
  slope200: number | null;
  change20: number | null;
  swing: TrendState | null;
  swingText: string | null;
  facts: string[];
};

export type Regime = {
  stage: MarketStage; // stage of the primary benchmark
  indexes: IndexState[];
  breadth: Breadth;
  volatility: { label: string; value: number; text: string } | null;
  warnings: string[];
};

// ---------------------------------------------------------------- helpers

const pct = (x: number, d = 1) => `${x >= 0 ? "+" : ""}${(x * 100).toFixed(d)}%`;
const pp = (x: number, d = 1) => `${x >= 0 ? "+" : ""}${(x * 100).toFixed(d)}%p`;
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const lerp = (x: number, x0: number, x1: number, max: number) => clamp(((x - x0) / (x1 - x0)) * max, 0, max);

const DATE_FMT = {
  kr: new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }),
  us: new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }),
};

/** Bars without a provisional intraday bar. */
function confirmed(h: History): Bar[] {
  return h.provisional ? h.bars.slice(0, -1) : h.bars;
}

/** `other`'s confirmed closes up to the date of `ref`'s last confirmed bar. */
function alignedCloses(refLast: number, other: History): number[] {
  const cut = refLast + 12 * 3600;
  return confirmed(other)
    .filter((b) => b.t <= cut)
    .map((b) => b.c);
}

function rsTable(closes: number[], bench: number[] | null): RsTable {
  const out = {} as RsTable;
  for (const n of RS_WINDOWS) {
    const rs = change(closes, n);
    const rb = bench ? change(bench, n) : null;
    out[n] =
      rs != null && rb != null
        ? { excess: rs - rb, ratio: (1 + rs) / (1 + rb) - 1, abs: rs }
        : { excess: null, ratio: null, abs: rs };
  }
  return out;
}

function ytdChange(bars: Bar[]): number | null {
  const last = bars.at(-1);
  if (!last) return null;
  const year = new Date(last.t * 1000).getUTCFullYear();
  const startIdx = bars.findIndex((b) => new Date(b.t * 1000).getUTCFullYear() === year);
  if (startIdx <= 0) return null;
  return last.c / bars[startIdx - 1].c - 1; // vs the last close of the prior year
}

function computePullback(
  cb: Bar[],
  m: Pick<Metrics, "dist20" | "dist60" | "slope60" | "position">,
): Pullback | null {
  const P = ASSUMED.pullback;
  const n = cb.length;
  if (n < P.highLookback + P.advanceWindow) return null;
  let iH = n - P.highLookback;
  for (let i = iH; i < n; i++) if (cb[i].c >= cb[iH].c) iH = i;
  const highClose = cb[iH].c;
  let iL = Math.max(0, iH - P.advanceWindow);
  for (let i = iL; i <= iH; i++) if (cb[i].c < cb[iL].c) iL = i;
  const close = cb[n - 1].c;
  const since = cb.slice(iH + 1);
  const low = since.length ? Math.min(...since.map((b) => b.l)) : cb[n - 1].l;
  const advance = highClose / cb[iL].c - 1;
  const depth = close / highClose - 1;
  const advVol = mean(cb.slice(iL + 1, iH + 1).map((b) => b.v));
  const pbVol = mean(since.map((b) => b.v));
  const volContraction = advVol && pbVol != null && since.length ? pbVol / advVol : null;
  const nearMa =
    m.dist20 != null && Math.abs(m.dist20) <= P.nearMa
      ? "20"
      : m.dist60 != null && Math.abs(m.dist60) <= P.nearMa
        ? "60"
        : null;
  const checks: Pullback["checks"] = [
    { label: `선행 상승 ${pct(P.minAdvance, 0)} 이상 (실제 ${pct(advance)})`, ok: advance >= P.minAdvance },
    {
      label: `고점 대비 조정 ${(P.minDepth * 100).toFixed(0)}~${(P.maxDepth * 100).toFixed(0)}% (실제 ${pct(depth)}, 종가 기준)`,
      ok: -depth >= P.minDepth && -depth <= P.maxDepth,
    },
    {
      label: `20일선 또는 60일선 ±${(P.nearMa * 100).toFixed(0)}% 이내${nearMa ? ` (${nearMa}일선)` : ""}`,
      ok: nearMa != null,
    },
    {
      label: `조정 중 평균 거래량 ≤ 상승기 평균의 ${P.maxVolContraction}배${volContraction != null ? ` (실제 ${volContraction.toFixed(2)}배)` : ""}`,
      ok: volContraction == null ? null : volContraction <= P.maxVolContraction,
    },
    { label: "60일선 기울기 상승", ok: m.slope60 == null ? null : m.slope60 > 0 },
    { label: "200일선 위 (장기 구조 유지)", ok: m.position.above200 },
  ];
  return {
    candidate: checks.every((c) => c.ok === true),
    highClose,
    highDaysAgo: n - 1 - iH,
    advance,
    depth,
    low,
    stopDistance: close / low - 1,
    volContraction,
    nearMa,
    checks,
  };
}

// ---------------------------------------------------------------- metrics

/**
 * Metrics on confirmed daily bars. `bench` gives RS vs the market benchmark,
 * `sectorEtf` RS vs the stock's sector.
 */
export function computeMetrics(h: History, bench?: History, sectorEtf?: History): Metrics {
  const cb = confirmed(h);
  const all = cb.length ? cb : h.bars; // a brand-new listing with only a provisional bar
  const closes = all.map((b) => b.c);
  const vols = all.map((b) => b.v);
  const n = closes.length;
  const last = all[n - 1];
  const close = last.c;
  const price = h.bars[h.bars.length - 1].c;

  const position = classifyMaPosition(closes);
  const fmt = DATE_FMT[h.currency === "KRW" ? "kr" : "us"];
  const typeHistory = maTypeHistory(
    closes,
    all.map((b, i) => (i >= n - 260 ? fmt.format(new Date(b.t * 1000)) : "")),
  );
  const { sma20, sma60, sma200 } = position;
  const dist = (s: number | null) => (s ? close / s - 1 : null);
  const m = macd(closes);

  const window = closes.slice(-252);
  const high52 = Math.max(...window);
  const low52 = Math.min(...window);
  const prior = n > 252 ? closes.slice(n - 253, n - 1) : null;
  const priorHigh252 = prior ? Math.max(...prior) : null;
  const priorLow252 = prior ? Math.min(...prior) : null;

  const prevVols = vols.slice(-21, -1);
  const avgVol = prevVols.length === 20 ? mean(prevVols) : null;
  const medVol = prevVols.length === 20 ? median(prevVols) : null;
  const volumeRatio = avgVol ? vols[n - 1] / avgVol : null;
  const volumeRatioMedian = medVol ? vols[n - 1] / medVol : null;
  const tradingValue20 = n >= 20 ? median(all.slice(-20).map((b) => b.c * b.v)) : null;
  const tradingValue5 = n >= 5 ? median(all.slice(-5).map((b) => b.c * b.v)) : null;
  let noTradeDays = 0;
  for (let i = n - 1; i > 0 && all[i].v === 0 && all[i].c === all[i - 1].c; i--) noTradeDays++;
  const range = last.h - last.l;
  const closeLocation = range > 0 ? (last.c - last.l) / range : null;

  const R = ASSUMED.resistanceLookback;
  const resist = n > R ? Math.max(...closes.slice(n - 1 - R, n - 1)) : null;
  const support = n > R ? Math.min(...closes.slice(n - 1 - R, n - 1)) : null;
  const rvolOk = volumeRatio != null && volumeRatio >= ASSUMED.breakoutRvol;
  const ts = trendStructure(all, close, ASSUMED.swingN, close >= 1000 ? 0 : 2);
  const swingLow = ts.lastLow?.price ?? null;
  const swingHigh = ts.lastHigh?.price ?? null;
  const above = [
    swingHigh != null && swingHigh > close ? { price: swingHigh, label: "직전 스윙 고점" } : null,
    high52 > close ? { price: high52, label: "52주 종가 고점" } : null,
  ].filter((x): x is { price: number; label: string } => x != null);
  const firstResistance = above.length ? above.reduce((a, b) => (b.price < a.price ? b : a)) : null;

  // How often the close crossed SMA20 lately (choppy = trend unclear).
  let smaCrosses20: number | null = null;
  const s20 = smaSeries(closes, 20);
  if (n > ASSUMED.crossLookback + 20) {
    smaCrosses20 = 0;
    for (let i = n - ASSUMED.crossLookback; i < n; i++) {
      const a = closes[i - 1] >= (s20[i - 1] as number);
      const b = closes[i] >= (s20[i] as number);
      if (a !== b) smaCrosses20++;
    }
  }
  // Failed breakouts: high above the prior N-session closing high, close back below it.
  let failedBreakouts: number | null = null;
  const B = ASSUMED.breakoutLookback;
  if (n > 2 * B) {
    failedBreakouts = 0;
    for (let i = n - B; i < n; i++) {
      const lvl = Math.max(...closes.slice(i - B, i));
      if (all[i].h > lvl && all[i].c < lvl) failedBreakouts++;
    }
    // A breakout that finally held (close above the prior N-session closing high) ends the count.
    if (close >= Math.max(...closes.slice(n - 1 - B, n - 1))) failedBreakouts = 0;
  }
  const lastFive = all.slice(-5);
  const lowerThirdCloses =
    lastFive.length === 5 ? lastFive.filter((b) => b.h > b.l && (b.c - b.l) / (b.h - b.l) < 1 / 3).length : null;

  const benchCloses = bench ? alignedCloses(last.t, bench) : null;
  const sectorCloses = sectorEtf ? alignedCloses(last.t, sectorEtf) : null;
  const a = atr(all, 14);
  const slope = (p: number) => smaSlope(closes, p, ASSUMED.slopeLookback);

  const base = {
    dist20: dist(sma20),
    dist60: dist(sma60),
    slope60: slope(60),
    position,
  };
  const pullback = computePullback(all, base);
  const stop = pullback?.candidate ? pullback.low : swingLow;
  const rs = rsTable(closes, benchCloses);

  return {
    price,
    provisional: h.provisional && cb.length > 0,
    close,
    closeTime: last.t,
    bars: n,
    change1d: h.provisional && cb.length ? price / close - 1 : change(closes, 1),
    change1w: change(closes, 5),
    change1m: change(closes, 20),
    change3m: change(closes, 60),
    change6m: change(closes, 120),
    changeYtd: ytdChange(all),
    sma20,
    sma60,
    sma200,
    slope20: slope(20),
    slope60: base.slope60,
    slope200: slope(200),
    position,
    typeHistory,
    dist20: base.dist20,
    dist60: base.dist60,
    dist200: dist(sma200),
    rsi: rsi(closes),
    macdHist: m?.histogram ?? null,
    macdRising: m ? m.histogram > m.prevHistogram : false,
    high52,
    low52,
    fromHigh: close / high52 - 1,
    priorHigh252,
    isNewHigh: priorHigh252 != null ? close >= priorHigh252 : null,
    isNewLow: priorLow252 != null ? close <= priorLow252 : null,
    vol20: volatility(closes),
    atr14: a,
    atrPct: a != null ? a / close : null,
    volumeRatio,
    volumeRatioMedian,
    tradingValue20,
    closeLocation,
    breakoutOnVolume: resist != null && close > resist && rvolOk,
    breakdownOnVolume: support != null && close < support && rvolOk,
    swingLow,
    swingHigh,
    structure: ts.state,
    structureText: ts.text,
    firstResistance,
    smaCrosses20,
    failedBreakouts,
    lowerThirdCloses,
    rs,
    rsSector: sectorCloses ? rsTable(closes, sectorCloses) : null,
    pullback,
    stop,
    stopDistance: stop != null && stop < close ? close / stop - 1 : null,
    noTradeDays,
    tradingValueTrend: tradingValue5 != null && tradingValue20 ? tradingValue5 / tradingValue20 : null,
    leadership: leadership(rs, position.code, all),
  };
}

// ---------------------------------------------------------------- score (가정값)

const POSITION_POINTS: Record<MaPositionCode, number> = {
  A: 25,
  B: 20,
  C: 12,
  E: 8,
  D: 6,
  watch: 4,
  ignore: 0,
  F: 0,
  na: 0,
};

/**
 * Secondary 0–100 score (가정값·미검증). Price-derived indicators are not
 * independent evidence (ch15), so: RSI is not scored at all, MACD counts once
 * (histogram sign), and the moving averages appear once as the position type.
 */
function scoreStock(m: Metrics, sectorScore: number | null): { parts: ScoreParts; technical: number; total: number } {
  const structure =
    POSITION_POINTS[m.position.code] +
    (m.slope60 != null && m.slope60 > 0 ? 8 : 0) +
    (m.slope200 != null && m.slope200 > 0 ? 7 : 0);
  const r60 = m.rs[60].excess;
  const r20 = m.rs[20].excess;
  const relative = (r60 != null ? lerp(r60, -0.15, 0.15, 20) : 10) + (r20 != null ? lerp(r20, -0.06, 0.06, 10) : 5);
  const momentum = m.macdHist == null ? 5 : m.macdHist > 0 ? 10 : 0;
  const participation = m.breakoutOnVolume ? 10 : m.breakdownOnVolume ? 0 : 5;
  const sector = sectorScore != null ? sectorScore / 10 : 5;
  const parts: ScoreParts = { structure, relative, momentum, participation, sector };
  const technical = structure + relative + momentum + participation;
  return { parts, technical: Math.round((technical / 90) * 100), total: Math.round(technical + sector) };
}

// ---------------------------------------------------------------- facts

function stockFacts(m: Metrics, benchLabel: string) {
  const reasons: string[] = [];
  const risks: string[] = [];
  const p = m.position;
  const slopeWord = (s: number | null) =>
    s == null ? "—" : s > ASSUMED.flatSlope ? "상승" : s < -ASSUMED.flatSlope ? "하락" : "횡보";
  if (p.code !== "na") {
    const line = `${p.label}. 20일선 ${slopeWord(m.slope20)}, 60일선 ${slopeWord(m.slope60)}, 200일선 ${slopeWord(m.slope200)}`;
    (p.code === "A" || p.code === "B" ? reasons : p.code === "F" || p.code === "ignore" ? risks : reasons).push(line);
  } else risks.push(p.label);

  const r60 = m.rs[60].excess;
  const r20 = m.rs[20].excess;
  if (r60 != null) {
    if (r60 > 0) reasons.push(`60일 초과수익 ${pp(r60)} (vs ${benchLabel})`);
    else risks.push(`60일 초과수익 ${pp(r60)} (vs ${benchLabel})`);
    if (r60 > 0 && m.change3m != null && m.change3m < 0)
      risks.push("시장보다 덜 하락했을 뿐 가격은 60일간 하락 중 (상대강도 ≠ 절대수익)");
  }
  if (r20 != null && r60 != null) {
    if (r20 > 0.05 && r60 <= 0) risks.push(`단기 급등 — 20일 ${pp(r20)}, 60일 ${pp(r60)}: 추격 위험`);
    if (r60 > 0.05 && r20 < -0.05) risks.push(`주도력 약화 주의 — 60일 ${pp(r60)}인데 20일 ${pp(r20)}`);
  }
  if (m.rsSector?.[60].excess != null) {
    const x = m.rsSector[60].excess;
    (x >= 0 ? reasons : risks).push(`업종 ETF 대비 60일 ${pp(x)}`);
  }

  // RSI read conditionally on price position (ch15): no buy/sell from 70/30.
  if (m.rsi != null) {
    const r = m.rsi.toFixed(0);
    if (m.rsi >= 70 && p.above200 && p.above60)
      reasons.push(`RSI ${r}: 상승 구조에서는 높은 RSI가 추세 지속일 수 있음 — 신규 진입 시 손절 거리 확인`);
    else if (m.rsi <= 30 && p.above200 === false)
      risks.push(`RSI ${r}: 하락 구조의 과매도는 하락 지속일 수 있음 (과매도 ≠ 바닥)`);
    else if (m.rsi <= 30) risks.push(`RSI ${r}: 단기 과매도 — 반등 근거가 아니라 추세 확인이 필요`);
  }
  if (m.macdHist != null && m.macdHist > 0)
    reasons.push("MACD 히스토그램 양수: 단기 평균이 시그널보다 빠름 (속도 변화, 추세 방향 확정 아님)");

  if (m.isNewHigh) reasons.push("52주 종가 신고가 (직전 252거래일 최고 종가 이상) — 신고가 ≠ 주도주");
  if (m.isNewLow) risks.push("52주 종가 신저가 (직전 252거래일 최저 종가 이하)");

  if (m.breakoutOnVolume && m.volumeRatio != null)
    reasons.push(`직전 60일 최고 종가 위 마감 + 거래량 ${m.volumeRatio.toFixed(1)}배: 참여 증가 (후속 확인 필요)`);
  if (m.breakdownOnVolume && m.volumeRatio != null)
    risks.push(`직전 60일 최저 종가 아래 마감 + 거래량 ${m.volumeRatio.toFixed(1)}배`);
  if (
    m.volumeRatio != null &&
    m.volumeRatio >= ASSUMED.breakoutRvol &&
    m.closeLocation != null &&
    m.closeLocation < 1 / 3 &&
    (m.change1d ?? 0) > 0
  )
    risks.push("대량 거래 상승이지만 종가가 일중 범위 하단 (긴 윗꼬리)");
  if (m.vol20 != null && m.vol20 > 0.6) risks.push(`높은 변동성 (20일 연환산 ${(m.vol20 * 100).toFixed(0)}%)`);
  return { reasons, risks };
}

// ---------------------------------------------------------------- decision

export const DECISION_KO: Record<Decision, string> = {
  review: "매수 검토",
  wait: "관망",
  exclude: "배제",
};

/** Short labels of the ch25 wait flags (the same text `decide()` puts on each flag). */
export const WAIT_FLAG_KO: Record<WaitFlagId, string> = {
  insufficientData: "자료 부족",
  trendUnclear: "추세 불명확",
  extended: "이격 과다",
  supportBroken: "지지 이탈",
  failedBreakouts: "반복 돌파 실패",
  lateStage: "상승 말기 신호",
  bearRally: "하락 중 반등",
  marketConflict: "시장 충돌",
  sectorWeak: "업종 약세",
  weakRS: "상대강도 약함",
  illiquid: "유동성 부족",
  poorRR: "손익비 불리",
  stopDistance: "손절 거리 과대",
  event: "이벤트 임박",
  tradingRisk: "거래 위험",
};

export const STAGE_KO: Record<MarketStage, string> = {
  active: "신규 매수 적극 검토",
  reduce: "규모 줄여 검토",
  hold: "신규 매수 보류",
};

const flag = (id: WaitFlagId, label: string, detail: string, recheck: string): WaitFlag => ({ id, label, detail, recheck });

export type DecisionContext = {
  stage: MarketStage | null;
  stageLabel: string; // index name the stage refers to
  sectorStance: Stance | null;
  sectorName: string | null;
  currency: string;
  events?: EventContext;
};

/**
 * 매수 검토 / 관망 / 배제 (ch02, ch25). Order matters: the market stage is
 * checked first and overrides stock-level evidence for new buys.
 */
export function decide(m: Metrics, ctx: DecisionContext): StockDecision {
  const p = m.position;
  const flags: WaitFlag[] = [];

  // Market first (ch02 step 1).
  if (ctx.stage === "hold")
    flags.push(
      flag(
        "marketConflict",
        "시장 충돌",
        `${ctx.stageLabel} 시장 단계가 '신규 매수 보류'`,
        `${ctx.stageLabel}가 200일선 위 종가를 회복하고 200일선 하락이 멈출 때`,
      ),
    );
  if (ctx.sectorStance === "Underweight")
    flags.push(
      flag("sectorWeak", "업종 약세", `${ctx.sectorName ?? "소속 업종"}이 업종 순위 하위`, "업종 순위가 중립 이상으로 회복될 때"),
    );

  const ev = ctx.events;
  const eventCheck = ev?.coverage ?? null;

  // Trading-risk exclusions (ch14, ch25 #9): no order can be relied on while halted or managed.
  const hard = [ev?.halted ? "거래정지" : null, ev?.managed ? "관리종목" : null, ev?.alert === "risk" ? "투자위험 지정" : null].filter(
    (x): x is string => !!x,
  );
  if (hard.length)
    return {
      decision: "exclude",
      summary: `${hard.join("·")}: 신규 매수 대상에서 배제 (주문·손절 실행을 가정할 수 없음)`,
      flags,
      recheck: ["거래 재개·지정 해제를 KIND·DART 공시로 확인한 뒤 위치 유형부터 재판정", ...flags.map((f) => f.recheck)],
      marketOverride: false,
      eventCheck,
    };
  if (ev?.alert === "warning")
    flags.push(
      flag("tradingRisk", "거래 위험", "투자경고 종목 지정 (시장경보)", "투자경고 지정 해제(KIND) 확인 후"),
    );
  else if (m.noTradeDays >= ASSUMED.noTradeDays)
    flags.push(
      flag(
        "tradingRisk",
        "거래 위험",
        `최근 ${m.noTradeDays}거래일 거래량 0·종가 불변 (거래정지·체결 없음 추정, 데이터 확인 필요)`,
        "정상 체결이 재개된 확정 종가 확인 후",
      ),
    );
  if (ev && ev.near.length)
    flags.push(
      flag(
        "event",
        "이벤트 임박",
        ev.near
          .map((e) => `${EVENT_KIND_KO[e.kind]} ${e.date} (${offsetLabel(e.offset)}) — ${e.title}`)
          .join(" / ") + ` · 참고 기준 ±${ASSUMED.eventWindowDays}거래일, 미검증`,
        "이벤트 이후 종가 확인",
      ),
    );

  // Exclusions: positions the author says not to bother with.
  if (p.code === "F" || p.code === "ignore") {
    return {
      decision: "exclude",
      summary:
        p.code === "F"
          ? "F유형(20·60·200일선 모두 아래): 신규 매수 대상에서 제외"
          : "관심 가질 필요가 없다 (20일선 아래, 60일선 위, 200일선 아래)",
      flags,
      recheck: ["200일선 위 종가 회복과 60일선 상승 전환 후 위치 유형 재판정", ...flags.map((f) => f.recheck)],
      marketOverride: false,
      eventCheck,
    };
  }

  if (p.code === "na")
    flags.push(flag("insufficientData", "자료 부족", p.label, "확정 일봉이 200개 이상 쌓인 뒤"));
  if (p.code === "watch" || p.code === "E")
    flags.push(
      flag(
        "bearRally",
        "하락 중 반등",
        `200일선 아래에서 ${p.code === "E" ? "20·60일선" : "20일선"}만 회복 (${p.label})`,
        "200일선 위 종가 회복과 더 높은 저점 확인",
      ),
    );
  if (p.code === "D" || p.code === "C" || (m.swingLow != null && m.close < m.swingLow))
    flags.push(
      flag(
        "supportBroken",
        "지지 이탈",
        p.code === "D" || p.code === "C"
          ? "종가가 60일선 아래"
          : `종가가 직전 확정 스윙 저점(좌우 ${ASSUMED.swingN}봉) ${m.swingLow?.toLocaleString("ko-KR")} 아래로 마감`,
        "60일선 위 종가 회복과 직전 저점 위에서 더 높은 저점 형성",
      ),
    );

  // A falling 20-day line is normal in a B-type pullback; mixed = the 60- and 200-day slopes disagree.
  const dir = (x: number | null) => (x == null || Math.abs(x) < ASSUMED.flatSlope ? 0 : Math.sign(x));
  const mixed = dir(m.slope60) * dir(m.slope200) < 0;
  const choppy = m.smaCrosses20 != null && m.smaCrosses20 >= ASSUMED.maxCrosses;
  if ((p.code === "A" || p.code === "B") && (mixed || choppy))
    flags.push(
      flag(
        "trendUnclear",
        "추세 불명확",
        choppy
          ? `최근 ${ASSUMED.crossLookback}일간 20일선을 ${m.smaCrosses20}회 교차`
          : "60일선과 200일선 기울기가 엇갈림",
        "60·200일선 기울기가 같은 방향(상승)으로 정렬될 때",
      ),
    );

  // Reward vs risk at today's close: stop at the last confirmed swing low (or the pullback low),
  // target the first resistance above (last swing high or the 52-week closing high, whichever is nearer).
  const stop = m.stop;
  const reward = m.firstResistance ? m.firstResistance.price - m.close : null;
  const risk = stop != null && stop < m.close ? m.close - stop : null;
  const rr = reward != null && risk ? reward / risk : null;
  if (m.dist20 != null && m.dist20 > ASSUMED.extendedDist20)
    flags.push(
      flag(
        "extended",
        "이격 과다",
        `20일선 이격률 ${pct(m.dist20)} (참고 기준 ${pct(ASSUMED.extendedDist20, 0)}, 미검증)`,
        "조정으로 20일선과의 거리가 줄고 새 지지가 생길 때",
      ),
    );
  if (rr != null && rr < ASSUMED.minRewardRisk)
    flags.push(
      flag(
        "poorRR",
        "손익비 불리",
        `첫 저항(${m.firstResistance?.label})까지 여지 ÷ 손절 후보까지 거리 = ${rr.toFixed(2)}`,
        "손익비 1 이상이 되는 가격(조정 후 지지 확인)에서",
      ),
    );
  // A stock without a structural stop below the close, or with one too far away, is not a trade
  // right now whatever else it shows (ch03 필수, ch32 "좋은 종목 ≠ 지금 가능한 거래"). v6.
  if (p.code !== "na" && (stop == null || stop >= m.close))
    flags.push(
      flag(
        "stopDistance",
        "손절 거리 과대",
        "종가 아래에 확정 스윙 저점·눌림 저점이 없어 구조적 손절 후보를 정할 수 없음",
        "종가 아래에 확정 스윙 저점이 생긴 뒤 (손절 후보를 정한 뒤에만 매수 검토)",
      ),
    );
  else if (m.stopDistance != null && m.stopDistance > ASSUMED.maxStopDistance)
    flags.push(
      flag(
        "stopDistance",
        "손절 거리 과대",
        `손절 후보 ${m.stop?.toLocaleString("ko-KR")}까지 ${pct(m.stopDistance)} (참고 기준 ${pct(ASSUMED.maxStopDistance, 0)}, 미검증) — 위험 대비 수량이 너무 작아짐`,
        "조정으로 손절 후보와의 거리가 줄거나 더 가까운 지지가 생길 때",
      ),
    );
  if (m.failedBreakouts != null && m.failedBreakouts >= ASSUMED.maxFailedBreakouts)
    flags.push(
      flag(
        "failedBreakouts",
        "반복 돌파 실패",
        `최근 ${ASSUMED.breakoutLookback}일 저항 위 장중 진입 후 아래 마감 ${m.failedBreakouts}회`,
        "저항 위 종가 안착이 이어지고 재이탈하지 않을 때",
      ),
    );
  if (m.fromHigh >= -0.03 && m.lowerThirdCloses != null && m.lowerThirdCloses >= ASSUMED.lateStageLowerCloses)
    flags.push(
      flag(
        "lateStage",
        "상승 말기 신호",
        `고점 부근에서 최근 5일 중 ${m.lowerThirdCloses}일 종가가 일중 하단`,
        "종가가 일중 상단에서 마감하며 고점 갱신이 이어질 때",
      ),
    );
  const r60 = m.rs[60].excess;
  if (r60 != null && r60 <= 0)
    flags.push(flag("weakRS", "상대강도 약함", `60일 초과수익 ${pp(r60)}`, "60일 초과수익이 양(+)으로 돌아설 때"));
  const minTv = ASSUMED.minTradingValue[ctx.currency];
  if (minTv && m.tradingValue20 != null && m.tradingValue20 < minTv)
    flags.push(
      flag(
        "illiquid",
        "유동성 부족",
        `20일 거래대금 중앙값이 참고 기준(${ctx.currency === "KRW" ? `${minTv / 1e8}억 원` : `$${minTv / 1e6}M`}, 미검증) 미만`,
        "20일 거래대금 중앙값이 기준 이상으로 늘 때",
      ),
    );

  const marketOverride = flags.length > 0 && flags.every((f) => f.id === "marketConflict");
  const decision: Decision = flags.length ? "wait" : "review";
  // Unknown disclosures are never "passed" (ch14): say so on a 매수 검토.
  const unchecked =
    eventCheck === "unknown"
      ? " · 공시 미확인(통과 아님): 주문 전 DART·KIND 확인"
      : eventCheck === "partial"
        ? " · 공시 일부 미확인: 주문 전 공시 확인"
        : "";
  const summary =
    decision === "review"
      ? `${p.label}. 보류 사유 없음 — 손절가·수량을 정한 뒤 진입 조건 확인${ctx.stage === "reduce" ? " (시장 단계: 규모 줄여 검토)" : ""}${unchecked}`
      : marketOverride
        ? `종목 조건은 충족하지만 ${ctx.stageLabel} 시장 단계가 '신규 매수 보류'라 관망`
        : `관망: ${flags.map((f) => f.label).join(", ")}`;
  return { decision, summary, flags, recheck: [...new Set(flags.map((f) => f.recheck))], marketOverride, eventCheck };
}

// ---------------------------------------------------------------- stock

export function analyzeStock(
  h: History,
  bench: History | undefined,
  sector: { id: string; name: string; score: number; stance: Stance; etf: string; history?: History } | null,
  opts: { benchLabel: string; name?: string; stage: MarketStage | null; stageLabel?: string; events?: StockEvents | null },
): StockAnalysis {
  const m = computeMetrics(h, bench, sector?.history);
  const summary = opts.events ? summarizeEvents(h, opts.events) : null;
  const s = scoreStock(m, sector?.score ?? null);
  const facts = stockFacts(m, opts.benchLabel);
  if (sector && sector.stance === "Overweight") facts.reasons.push(`상위 업종 소속 (${sector.name})`);
  if (sector && sector.stance === "Underweight") facts.risks.push(`하위 업종 소속 (${sector.name})`);
  const empty = Object.fromEntries(RS_WINDOWS.map((w) => [w, null])) as Record<RsWindow, null>;
  return {
    ...m,
    symbol: h.symbol,
    name: opts.name ?? h.name,
    currency: h.currency,
    benchmarkLabel: opts.benchLabel,
    sectorId: sector?.id ?? null,
    sectorName: sector?.name ?? null,
    sectorEtf: sector?.etf ?? null,
    technicalScore: s.technical,
    score: s.total,
    parts: s.parts,
    decision: decide(m, {
      stage: opts.stage,
      stageLabel: opts.stageLabel ?? opts.benchLabel,
      sectorStance: sector?.stance ?? null,
      sectorName: sector?.name ?? null,
      currency: h.currency,
      events: summary ? eventContext(summary) : undefined,
    }),
    stage: opts.stage,
    rsPct: empty,
    rsN: Object.fromEntries(RS_WINDOWS.map((w) => [w, 0])) as Record<RsWindow, number>,
    reasons: facts.reasons,
    risks: facts.risks,
    conflicts: conflicts({
      code: m.position.code,
      close: m.close,
      sma20: m.sma20,
      slope60: m.slope60,
      slope200: m.slope200,
      change: { 20: m.change1m, 60: m.change3m },
      rs: m.rs,
      volumeRatio: m.volumeRatio,
      change1d: m.provisional ? null : m.change1d,
      closeLocation: m.closeLocation,
      isNewHigh: m.isNewHigh,
      structure: m.structure,
      stage: opts.stage,
      sectorStance: sector?.stance ?? null,
      tradingValueTrend: m.tradingValueTrend,
    }),
    spark: h.bars.slice(-30).map((b) => b.c),
    events: summary,
    atrPctPct: null,
    volEventWarning: null,
  };
}

// ---------------------------------------------------------------- events (read from the outside layer)

// One formatter per zone: toLocaleDateString builds a new one per call, which
// over ~2 years of bars × the whole stored universe took most of the snapshot
// time and pushed the decision recorder past its 60 s limit.
const dayFormat = {
  KRW: new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }),
  other: new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }),
};
const barDate = (t: number, currency: string) => (currency === "KRW" ? dayFormat.KRW : dayFormat.other).format(new Date(t * 1000));

/** Places the events layer's facts on this stock's confirmed trading days. */
export function summarizeEvents(h: History, ev: StockEvents): EventSummary {
  const dates = confirmed(h).map((b) => barDate(b.t, h.currency));
  const last = dates[dates.length - 1] ?? "";
  return {
    coverage: ev.coverage.status,
    note: ev.coverage.note,
    near: nearEvents(ev.events, dates, ASSUMED.eventWindowDays, h.currency === "KRW" ? "kr" : "us"),
    upcoming: last ? upcomingEvents(ev.events, last, ASSUMED.eventWarnDays, h.currency === "KRW" ? "kr" : "us") : [],
    risk: ev.risk,
  };
}

function eventContext(s: EventSummary): EventContext {
  const state = (id: RiskTag["id"]) => {
    const t = s.risk.find((r) => r.id === id);
    return !t || t.state === "unknown" ? null : t.state === "yes";
  };
  const alertTag = s.risk.find((r) => r.id === "alert");
  return {
    coverage: s.coverage,
    near: s.near,
    halted: state("halted"),
    managed: state("managed"),
    alert: alertTag?.state === "yes" ? (alertTag.level ?? null) : null,
  };
}

/** Percentile (0–100) of `v` within `population` (ties count half). */
export function percentileOf(v: number, population: number[]): number | null {
  if (population.length < 2) return null;
  let below = 0;
  let ties = 0;
  for (const x of population) {
    if (x < v) below++;
    else if (x === v) ties++;
  }
  return ((below + Math.max(0, ties - 1) / 2) / (population.length - 1)) * 100;
}

/**
 * ch16 [필수]: high volatility + a scheduled 실적/주요 공시 → a warning badge.
 * Low volatility is never shown as "safe". Not a wait flag by itself.
 */
export function withVolEventWarning<T extends StockAnalysis>(s: T, atrPopulation: number[]): T {
  const pct = s.atrPct != null ? percentileOf(s.atrPct, atrPopulation) : null;
  const next = s.events?.upcoming[0];
  const warn =
    pct != null && pct >= ASSUMED.highAtrPercentile && next
      ? `고변동성(ATR% ${(s.atrPct! * 100).toFixed(1)}%, 유니버스 ${Math.round(pct)}백분위) + ${EVENT_KIND_KO[next.kind]} 예정 ${next.date} (${offsetLabel(next.offset)}): 갭·손절 미끄러짐 위험 (참고 기준 ${ASSUMED.highAtrPercentile}백분위·${ASSUMED.eventWarnDays}거래일, 미검증)`
      : null;
  return { ...s, atrPctPct: pct, volEventWarning: warn };
}

/**
 * Percentile of each window's return within the universe:
 * (#stocks with a strictly lower return + ½ × ties) / (N − 1) × 100. Ranking
 * raw returns is the same as ranking excess returns over one benchmark.
 */
export function assignRsPercentiles<T extends StockAnalysis>(stocks: T[], returnsOf: (s: T, w: RsWindow) => number | null): T[] {
  const pctByWindow = new Map<RsWindow, Map<string, number>>();
  const nByWindow = new Map<RsWindow, number>();
  for (const w of RS_WINDOWS) {
    const vals = stocks.flatMap((s) => {
      const r = returnsOf(s, w);
      return r == null ? [] : [{ sym: s.symbol, r }];
    });
    const n = vals.length;
    nByWindow.set(w, n);
    const map = new Map<string, number>();
    if (n >= 2)
      for (const v of vals) {
        const lower = vals.filter((x) => x.r < v.r).length;
        const ties = vals.filter((x) => x.r === v.r).length - 1;
        map.set(v.sym, ((lower + ties / 2) / (n - 1)) * 100);
      }
    pctByWindow.set(w, map);
  }
  return stocks.map((s) => ({
    ...s,
    rsPct: Object.fromEntries(RS_WINDOWS.map((w) => [w, pctByWindow.get(w)?.get(s.symbol) ?? null])) as Record<
      RsWindow,
      number | null
    >,
    rsN: Object.fromEntries(RS_WINDOWS.map((w) => [w, nByWindow.get(w) ?? 0])) as Record<RsWindow, number>,
  }));
}

/** Window return on confirmed closes, for percentile ranking. */
export function windowReturn(h: History, w: RsWindow): number | null {
  return change(
    confirmed(h).map((b) => b.c),
    w,
  );
}

// ---------------------------------------------------------------- breadth

/**
 * Market breadth over a set of stocks (ch11): share at/above SMA 20/60/200
 * (close ≥ SMA, denominator = stocks with enough history), its 5-session change,
 * advancers/decliners and 52-week closing highs/lows.
 */
export function computeBreadth(hs: History[]): Breadth {
  const above = (period: number): BreadthValue => {
    let n = 0;
    let up = 0;
    let n5 = 0;
    let up5 = 0;
    for (const h of hs) {
      const c = confirmed(h).map((b) => b.c);
      const s = smaSeries(c, period);
      const i = c.length - 1;
      if (i >= 0 && s[i] != null) {
        n++;
        if (c[i] >= (s[i] as number)) up++;
      }
      if (i - 5 >= 0 && s[i - 5] != null) {
        n5++;
        if (c[i - 5] >= (s[i - 5] as number)) up5++;
      }
    }
    const value = n ? up / n : null;
    const before = n5 ? up5 / n5 : null;
    return { value, change5: value != null && before != null ? value - before : null, n, excluded: hs.length - n };
  };
  let advancers = 0;
  let decliners = 0;
  let unchanged = 0;
  let newHighs = 0;
  let newLows = 0;
  let highLowEligible = 0;
  const types: Partial<Record<MaPositionCode, number>> = {};
  for (const h of hs) {
    const c = confirmed(h).map((b) => b.c);
    const n = c.length;
    const code = classifyMaPosition(c).code;
    types[code] = (types[code] ?? 0) + 1;
    if (n >= 2) {
      if (c[n - 1] > c[n - 2]) advancers++;
      else if (c[n - 1] < c[n - 2]) decliners++;
      else unchanged++;
    }
    if (n > 252) {
      highLowEligible++;
      const prior = c.slice(n - 253, n - 1);
      if (c[n - 1] >= Math.max(...prior)) newHighs++;
      if (c[n - 1] <= Math.min(...prior)) newLows++;
    }
  }
  return {
    universe: hs.length,
    b20: above(20),
    b60: above(60),
    b200: above(200),
    advancers,
    decliners,
    unchanged,
    newHighs,
    newLows,
    highLowEligible,
    types,
  };
}

// ---------------------------------------------------------------- market

/**
 * Index state and market stage (ch02, ch10). The stage rule is a 가정값:
 * - hold (신규 매수 보류): F type, or below a falling 200-day average
 * - active (적극 검토): at/above the 60- and 200-day averages, 60-day rising, swing structure (ch05,
 *   좌우 N봉) neither falling nor weakening
 * - reduce (규모 줄여 검토): everything in between
 */
export function assessIndex(h: History, label: string): IndexState {
  const m = computeMetrics(h);
  const swing = m.structure;
  const swingText = m.structureText;
  const p = m.position;
  let stage: MarketStage = "reduce";
  if (p.code === "F" || (p.above200 === false && (m.slope200 ?? 0) < 0)) stage = "hold";
  else if (p.above60 && p.above200 && (m.slope60 ?? 0) > 0 && swing !== "down" && swing !== "weakening") stage = "active";
  const word = (s: number | null) =>
    s == null ? "—" : s > ASSUMED.flatSlope ? "상승" : s < -ASSUMED.flatSlope ? "하락" : "횡보";
  const facts = [
    p.label,
    `기울기 (5일): 20일선 ${word(m.slope20)}, 60일선 ${word(m.slope60)}, 200일선 ${word(m.slope200)}`,
  ];
  if (m.dist20 != null) facts.push(`20일선 이격률 ${pct(m.dist20)}`);
  return {
    symbol: h.symbol,
    label,
    stage,
    close: m.close,
    provisional: m.provisional,
    position: p,
    slope20: m.slope20,
    slope60: m.slope60,
    slope200: m.slope200,
    change20: m.change1m,
    swing,
    swingText,
    facts,
  };
}

export function assessRegime(
  indexes: IndexState[],
  breadth: Breadth,
  vol: { value: number; label: string } | { realized: number; label: string } | undefined,
): Regime {
  const primary = indexes[0];
  const warnings: string[] = [];
  const idxUp = primary?.change20 != null && primary.change20 > 0;
  const idxDown = primary?.change20 != null && primary.change20 < 0;
  const d20 = breadth.b20.change5;
  const d60 = breadth.b60.change5;
  if (idxUp && ((d60 != null && d60 < 0) || (d20 != null && d20 < 0)))
    warnings.push(
      "지수는 20일 상승인데 이평선 위 종목 비율은 5일간 하락: 상승 참여 축소 — 후발주 추격 기준 강화, 보유 종목 손절 재확인 (매도 신호 아님)",
    );
  if (idxDown && d20 != null && d20 > 0 && (d60 == null || d60 <= 0))
    warnings.push("지수 하락 중 B20만 반등: 단기 반등 확대, 중장기 확인 부족 — 반등 전략으로 한정");
  if (indexes.length > 1 && new Set(indexes.map((i) => i.stage)).size > 1)
    warnings.push(`${indexes.map((i) => `${i.label} ${STAGE_KO[i.stage]}`).join(" · ")}: 시장별로 따로 판단`);

  let volatility: Regime["volatility"] = null;
  if (vol && "value" in vol)
    volatility = {
      label: vol.label,
      value: vol.value,
      text: `${vol.label} ${vol.value.toFixed(1)}: 향후 약 30일 기대 변동폭 (방향 예측 아님). 높을수록 손절폭·수량 재계산`,
    };
  else if (vol)
    volatility = {
      label: vol.label,
      value: vol.realized,
      text: `${vol.label} 20일 실현변동성 연 ${(vol.realized * 100).toFixed(0)}% (방향 예측 아님). 높을수록 손절폭·수량 재계산`,
    };
  return { stage: primary?.stage ?? "reduce", indexes, breadth, volatility, warnings };
}

// ---------------------------------------------------------------- sectors

export function analyzeSector(
  def: { id: string; name: string; etf: string },
  etf: History,
  bench: History | undefined,
  members: History[],
  memberScores: number[],
  benchLabel: string,
): Omit<SectorAnalysis, "rank" | "stance"> {
  const m = computeMetrics(etf, bench);
  const breadth = computeBreadth(members);
  const reasons: string[] = [];
  const avgStockScore = memberScores.length ? memberScores.reduce((a, b) => a + b, 0) / memberScores.length : null;

  // Score (가정값): RS 40, ETF structure 25, participation 25, 60-day slope 10.
  const r20 = m.rs[20].excess;
  const r60 = m.rs[60].excess;
  const rsPts = (r20 != null ? lerp(r20, -0.06, 0.06, 15) : 7.5) + (r60 != null ? lerp(r60, -0.12, 0.12, 25) : 12.5);
  const structure = POSITION_POINTS[m.position.code];
  const part = (breadth.b20.value ?? 0.5) * 10 + (breadth.b60.value ?? 0.5) * 15;
  const slopePts = m.slope60 != null && m.slope60 > 0 ? 10 : 0;

  if (r60 != null) reasons.push(`60일 초과수익 ${pp(r60)} (vs ${benchLabel})`);
  if (r20 != null) reasons.push(`20일 초과수익 ${pp(r20)}`);
  const r5 = m.rs[5].excess;
  if (r5 != null && r5 > 0.03 && (r60 ?? 0) <= 0) reasons.push("단기 강세 — 지속성 미확인 (5일만 강함)");
  reasons.push(`ETF 위치: ${m.position.label}`);
  const f = (v: number | null) => (v == null ? "—" : `${Math.round(v * 100)}%`);
  reasons.push(
    `편입 ${breadth.universe}종목 B20 ${f(breadth.b20.value)} · B60 ${f(breadth.b60.value)} · B200 ${f(breadth.b200.value)}${breadth.universe < 6 ? " (표본 적음)" : ""}`,
  );
  const tv = members
    .map((h) => {
      const cb = confirmed(h).slice(-20);
      return { symbol: h.symbol, name: h.name, value: cb.reduce((a, b) => a + b.c * b.v, 0) };
    })
    .filter((x) => x.value > 0);
  const tvTotal = tv.reduce((a, b) => a + b.value, 0);
  const top = tv.length >= 2 && tvTotal > 0 ? tv.reduce((a, b) => (b.value > a.value ? b : a)) : null;
  const concentration = top
    ? {
        symbol: top.symbol,
        name: top.name,
        share: top.value / tvTotal,
        concentrated: top.value / tvTotal >= ASSUMED.sectorConcentration,
      }
    : null;
  if (concentration?.concentrated)
    reasons.push(
      `거래대금 쏠림: ${concentration.name || concentration.symbol}이 업종 20일 거래대금의 ${Math.round(concentration.share * 100)}% — 업종 강세가 한 종목 효과일 수 있음`,
    );

  return {
    ...m,
    ...def,
    score: Math.round(rsPts + structure + part + slopePts),
    breadth,
    avgStockScore,
    concentration,
    reasons,
    spark: etf.bars.slice(-30).map((b) => b.c),
  };
}

export function assignStances(sectors: Omit<SectorAnalysis, "rank" | "stance">[]): SectorAnalysis[] {
  const sorted = [...sectors].sort((a, b) => b.score - a.score);
  const { topN, minTopScore, maxBottomScore } = ASSUMED.stance;
  return sorted.map((s, i) => {
    let stance: Stance = "Neutral";
    if (i < topN && s.score >= minTopScore) stance = "Overweight";
    else if (i >= sorted.length - topN && s.score < maxBottomScore) stance = "Underweight";
    return { ...s, rank: i + 1, stance };
  });
}

// ---------------------------------------------------------------- labels

export const STANCE_KO: Record<Stance, string> = {
  Overweight: "상위 업종",
  Neutral: "중립",
  Underweight: "하위 업종",
};
