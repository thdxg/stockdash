import { cacheLife, cacheTag } from "next/cache";
import { confirmedBars, fetchHistory } from "./market-data";
import { marketDate } from "./decision-log";
import type { DailySeries } from "./validation";
import type { MarketId } from "./universe";
import { dbStatus } from "./db/client";
import { readBars } from "./prices/store";

/**
 * Confirmed daily closes (장중 잠정 bar removed) for the validation page, keyed
 * by trading date in the market's time zone. Public market data, so it may be
 * cached; personal data never goes through here.
 */
export async function getDailySeries(symbol: string, marketId: MarketId): Promise<DailySeries | null> {
  "use cache";
  cacheLife("hours");
  cacheTag("market", `series:${symbol}`);
  try {
    const h = await fetchHistory(symbol, "2y");
    const bars = confirmedBars(h);
    return { dates: bars.map((b) => marketDate(b.t, marketId)), closes: bars.map((b) => b.c) };
  } catch {
    return null;
  }
}

/**
 * Many symbols at once: stored confirmed bars (price_bars) first, live requests
 * only for what the store does not have (benchmarks, symbols that left the universe).
 */
export async function getDailySeriesMany(symbols: string[], marketId: MarketId): Promise<Map<string, DailySeries | null>> {
  const out = new Map<string, DailySeries | null>();
  let stored = new Map<string, { bars: { d: string; c: number }[] }>();
  if (dbStatus().ok) {
    try {
      const from = new Date(Date.now() - 2 * 366 * 86_400_000).toISOString().slice(0, 10);
      stored = await readBars(symbols, from);
    } catch {
      stored = new Map();
    }
  }
  const rest: string[] = [];
  for (const s of symbols) {
    const st = stored.get(s);
    if (st && st.bars.length) out.set(s, { dates: st.bars.map((b) => b.d), closes: st.bars.map((b) => b.c) });
    else rest.push(s);
  }
  const live = await Promise.all(rest.map(async (s) => [s, await getDailySeries(s, marketId)] as const));
  for (const [s, d] of live) out.set(s, d);
  return out;
}
