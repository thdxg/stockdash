import { type GapStats, type StopCandidate, gapStats, stopCandidates } from "./exits/rules";
import { swingPoints } from "./swing";
import { cacheLife, cacheTag } from "next/cache";
import {
  ASSUMPTIONS_VERSION,
  analyzeSector,
  analyzeStock,
  assessIndex,
  assessRegime,
  assignRsPercentiles,
  assignStances,
  computeBreadth,
  computeMetrics,
  windowReturn,
  withVolEventWarning,
  type Decision,
  type IndexState,
  type Regime,
  type SectorAnalysis,
  type StockAnalysis,
} from "./analysis";
import { confirmedBars, fetchHistory, fetchMany, type History } from "./market-data";
import { smaSeries, volatility } from "./indicators";
import { MARKETS, benchmarkFor, marketForSymbol, sectorOf } from "./markets";
import { getEventsSafe } from "./events";
import { EVENTS_ASSUMPTIONS_VERSION, type StockEvents } from "./events/types";
import type { MarketConfig, MarketId, MarketTicker } from "./universe";

export type MarketTile = MarketTicker & {
  price: number;
  change1d: number | null;
  change1m: number | null;
  spark: number[];
};

export type Snapshot = {
  marketId: MarketId;
  marketLabel: string;
  benchmarkLabel: string;
  currency: string;
  asOf: number; // market time of the latest bar (unix seconds)
  generatedAt: number; // when this analysis ran (ms)
  provisional: boolean; // some last bars were intraday (장중 잠정) when this ran
  assumptions: string; // version tag of the 가정값 used
  eventsVersion: string; // version tag of the events layer (outside the book)
  market: MarketTile[];
  regime: Regime;
  sectors: SectorAnalysis[];
  stocks: StockAnalysis[]; // sorted: 매수 검토 → 관망 → 배제, then by score
  errors: string[];
};

const DECISION_ORDER: Record<Decision, number> = { review: 0, wait: 1, exclude: 2 };

function indexStates(cfg: MarketConfig, results: Map<string, History>): IndexState[] {
  const list = [{ symbol: cfg.benchmark, label: cfg.benchmarkLabel }, ...(cfg.subBenchmarks ?? [])];
  return list.flatMap((b) => {
    const h = results.get(b.symbol);
    return h ? [assessIndex(h, b.label)] : [];
  });
}

/**
 * Pulls two years of daily history for the whole universe (SMA200 slope and
 * 252-day RS need more than one year) and runs the analysis. Cached for an
 * hour (Next.js `hours` profile); the Refresh button forces a rerun.
 */
export async function getSnapshot(marketId: MarketId): Promise<Snapshot> {
  "use cache";
  cacheLife("hours");
  cacheTag("market", `market:${marketId}`);
  return computeSnapshot(marketId);
}

/**
 * The same analysis without the cache: the decision recorder (cron) must not
 * read an hour-old snapshot taken while the session was still open.
 */
