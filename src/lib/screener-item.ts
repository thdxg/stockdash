import type { StockAnalysis } from "./analysis";

/** What the screener table shows: a slim copy of the analysis (the wide universe is several hundred rows). */
export type ScreenerItem = Pick<
  StockAnalysis,
  | "symbol"
  | "name"
  | "currency"
  | "price"
  | "provisional"
  | "change1d"
  | "change1m"
  | "change3m"
  | "position"
  | "rsi"
  | "fromHigh"
  | "score"
  | "sectorId"
  | "events"
  | "volEventWarning"
  | "leadership"
> & {
  rs60: number | null;
  rsN60: number;
  /** Days in the current A–F type (ch13); transitions stay on the stock page. */
  typeRun: { days: number; capped: boolean; prev: StockAnalysis["typeHistory"]["prev"]; since: string | null };
  decision: Pick<StockAnalysis["decision"], "decision" | "summary" | "marketOverride">;
};

export function toScreenerItem(s: StockAnalysis): ScreenerItem {
  return {
    symbol: s.symbol,
    name: s.name,
    currency: s.currency,
    price: s.price,
    provisional: s.provisional,
    change1d: s.change1d,
    change1m: s.change1m,
    change3m: s.change3m,
    position: s.position,
    rsi: s.rsi,
    fromHigh: s.fromHigh,
    score: s.score,
    sectorId: s.sectorId,
    events: s.events,
    volEventWarning: s.volEventWarning,
    leadership: s.leadership,
    rs60: s.rsPct[60],
    typeRun: { days: s.typeHistory.days, capped: s.typeHistory.capped, prev: s.typeHistory.prev, since: s.typeHistory.since },
    rsN60: s.rsN[60],
    decision: { decision: s.decision.decision, summary: s.decision.summary, marketOverride: s.decision.marketOverride },
  };
}
