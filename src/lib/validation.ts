// After-the-fact performance of recorded decisions (docs/chart-lessons/ch29).
// Pure functions only (no fetching, no Next imports) so scripts can check them.
//
// - Forward return over h trading days = close on the h-th benchmark session
//   after the recorded date ÷ close on the recorded date − 1 (close to close,
//   both from the same price series so later split adjustments cancel out).
//   Not an executable return: a signal confirmed at T's close can only be
//   filled at T+1 (ch29).
// - Excess = stock return − benchmark return over the same two dates (%p).
// - A horizon whose end date has not come yet is 미도래 (pending): never
//   estimated or pro-rated. A missing stock price on the end date (halt, data
//   gap) is 결측: left out and counted, not interpolated.

import type { DecisionRow } from "./decision-log";

export const HORIZONS = [5, 20, 60] as const;
export type Horizon = (typeof HORIZONS)[number];

/** Confirmed daily closes keyed by market-local trading date ('YYYY-MM-DD'), ascending. */
export type DailySeries = { dates: string[]; closes: number[] };

export type Forward =
  | { status: "ok"; ret: number; bench: number; excess: number; endDate: string }
  | { status: "pending" } // the h-th session after the record date has not closed yet
  | { status: "missing"; reason: string }; // no price for the stock or benchmark on a needed date

export function forwardReturn(
  stock: DailySeries | undefined,
  bench: DailySeries | undefined,
  tradeDate: string,
  h: number,
): Forward {
  if (!bench) return { status: "missing", reason: "벤치마크 시세 없음" };
  if (!stock) return { status: "missing", reason: "종목 시세 없음" };
  const b0 = bench.dates.indexOf(tradeDate);
  if (b0 < 0) {
    // The benchmark has no bar on the record date: if it is past the series, it is not out yet.
    const last = bench.dates.at(-1);
    return last != null && tradeDate > last ? { status: "pending" } : { status: "missing", reason: "기록일 벤치마크 봉 없음" };
  }
  const b1 = b0 + h;
  if (b1 >= bench.dates.length) return { status: "pending" };
  const endDate = bench.dates[b1];
  const s0 = stock.dates.indexOf(tradeDate);
  const s1 = stock.dates.indexOf(endDate);
  if (s0 < 0) return { status: "missing", reason: "기록일 종목 봉 없음" };
  if (s1 < 0) {
    const last = stock.dates.at(-1);
    return last != null && endDate > last ? { status: "pending" } : { status: "missing", reason: "종료일 종목 봉 없음(거래정지 등)" };
  }
  const ret = stock.closes[s1] / stock.closes[s0] - 1;
  const benchRet = bench.closes[b1] / bench.closes[b0] - 1;
  if (!Number.isFinite(ret) || !Number.isFinite(benchRet)) return { status: "missing", reason: "가격 오류" };
  return { status: "ok", ret, bench: benchRet, excess: ret - benchRet, endDate };
}

export type Observation = { row: DecisionRow; fwd: Record<Horizon, Forward> };

export function observe(
  rows: DecisionRow[],
  seriesOf: (symbol: string) => DailySeries | undefined,
  benchOf: (symbol: string) => DailySeries | undefined,
): Observation[] {
  return rows.map((row) => {
    const s = seriesOf(row.symbol);
    const b = benchOf(row.symbol);
    const fwd = Object.fromEntries(HORIZONS.map((h) => [h, forwardReturn(s, b, row.tradeDate, h)])) as Record<Horizon, Forward>;
    return { row, fwd };
  });
}

export function mean(xs: number[]): number | null {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
}

export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export type HorizonStats = {
  n: number; // observations with a realized return
  pending: number; // 미도래
  missing: number; // 결측
  meanRet: number | null;
  medianRet: number | null;
  meanExcess: number | null;
  medianExcess: number | null;
  positiveExcess: number; // count with excess > 0 (shown as a count, never alone as a rate)
};

export type GroupStats = { key: string; records: number; symbols: number; days: number; byHorizon: Record<Horizon, HorizonStats> };

export function horizonStats(obs: Observation[], h: Horizon): HorizonStats {
  const ok = obs.flatMap((o) => (o.fwd[h].status === "ok" ? [o.fwd[h] as Extract<Forward, { status: "ok" }>] : []));
  const rets = ok.map((f) => f.ret);
  const ex = ok.map((f) => f.excess);
  return {
    n: ok.length,
    pending: obs.filter((o) => o.fwd[h].status === "pending").length,
    missing: obs.filter((o) => o.fwd[h].status === "missing").length,
    meanRet: mean(rets),
    medianRet: median(rets),
    meanExcess: mean(ex),
    medianExcess: median(ex),
    positiveExcess: ex.filter((x) => x > 0).length,
  };
}

