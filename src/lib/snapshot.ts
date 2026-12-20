import { cacheLife, cacheTag } from "next/cache";
import {
  analyzeSector,
  analyzeStock,
  assessRegime,
  assignStances,
  computeMetrics,
  toSignal,
  type Regime,
  type SectorAnalysis,
  type StockAnalysis,
} from "./analysis";
import { fetchHistory, fetchMany, type History } from "./market-data";
import { smaSeries } from "./indicators";
import { MARKETS, marketForSymbol, sectorOf } from "./markets";
import type { MarketId, MarketTicker } from "./universe";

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
  market: MarketTile[];
  regime: Regime;
  sectors: SectorAnalysis[];
  stocks: StockAnalysis[];
  errors: string[];
};

/**
 * Pulls a year of daily history for the whole universe and runs the analysis.
 * Cached for an hour (Next.js `hours` profile), so the trend analysis is
 * refreshed throughout each trading day; the Refresh button forces a rerun.
 */
export async function getSnapshot(marketId: MarketId): Promise<Snapshot> {
  "use cache";
  cacheLife("hours");
  cacheTag("market", `market:${marketId}`);

  const cfg = MARKETS[marketId];
  const benchLabel = cfg.benchmarkLabel;
  const name = (sym: string) => cfg.names?.[sym];
  const symbols = Array.from(
    new Set([
      cfg.benchmark,
      ...(cfg.volatility ? [cfg.volatility] : []),
      ...cfg.tickers.map((t) => t.symbol),
      ...cfg.sectors.flatMap((s) => [s.etf, ...s.stocks]),
    ]),
  );
  const { results, errors } = await fetchMany(symbols);
  const bench = results.get(cfg.benchmark);

  // Sectors first (stock scores are tilted by their sector's score).
  const rawSectors = cfg.sectors.flatMap((def) => {
    const etf = results.get(def.etf);
    if (!etf) return [];
    const members = def.stocks.map((s) => results.get(s)).filter((h): h is History => !!h);
    const metrics = members.map((h) => computeMetrics(h, bench));
    const techScores = members.map((h) => analyzeStock(h, bench, null, { benchLabel }).technicalScore);
    return [analyzeSector(def, etf, bench, metrics, techScores, benchLabel)];
  });
  const sectors = assignStances(rawSectors);

  const scored = cfg.sectors.flatMap((def) => {
    const sec = sectors.find((s) => s.id === def.id);
    return def.stocks.flatMap((sym) => {
      const h = results.get(sym);
      if (!h) return [];
      return [
        analyzeStock(h, bench, sec ? { id: sec.id, name: sec.name, score: sec.score } : null, {
          benchLabel,
          name: name(sym),
        }),
      ];
    });
  }).sort((a, b) => b.score - a.score);

  const market: MarketTile[] = cfg.tickers.flatMap((t) => {
    const h = results.get(t.symbol);
    if (!h) return [];
    const m = computeMetrics(h);
    return [{ ...t, price: h.price, change1d: m.change1d, change1m: m.change1m, spark: h.bars.slice(-30).map((b) => b.c) }];
  });

  const withSma = scored.filter((s) => s.sma50 != null);
  const breadth = withSma.length
    ? withSma.filter((s) => s.price > (s.sma50 as number)).length / withSma.length
    : null;
  const volH = cfg.volatility ? results.get(cfg.volatility) : undefined;
  const volLabel = cfg.tickers.find((t) => t.symbol === cfg.volatility)?.label ?? "VIX";
  const regime = assessRegime(
    bench ? computeMetrics(bench) : undefined,
    volH ? { value: volH.price, label: volLabel } : undefined,
    breadth,
    benchLabel,
  );
  const stocks = scored.map((s) => ({ ...s, signal: toSignal(s.score, regime.label) }));

  const asOf = Math.max(0, ...Array.from(results.values()).map((h) => h.marketTime));

  return {
    marketId,
    marketLabel: cfg.label,
    benchmarkLabel: benchLabel,
    currency: cfg.currency,
    asOf,
    generatedAt: Date.now(),
    market,
    regime,
    sectors,
    stocks,
    errors,
  };
}

export type ChartPoint = {
  t: number;
  close: number;
  volume: number;
  sma50: number | null;
  sma200: number | null;
};

export type StockDetail = {
  analysis: StockAnalysis;
  benchmarkLabel: string;
  exchange: string;
  currency: string;
  chart: ChartPoint[];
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
  const [bench, snapshot] = await Promise.all([
    fetchHistory(cfg.benchmark, "2y").catch(() => undefined),
    getSnapshot(cfg.id),
  ]);
  const def = sectorOf(cfg, h.symbol);
  const sec = def ? snapshot.sectors.find((s) => s.id === def.id) : undefined;
  const base = analyzeStock(h, bench, sec ? { id: sec.id, name: sec.name, score: sec.score } : null, {
    benchLabel: cfg.benchmarkLabel,
    name: cfg.names?.[h.symbol],
  });
  const analysis = { ...base, signal: toSignal(base.score, snapshot.regime.label) };

  const closes = h.bars.map((b) => b.c);
  const s50 = smaSeries(closes, 50);
  const s200 = smaSeries(closes, 200);
  const chart = h.bars.map((b, i) => ({ t: b.t, close: b.c, volume: b.v, sma50: s50[i], sma200: s200[i] }));

  // Show one year; the extra year only warms up the 200-day average.
  return {
    analysis,
    benchmarkLabel: cfg.benchmarkLabel,
    exchange: h.exchange,
    currency: h.currency,
    chart: chart.slice(-252),
  };
}