export async function computeSnapshot(marketId: MarketId): Promise<Snapshot> {
  const cfg = MARKETS[marketId];
  const name = (sym: string) => cfg.names?.[sym];
  const symbols = Array.from(
    new Set([
      cfg.benchmark,
      ...(cfg.subBenchmarks ?? []).map((b) => b.symbol),
      ...(cfg.volatility ? [cfg.volatility] : []),
      ...cfg.tickers.map((t) => t.symbol),
      ...cfg.sectors.flatMap((s) => [s.etf, ...s.stocks]),
    ]),
  );
  const { results, errors } = await fetchMany(symbols);
  const bench = results.get(cfg.benchmark);
  const benchOf = (sym: string) => {
    const b = benchmarkFor(cfg, sym);
    return { history: results.get(b.symbol) ?? bench, label: results.has(b.symbol) ? b.label : cfg.benchmarkLabel, symbol: b.symbol };
  };

  // 1) Market: index structure per (sub-)market, breadth over the tracked stocks.
  const indexes = indexStates(cfg, results);
  const stageOf = (sym: string) => {
    const b = benchOf(sym);
    const st = indexes.find((i) => i.symbol === b.symbol) ?? indexes[0];
    return st ? { stage: st.stage, stageLabel: st.label } : { stage: null, stageLabel: b.label };
  };
  const stockSymbols = Array.from(new Set(cfg.sectors.flatMap((s) => s.stocks)));
  const stockHistories = stockSymbols.map((s) => results.get(s)).filter((h): h is History => !!h);
  const breadth = computeBreadth(stockHistories);
  // Events layer (outside the book): disclosures, earnings dates, KRX risk groups. Cached per day.
  const events = await getEventsSafe(
    marketId,
    stockHistories.map((h) => ({ symbol: h.symbol, name: name(h.symbol) ?? h.name, bars: confirmedBars(h).length })),
  );
  const volH = cfg.volatility ? results.get(cfg.volatility) : undefined;
  const volLabel = cfg.tickers.find((t) => t.symbol === cfg.volatility)?.label ?? "VIX";
  const realized = bench ? volatility(confirmedBars(bench).map((b) => b.c)) : null;
  const regime = assessRegime(
    indexes,
    breadth,
    volH
      ? { value: volH.price, label: volLabel }
      : realized != null
        ? { realized, label: cfg.benchmarkLabel }
        : undefined,
  );

  // 2) Sectors (stock scores include a sector part).
  const rawSectors = cfg.sectors.flatMap((def) => {
    const etf = results.get(def.etf);
    if (!etf) return [];
    const members = def.stocks.map((s) => results.get(s)).filter((h): h is History => !!h);
    const techScores = members.map(
      (h) => analyzeStock(h, benchOf(h.symbol).history, null, { benchLabel: benchOf(h.symbol).label, stage: null }).technicalScore,
    );
    return [analyzeSector(def, etf, bench, members, techScores, cfg.benchmarkLabel)];
  });
  const sectors = assignStances(rawSectors);

  // 3) Stocks: metrics, score, decision (market stage first).
  const analyzed = cfg.sectors.flatMap((def) => {
    const sec = sectors.find((s) => s.id === def.id);
    return def.stocks.flatMap((sym) => {
      const h = results.get(sym);
      if (!h) return [];
      const b = benchOf(sym);
      return [
        analyzeStock(
          h,
          b.history,
          sec
            ? { id: sec.id, name: sec.name, score: sec.score, stance: sec.stance, etf: sec.etf, history: results.get(sec.etf) }
            : null,
          { benchLabel: b.label, name: name(sym), ...stageOf(sym), events: events[h.symbol] ?? null },
        ),
      ];
    });
  });
  const atrPopulation = analyzed.flatMap((s) => (s.atrPct != null ? [s.atrPct] : []));
  const stocks = assignRsPercentiles(analyzed, (s, w) => {
    const h = results.get(s.symbol);
    return h ? windowReturn(h, w) : null;
  })
    .map((s) => withVolEventWarning(s, atrPopulation))
    .sort((a, b) => DECISION_ORDER[a.decision.decision] - DECISION_ORDER[b.decision.decision] || b.score - a.score);

  const market: MarketTile[] = cfg.tickers.flatMap((t) => {
    const h = results.get(t.symbol);
    if (!h) return [];
    const m = computeMetrics(h);
    return [{ ...t, price: h.price, change1d: m.change1d, change1m: m.change1m, spark: h.bars.slice(-30).map((b) => b.c) }];
  });

  const asOf = Math.max(0, ...Array.from(results.values()).map((h) => h.marketTime));

  return {
    marketId,
    marketLabel: cfg.label,
    benchmarkLabel: cfg.benchmarkLabel,
    currency: cfg.currency,
    asOf,
    generatedAt: Date.now(),
    provisional: stockHistories.some((h) => h.provisional),
    assumptions: ASSUMPTIONS_VERSION,
    eventsVersion: EVENTS_ASSUMPTIONS_VERSION,
    market,
    regime,
    sectors,
    stocks,
    errors,
  };
}

/**
 * One daily candle for the stock chart. `sma*` are computed on confirmed
 * closes; on a provisional (장중 잠정) bar they are null, since an intraday
 * average is not the confirmed one (ch21).
 */
export type ChartPoint = {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
  sma20: number | null;
  sma60: number | null;
  sma200: number | null;
  provisional?: boolean;
};

export type StockDetail = {
  analysis: StockAnalysis;
  benchmarkLabel: string;
  exchange: string;
  currency: string;
  chart: ChartPoint[];
  index: IndexState | null; // the market index this stock's stage comes from
  sector: { name: string; etf: string; rank: number; stance: SectorAnalysis["stance"]; score: number; count: number } | null;
  inUniverse: boolean; // percentiles exist only for tracked stocks
  assumptions: string;
  events: StockEvents; // full event list, coverage, risk tags and links (outside the book)
  eventsVersion: string;
  /** Swing highs/lows (좌우 N봉) inside the chart window; unconfirmed = 후보 (ch05). */
  swings: { t: number; kind: "high" | "low"; price: number; confirmed: boolean }[];
  /** Structural stop candidates below the last confirmed close (ch03); ATR one is comparison only. */
  stops: StopCandidate[];
  /** Nearest resistance above the close: last swing high or the 52-week closing high (ch26). */
  resistance: { price: number; label: string } | null;
  /** Last year's opening gaps (ch27): 손절가 ≠ 체결가. */
  gap: GapStats | null;
};

