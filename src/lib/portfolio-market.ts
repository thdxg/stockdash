// Market data for the private pages: current price, ATR(14) and structural
// stop candidates per symbol, via the shared data layer (fetchHistory).

import { cacheLife, cacheTag } from "next/cache";
import { confirmedBars, fetchHistory, type History } from "./market-data";
import { stopCandidates } from "./exits/rules";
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

/** Two years of daily bars for a held / quoted symbol, shared by quotes and exit criteria. */
export async function getHistoryCached(symbol: string): Promise<History> {
  "use cache";
  cacheLife("minutes");
  cacheTag("market", `history:${symbol}`);
  return fetchHistory(symbol, "2y");
}

export async function getQuote(symbol: string): Promise<Quote | null> {
  try {
    const h = await getHistoryCached(symbol);
    const bars = h.bars;
    const closes = bars.map((b) => b.c);
    const price = h.price || closes[closes.length - 1];
    // Structural candidates on confirmed bars (ch03): swing low, breakout zone, SMA20/60 with a buffer.
    // The ATR distance is left out here: the calculator shows its own ATR comparison.
    const suggestedStops = stopCandidates(confirmedBars(h), price, h.currency === "KRW" ? 0 : 2)
      .filter((c) => !c.comparisonOnly)
      .map((c) => ({ label: c.label, price: c.price }));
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
