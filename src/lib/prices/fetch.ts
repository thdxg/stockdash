// Daily-bar fetchers for the ingest (price_bars). Same providers as market-data.ts
// (Naver for KRX, Yahoo for the rest) but with an explicit start date, so an
// incremental run asks for the last couple of weeks only, and every request goes
// through the per-provider limiter (concurrency + spacing, PROVIDER_PACE).
//
// Only confirmed bars come back: today's bar is dropped while the session is open
// (장중 잠정, ch09/ch21).

import { type Bar, isNaverSymbol, isProvisional, sessionFor } from "../market-data";
import { limiterFor, sleep } from "./throttle";

export type DayBar = Bar & { d: string }; // d = exchange-local trading date (YYYY-MM-DD)

export type FetchedBars = {
  symbol: string;
  name: string | null;
  currency: string;
  exchange: string;
  bars: DayBar[];
};

const HEADERS = { "User-Agent": "Mozilla/5.0 (stockdash)" };

/** Local calendar date of a bar time in the symbol's exchange time zone. */
export function barDate(symbol: string, t: number): string {
  const tz = sessionFor(symbol)?.tz ?? "UTC";
  return new Date(t * 1000).toLocaleDateString("en-CA", { timeZone: tz });
}

async function getJson<T>(url: string, provider: "naver" | "yahoo", label: string): Promise<T> {
  const run = limiterFor(provider);
  let last: unknown;
  for (let i = 0; i < 2; i++) {
    try {
      return await run(async () => {
        const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(12_000) });
        // 404 = unknown symbol: retrying does not help.
        if (res.status === 404) throw Object.assign(new Error(`${label}: HTTP 404`), { final: true });
        if (!res.ok) throw new Error(`${label}: HTTP ${res.status}`);
        return (await res.json()) as T;
      });
    } catch (e) {
      last = e;
      if ((e as { final?: boolean }).final) break;
      await sleep(800 * (i + 1));
    }
  }
  throw last instanceof Error ? last : new Error(String(last));
}

type NaverDay = {
  localDate: string;
  closePrice: number;
  openPrice: number;
  highPrice: number;
  lowPrice: number;
  accumulatedTradingVolume: number;
};

const NAVER_INDEX: Record<string, string> = { "^KS11": "KOSPI", "^KQ11": "KOSDAQ", "^KS200": "KPI200" };
const compactKst = (ms: number) => new Date(ms).toLocaleDateString("en-CA", { timeZone: "Asia/Seoul" }).replaceAll("-", "");

async function naverBars(symbol: string, fromMs: number): Promise<FetchedBars> {
  const sym = symbol.toUpperCase();
  const index = NAVER_INDEX[sym];
  const path = index ? `index/${index}` : `item/${sym.slice(0, 6)}`;
  const days = await getJson<NaverDay[]>(
    `https://api.stock.naver.com/chart/domestic/${path}/day?startDateTime=${compactKst(fromMs)}0000&endDateTime=${compactKst(Date.now())}2359`,
    "naver",
    sym,
  );
  if (!Array.isArray(days)) throw new Error(`${sym}: no data`);
  const bars: DayBar[] = [];
  for (const x of days) {
    if (!Number.isFinite(x.closePrice) || x.closePrice <= 0) continue;
    const d = `${x.localDate.slice(0, 4)}-${x.localDate.slice(4, 6)}-${x.localDate.slice(6, 8)}`;
    bars.push({
      d,
      t: Date.parse(`${d}T09:00:00+09:00`) / 1000,
      o: x.openPrice || x.closePrice,
      h: x.highPrice || x.closePrice,
      l: x.lowPrice || x.closePrice,
      c: x.closePrice,
      v: x.accumulatedTradingVolume ?? 0,
    });
  }
  return {
    symbol: sym,
    name: null,
    currency: "KRW",
    exchange: index ? "KRX" : sym.endsWith(".KQ") ? "KOSDAQ" : "KOSPI",
    bars: dropProvisional(sym, bars),
  };
}

type YahooChart = {
  chart: {
    result?: {
      meta: { symbol: string; currency?: string; fullExchangeName?: string; exchangeName?: string; longName?: string; shortName?: string };
      timestamp?: number[];
      indicators: { quote: { open: (number | null)[]; high: (number | null)[]; low: (number | null)[]; close: (number | null)[]; volume: (number | null)[] }[] };
    }[];
    error?: { description?: string } | null;
  };
};

async function yahooBars(symbol: string, fromMs: number): Promise<FetchedBars> {
  const p1 = Math.floor(fromMs / 1000);
  const p2 = Math.floor(Date.now() / 1000) + 86_400;
  const json = await getJson<YahooChart>(
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?period1=${p1}&period2=${p2}&interval=1d&includePrePost=false`,
    "yahoo",
    symbol,
  );
  const r = json.chart.result?.[0];
  if (!r) throw new Error(`${symbol}: ${json.chart.error?.description ?? "no data"}`);
  const q = r.indicators.quote[0];
  const byDate = new Map<string, DayBar>();
  (r.timestamp ?? []).forEach((t, i) => {
    const c = q.close[i];
    if (c == null) return;
    const d = barDate(symbol, t);
    // Yahoo sometimes repeats the last session with a live timestamp: keep the last one per date.
    byDate.set(d, { d, t, o: q.open[i] ?? c, h: q.high[i] ?? c, l: q.low[i] ?? c, c, v: q.volume[i] ?? 0 });
  });
  const m = r.meta;
  return {
    symbol,
    name: m.longName ?? m.shortName ?? null,
    currency: m.currency ?? "USD",
    exchange: m.fullExchangeName ?? m.exchangeName ?? "",
    bars: dropProvisional(symbol, Array.from(byDate.values()).sort((a, b) => (a.d < b.d ? -1 : 1))),
  };
}

function dropProvisional(symbol: string, bars: DayBar[]): DayBar[] {
  return isProvisional(symbol, bars) ? bars.slice(0, -1) : bars;
}

/** Confirmed daily bars from `fromDate` (YYYY-MM-DD, exchange-local) up to the last close. */
export async function fetchBarsSince(symbol: string, fromDate: string): Promise<FetchedBars> {
  const fromMs = Date.parse(`${fromDate}T00:00:00Z`) - 86_400_000;
  return isNaverSymbol(symbol) ? naverBars(symbol, fromMs) : yahooBars(symbol, fromMs);
}