/** Full analysis for one ticker, including ones outside the tracked universe. */
export async function getStockDetail(symbol: string): Promise<StockDetail | null> {
  "use cache";
  cacheLife("hours");
  cacheTag("market", `stock:${symbol}`);

  let h: History;
  try {
    h = await fetchHistory(symbol, "2y");
  } catch {
    return null;
  }
  const cfg = marketForSymbol(h.symbol);
  const b = benchmarkFor(cfg, h.symbol);
  const def = sectorOf(cfg, h.symbol);
  const stockName = cfg.names?.[h.symbol] ?? h.name;
  const [benchFetched, snapshot, etf, events] = await Promise.all([
    fetchHistory(b.symbol, "2y").catch(() => undefined),
    getSnapshot(cfg.id),
    def ? fetchHistory(def.etf, "2y").catch(() => undefined) : Promise.resolve(undefined),
    getEventsSafe(cfg.id, [{ symbol: h.symbol, name: stockName, bars: confirmedBars(h).length }]).then((r) => r[h.symbol]),
  ]);
  const bench = benchFetched ?? (await fetchHistory(cfg.benchmark, "2y").catch(() => undefined));
  const benchLabel = benchFetched ? b.label : cfg.benchmarkLabel;
  const sec = def ? snapshot.sectors.find((s) => s.id === def.id) : undefined;
  const index =
    snapshot.regime.indexes.find((i) => i.symbol === (benchFetched ? b.symbol : cfg.benchmark)) ??
    snapshot.regime.indexes[0] ??
    null;
  const base = analyzeStock(
    h,
    bench,
    sec ? { id: sec.id, name: sec.name, score: sec.score, stance: sec.stance, etf: sec.etf, history: etf } : null,
    { benchLabel, name: cfg.names?.[h.symbol], stage: index?.stage ?? null, stageLabel: index?.label, events },
  );
  const tracked = snapshot.stocks.find((s) => s.symbol === h.symbol);
  const atrPopulation = snapshot.stocks.flatMap((s) => (s.atrPct != null ? [s.atrPct] : []));
  const analysis = withVolEventWarning(tracked ? { ...base, rsPct: tracked.rsPct, rsN: tracked.rsN } : base, atrPopulation);

  const cb = confirmedBars(h);
  const closes = cb.map((x) => x.c);
  const s20 = smaSeries(closes, 20);
  const s60 = smaSeries(closes, 60);
  const s200 = smaSeries(closes, 200);
  const chart: ChartPoint[] = h.bars.map((x, i) => {
    const prov = h.provisional && i === h.bars.length - 1;
    return {
      t: x.t,
      o: x.o,
      h: x.h,
      l: x.l,
      c: x.c,
      v: x.v,
      sma20: prov ? null : s20[i] ?? null,
      sma60: prov ? null : s60[i] ?? null,
      sma200: prov ? null : s200[i] ?? null,
      ...(prov ? { provisional: true } : {}),
    };
  });

  // Show one year; the extra year warms up the 200-day average and its slope.
  const shown = chart.slice(-252);
  const firstT = shown[0]?.t ?? 0;
  const digits = h.currency === "KRW" ? 0 : 2;
  const swings = swingPoints(cb)
    .filter((p) => p.t >= firstT)
    .map((p) => ({ t: p.t, kind: p.kind, price: p.price, confirmed: p.confirmed }));
  return {
    analysis,
    benchmarkLabel: benchLabel,
    exchange: h.exchange,
    currency: h.currency,
    chart: shown,
    index,
    sector: sec
      ? { name: sec.name, etf: sec.etf, rank: sec.rank, stance: sec.stance, score: sec.score, count: snapshot.sectors.length }
      : null,
    inUniverse: !!tracked,
    assumptions: snapshot.assumptions,
    events,
    eventsVersion: EVENTS_ASSUMPTIONS_VERSION,
    swings,
    stops: stopCandidates(cb, analysis.close, digits),
    resistance: analysis.firstResistance,
    gap: gapStats(cb),
  };
}
