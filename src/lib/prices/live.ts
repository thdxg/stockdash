// Bulk live quotes for the whole universe in a few list requests (instead of one
// chart request per stock): the 장중 잠정 bar while the session is open, and the
// KRX trading status (거래정지) for the selection funnel's basic filter.
//
// KR: Naver index/KOSPI|KOSDAQ/enrollStocks gives the current price, volume and
//     trading value but no open/high/low: the provisional bar is a flat bar at
//     the current price (display only; signals never use it).
// US: Naver index/.INX|.NDX/enrollStocks gives the session's OHLC.

import { naverKrIndexMembers, naverUsIndexMembers } from "../stock-universe/sources";
import type { MarketId } from "../universe";

export type LiveQuote = {
  symbol: string;
  /** Exchange-local date of the quote (YYYY-MM-DD). */
  d: string;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
  /** KR only: Naver trading status is not 'TRADING'. */
  halted: boolean | null;
  /** KR only: false when the list has price only (flat provisional bar). */
  ohlc: boolean;
};

export async function liveQuotes(market: MarketId): Promise<Map<string, LiveQuote>> {
  const out = new Map<string, LiveQuote>();
  if (market === "kr") {
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Seoul" });
    const lists = await Promise.all([naverKrIndexMembers("KOSPI"), naverKrIndexMembers("KOSDAQ")]);
    for (const x of lists.flat()) {
      if (x.price == null) continue;
      out.set(x.symbol, {
        symbol: x.symbol,
        d: x.tradedAt?.slice(0, 10) ?? today,
        o: x.price,
        h: x.price,
        l: x.price,
        c: x.price,
        v: x.volume ?? 0,
        halted: x.halted,
        ohlc: false,
      });
    }
    return out;
  }
  const lists = await Promise.all([naverUsIndexMembers(".INX"), naverUsIndexMembers(".NDX")]);
  for (const x of lists.flat()) {
    if (!x.quote) continue;
    out.set(x.symbol, { symbol: x.symbol, d: x.quote.tradedAt.slice(0, 10), ...x.quote, halted: null, ohlc: true });
  }
  return out;
}
