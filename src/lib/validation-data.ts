import { cacheLife, cacheTag } from "next/cache";
import { confirmedBars, fetchHistory } from "./market-data";
import { marketDate } from "./decision-log";
import type { DailySeries } from "./validation";
import type { MarketId } from "./universe";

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
