import { cacheLife, cacheTag } from "next/cache";
import {
  analyzeSector,
  analyzeStock,
  assessRegime,
  assignStances,
  toSignal,
  computeMetrics,
  type Regime,
  type SectorAnalysis,
  type StockAnalysis,
} from "./analysis";
import { fetchHistory, fetchMany, type History } from "./market-data";
import { smaSeries } from "./indicators";
import { BENCHMARK, MARKET_TICKERS, SECTORS, sectorOf, type MarketTicker } from "./universe";

export type MarketTile = MarketTicker & {
  price: number;
  change1d: number | null;
  change1m: number | null;
  spark: number[];
};

export type Snapshot = {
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
export async function getSnapshot(): Promise<Snapshot> {
  "use cache";
  cacheLife("hours");
  cacheTag("market");

  const symbols = Array.from(
    new Set([
      ...MARKET_TICKERS.map((t) => t.symbol),
      ...SECTORS.flatMap((s) => [s.etf, ...s.stocks]),
    ]),
  );
  const { results, errors } = await fetchMany(symbols);
  const bench = results.get(BENCHMARK);

  // Sectors first (stock scores are tilted by their sector's score).
  const rawSectors = SECTORS.flatMap((def) => {
    const etf = results.get(def.etf);
    if (!etf) return [];
    const members = def.stocks.map((s) => results.get(s)).filter((h): h is History => !!h);
    const metrics = members.map((h) => computeMetrics(h, bench));
    const techScores = members.map((h) => analyzeStock(h, bench, null).technicalScore);
    return [analyzeSector(def, etf, bench, metrics, techScores)];
  });
  const sectors = assignStances(rawSectors);

  const scored = SECTORS.flatMap((def) => {
    const sec = sectors.find((s) => s.id === def.id);
    return def.stocks.flatMap((sym) => {
      const h = results.get(sym);
      if (!h) return [];
      return [analyzeStock(h, bench, sec ? { id: sec.id, name: sec.name, score: sec.score } : null)];
    });
  }).sort((a, b) => b.score - a.score);

  const market: MarketTile[] = MARKET_TICKERS.flatMap((t) => {
    const h = results.get(t.symbol);
    if (!h) return [];
    const m = computeMetrics(h);
    return [{ ...t, price: h.price, change1d: m.change1d, change1m: m.change1m, spark: h.bars.slice(-30).map((b) => b.c) }];
  });

  const withSma = scored.filter((s) => s.sma50 != null);
  const breadth = withSma.length
    ? withSma.filter((s) => s.price > (s.sma50 as number)).length / withSma.length
    : null;
  const vix = results.get("^VIX")?.price;
  const regime = assessRegime(bench ? computeMetrics(bench) : undefined, vix, breadth);
  const stocks = scored.map((s) => ({ ...s, signal: toSignal(s.score, regime.label) }));

  const asOf = Math.max(0, ...Array.from(results.values()).map((h) => h.marketTime));

  return { asOf, generatedAt: Date.now(), market, regime, sectors, stocks, errors };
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
  const [bench, snapshot] = await Promise.all([
    fetchHistory(BENCHMARK, "2y").catch(() => undefined),
    getSnapshot(),
  ]);
  const def = sectorOf(h.symbol);
  const sec = def ? snapshot.sectors.find((s) => s.id === def.id) : undefined;
  const base = analyzeStock(h, bench, sec ? { id: sec.id, name: sec.name, score: sec.score } : null);
  const analysis = { ...base, signal: toSignal(base.score, snapshot.regime.label) };

  const closes = h.bars.map((b) => b.c);
  const s50 = smaSeries(closes, 50);
  const s200 = smaSeries(closes, 200);
  const chart = h.bars.map((b, i) => ({ t: b.t, close: b.c, volume: b.v, sma50: s50[i], sma200: s200[i] }));

  // Show one year; the extra year only warms up the 200-day average.
  return { analysis, exchange: h.exchange, currency: h.currency, chart: chart.slice(-252) };
}
