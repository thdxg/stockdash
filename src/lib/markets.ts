import { US, type MarketConfig, type MarketId, type Sector } from "./universe";
import { KR } from "./universe-kr";
import { isKrxSymbol } from "./krx-code";

export const MARKETS: Record<MarketId, MarketConfig> = { us: US, kr: KR };
export const MARKET_IDS: MarketId[] = ["us", "kr"];
export const MARKET_COOKIE = "market";

export function isMarketId(x: unknown): x is MarketId {
  return x === "us" || x === "kr";
}

/** KRX tickers end in .KS (KOSPI) or .KQ (KOSDAQ); everything else is treated as US. */
export function marketForSymbol(symbol: string): MarketConfig {
  return /\.(KS|KQ)$/i.test(symbol) ? KR : US;
}

export function sectorOf(market: MarketConfig, symbol: string): Sector | undefined {
  return market.sectors.find((s) => s.stocks.includes(symbol));
}

export function priceDigits(currency: string) {
  return currency === "KRW" ? 0 : 2;
}

/** KRX stocks are known by name (삼성전자), US stocks by ticker (AAPL). */
export function isKrxCode(symbol: string) {
  return isKrxSymbol(symbol);
}

export function primaryLabel(s: { symbol: string; name: string }) {
  return isKrxCode(s.symbol) ? s.name : s.symbol;
}

export function secondaryLabel(s: { symbol: string; name: string }) {
  return isKrxCode(s.symbol) ? s.symbol.replace(/\.(KS|KQ)$/i, "") : s.name;
}

/** The benchmark a symbol is judged against (KOSDAQ stocks → 코스닥 지수, others → the market benchmark). */
export function benchmarkFor(market: MarketConfig, symbol: string): { symbol: string; label: string } {
  const sub = market.subBenchmarks?.find((b) => symbol.toUpperCase().endsWith(b.suffix));
  return sub ? { symbol: sub.symbol, label: sub.label } : { symbol: market.benchmark, label: market.benchmarkLabel };
}
