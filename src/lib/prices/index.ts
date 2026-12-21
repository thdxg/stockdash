// Analysis input from the price store: confirmed daily bars from price_bars, plus
// (only while the session is open) a 장중 잠정 bar from the bulk live quotes.
// Signals are computed on confirmed bars only (`confirmedBars`), so the
// provisional bar is display data (price, change, chart tail).

import { dbStatus } from "../db/client";
import { type History, isSessionOpen, sessionFor } from "../market-data";
import type { MarketId } from "../universe";
import { PRICE_ASSUMED, expectedSessionDate } from "./ingest";
import { liveQuotes, type LiveQuote } from "./live";
import { readBars } from "./store";
import { lastClosedSession } from "../calendar";

export { PRICE_ASSUMED, runIngest, expectedSessionDate } from "./ingest";

export type StoredHistories = {
  histories: Map<string, History>;
  /** Asked for but nothing stored (not yet backfilled, or failing). */
  missing: string[];
  /** Stored, but the last bar is older than the market's latest stored date. */
  stale: Map<string, string>;
  /** Latest stored trading date across the requested symbols. */
  latestD: string | null;
  /** Bulk live quotes (KR also carries the trading status), null if they failed. */
  live: Map<string, LiveQuote> | null;
  liveError: string | null;
};

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** null when there is no database (callers fall back to live per-symbol fetches). */
export async function loadStoredHistories(market: MarketId, symbols: string[], names: Record<string, string> = {}): Promise<StoredHistories | null> {
  if (!dbStatus().ok || symbols.length === 0) return null;
  const now = new Date();
  const fromD = addDays(expectedSessionDate(market, now), -Math.round(PRICE_ASSUMED.years * 365.25) - 7);
  const [stored, live] = await Promise.all([
    readBars(symbols, fromD),
    liveQuotes(market).then(
      (m) => ({ m, err: null as string | null }),
      (e) => ({ m: null, err: e instanceof Error ? e.message : String(e) }),
    ),
  ]);
  const latestD = Array.from(stored.values()).reduce<string | null>((a, s) => (s.lastD && (!a || s.lastD > a) ? s.lastD : a), null);
  const histories = new Map<string, History>();
  const missing: string[] = [];
  const stale = new Map<string, string>();
  for (const sym of symbols) {
    const s = stored.get(sym);
    if (!s || s.bars.length === 0) {
      missing.push(sym);
      continue;
    }
    if (latestD && s.lastD && s.lastD < latestD) stale.set(sym, s.lastD);
    const bars = s.bars.map(({ t, o, h, l, c, v }) => ({ t, o, h, l, c, v }));
    let provisional = false;
    const q = live.m?.get(sym);
    const session = sessionFor(sym);
    if (q && session && isSessionOpen(session, now) && q.d > (s.lastD ?? "")) {
      // 장중 잠정 bar: today's session, not stored, never used for signals.
      bars.push({ t: Date.parse(`${q.d}T00:00:00Z`) / 1000 + (market === "kr" ? 0 : 14.5 * 3600), o: q.o, h: q.h, l: q.l, c: q.c, v: q.v });
      provisional = true;
    }
    const last = bars[bars.length - 1];
    histories.set(sym, {
      symbol: sym,
      name: names[sym] || s.name || sym,
      currency: s.currency || (market === "kr" ? "KRW" : "USD"),
      exchange: s.exchange,
      price: last.c,
      marketTime: last.t,
      bars,
      provisional,
    });
  }
  return { histories, missing, stale, latestD, live: live.m, liveError: live.err };
}

/**
 * One symbol's stored bars as a History, only when they are final: the session is
 * closed, past the close buffer, and the store holds the last closed session. Then
 * a live fetch would return the same bars (and the snapshot analysed these), so
 * the stock page reads them instead of waiting on Naver/Yahoo. null otherwise
 * (session open, not stored, or lagging): callers fetch live.
 */
export async function storedFinalHistory(symbol: string, now = new Date()): Promise<History | null> {
  const session = sessionFor(symbol);
  if (!session || !dbStatus().ok || isSessionOpen(session, now)) return null;
  const market = session.market;
  const expected = expectedSessionDate(market, now);
  if (lastClosedSession(market, now) !== expected) return null; // inside the close buffer
  const fromD = addDays(expected, -Math.round(PRICE_ASSUMED.years * 365.25) - 7);
  const s = (await readBars([symbol], fromD)).get(symbol);
  if (!s || s.bars.length === 0 || !s.lastD || s.lastD < expected) return null;
  const bars = s.bars.map(({ t, o, h, l, c, v }) => ({ t, o, h, l, c, v }));
  const last = bars[bars.length - 1];
  return {
    symbol,
    name: s.name || symbol,
    currency: s.currency || (market === "kr" ? "KRW" : "USD"),
    exchange: s.exchange,
    price: last.c,
    marketTime: last.t,
    bars,
    provisional: false,
  };
}
