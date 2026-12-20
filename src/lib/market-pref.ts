import { cookies } from "next/headers";
import type { MarketId } from "./universe";
import { MARKET_COOKIE, isMarketId } from "./markets";

/** The market the visitor picked with the header switch (defaults to US). */
export async function getMarketId(): Promise<MarketId> {
  const v = (await cookies()).get(MARKET_COOKIE)?.value;
  return isMarketId(v) ? v : "us";
}
