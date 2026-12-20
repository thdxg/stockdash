// Market data for the private pages: current price, ATR(14) and structural
// stop candidates per symbol, via the shared data layer (fetchHistory).

import { fetchHistory } from "./market-data";
import { atr } from "./risk";

export type Quote = {
  symbol: string;
  name: string;
  currency: string;
  price: number;
  /** Unix seconds of the last price. */
  marketTime: number;
  /** Close of the last bar and the one before (daily change). */
  prevClose: number | null;
  atr: number | null;
  /** Structural stop candidates below the price (ch03): swing lows and SMAs on closes. */
  suggestedStops: { label: string; price: number }[];
};

function sma(closes: number[], n: number): number | null {
  if (closes.length < n) return null;
  let s = 0;
  for (let i = closes.length - n; i < closes.length; i++) s += closes[i];
  return s / n;
}

export async function getQuote(symbol: string): Promise<Quote | null> {
  try {
    const h = await fetchHistory(symbol);
    const bars = h.bars;
    const closes = bars.map((b) => b.c);
    const price = h.price || closes[closes.length - 1];
    const lowOf = (n: number) => Math.min(...bars.slice(-n).map((b) => b.l));
    const candidates: { label: string; price: number | null }[] = [
      { label: "최근 10봉 저점", price: bars.length >= 10 ? lowOf(10) : null },
      { label: "최근 20봉 저점", price: bars.length >= 20 ? lowOf(20) : null },
      { label: "SMA20 (종가)", price: sma(closes, 20) },
      { label: "SMA60 (종가)", price: sma(closes, 60) },
      { label: "최근 60봉 저점", price: bars.length >= 60 ? lowOf(60) : null },
    ];
    const seen = new Set<number>();
    const suggestedStops = candidates
      .filter((c): c is { label: string; price: number } => c.price != null && c.price < price)
      .filter((c) => (seen.has(c.price) ? false : (seen.add(c.price), true)));
    return {
      symbol: h.symbol,
      name: h.name,
      currency: h.currency,
      price,
      marketTime: h.marketTime,
      prevClose: closes.length >= 2 ? closes[closes.length - 2] : null,
      atr: atr(bars, 14),
      suggestedStops,
    };
  } catch (e) {
    console.warn("[portfolio quote]", symbol, e instanceof Error ? e.message : e);
    return null;
  }
}

export async function getQuotes(symbols: string[]): Promise<Map<string, Quote>> {
  const uniq = [...new Set(symbols)];
  const res = await Promise.all(uniq.map((s) => getQuote(s)));
  const m = new Map<string, Quote>();
  uniq.forEach((s, i) => {
    const q = res[i];
    if (q) m.set(s, q);
  });
  return m;
}