/**
 * Groups observations by one or more keys per row (a row with several wait
 * flags counts once in each flag's group) and summarizes every horizon.
 * Groups keep the order of `order` first, then any other keys alphabetically.
 */
export function groupStats(
  obs: Observation[],
  keysOf: (row: DecisionRow) => string[],
  order: string[] = [],
  opts: { includeEmpty?: boolean } = {},
): GroupStats[] {
  // includeEmpty: list every key in `order` even with no records, so an absent group is visible.
  const groups = new Map<string, Observation[]>(opts.includeEmpty ? order.map((k) => [k, []]) : []);
  for (const o of obs) {
    for (const k of keysOf(o.row)) {
      const g = groups.get(k);
      if (g) g.push(o);
      else groups.set(k, [o]);
    }
  }
  const rank = (k: string) => {
    const i = order.indexOf(k);
    return i < 0 ? order.length : i;
  };
  return [...groups.entries()]
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
    .map(([key, list]) => ({
      key,
      records: list.length,
      symbols: new Set(list.map((o) => o.row.symbol)).size,
      days: new Set(list.map((o) => o.row.tradeDate)).size,
      byHorizon: Object.fromEntries(HORIZONS.map((h) => [h, horizonStats(list, h)])) as Record<Horizon, HorizonStats>,
    }));
}

export type VersionSpan = {
  version: string;
  first: string;
  last: string;
  days: number;
  rows: number;
  /** Mean recorded stocks per trading day (the population size). */
  perDay: number;
  /** Universe origins seen in this version ("db", "baseline", "curated", "기록 없음"). */
  universes: string[];
};

/**
 * Where the rule version (가정값 vN) and the recorded universe change, in date
 * order. A new version or a wider universe is a new hypothesis: breadth, RS
 * percentiles and decisions are not comparable across the boundary (ch29).
 */
export function versionSpans(rows: Pick<DecisionRow, "assumptionsVersion" | "tradeDate" | "universe">[]): VersionSpan[] {
  const by = new Map<string, { dates: Map<string, number>; universes: Set<string> }>();
  for (const r of rows) {
    const g = by.get(r.assumptionsVersion) ?? { dates: new Map(), universes: new Set() };
    g.dates.set(r.tradeDate, (g.dates.get(r.tradeDate) ?? 0) + 1);
    g.universes.add(r.universe ? r.universe.split(":")[0] : "기록 없음");
    by.set(r.assumptionsVersion, g);
  }
  return Array.from(by, ([version, g]) => {
    const dates = Array.from(g.dates.keys()).sort();
    const n = Array.from(g.dates.values()).reduce((a, b) => a + b, 0);
    return { version, first: dates[0], last: dates.at(-1)!, days: dates.length, rows: n, perDay: n / dates.length, universes: Array.from(g.universes) };
  }).sort((a, b) => (a.first < b.first ? -1 : a.first > b.first ? 1 : 0));
}

// ---------------------------------------------------------------- A–F transitions (ch13)

/**
 * The A–F transition each record starts, keyed "B→A", or null when the record is not a
 * transition day. Rows from schema v12 carry it (type_days = 1, prev_type); older rows are
 * compared with the same symbol's previous record when that record is the market's
 * previous recorded trade date (a gap in the records gives no transition rather than a guess).
 */
export function transitionKeys(rows: Pick<DecisionRow, "symbol" | "tradeDate" | "maType" | "typeDays" | "prevType">[]): Map<string, string | null> {
  const key = (r: { symbol: string; tradeDate: string }) => `${r.tradeDate}|${r.symbol}`;
  const out = new Map<string, string | null>();
  const dates = Array.from(new Set(rows.map((r) => r.tradeDate))).sort();
  const prevDate = new Map(dates.map((d, i) => [d, i > 0 ? dates[i - 1] : null]));
  const bySym = new Map<string, Map<string, (typeof rows)[number]>>();
  for (const r of rows) (bySym.get(r.symbol) ?? bySym.set(r.symbol, new Map()).get(r.symbol)!).set(r.tradeDate, r);
  for (const r of rows) {
    if (r.maType === "na") {
      out.set(key(r), null);
      continue;
    }
    if (r.typeDays != null) {
      out.set(key(r), r.typeDays === 1 && r.prevType && r.prevType !== "na" ? `${r.prevType}→${r.maType}` : null);
      continue;
    }
    const pd = prevDate.get(r.tradeDate);
    const prev = pd ? bySym.get(r.symbol)?.get(pd) : undefined;
    out.set(key(r), prev && prev.maType !== "na" && prev.maType !== r.maType ? `${prev.maType}→${r.maType}` : null);
  }
  return out;
}

/** Ordering of transition groups: improving toward A first, then the rest alphabetically. */
export const TRANSITION_ORDER = ["B→A", "C→A", "E→A", "D→B", "F→E", "A→B", "A→C", "B→D", "D→F", "C→D"];
