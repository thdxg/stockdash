// Market-data provider.
// - Korean stocks/ETFs (######.KS / .KQ) and the KOSPI/KOSDAQ/KOSPI200 indexes come from
//   Naver's chart API (api.stock.naver.com): confirmed KRX closes and KRX-only volume.
//   Yahoo's KRX daily bars were found to differ from the official close (e.g. 현대차
//   2026-12-18: Yahoo 272,500 vs KRX 274,500, closing auction missing), which breaks the
//   book's "confirmed close" rule.
// - Everything else (US stocks, FX, commodities, crypto) comes from Yahoo Finance's public
//   chart endpoint (free, no key, unofficial).
// Both return the same `History` shape; nothing else depends on the provider.

export type Bar = {
  t: number; // unix seconds
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
};

export type History = {
  symbol: string;
  name: string;
  currency: string;
  exchange: string;
  price: number;
  marketTime: number;
  bars: Bar[];
  /**
   * True when the exchange session is open right now and the last bar is
   * today's: that bar is "장중 잠정" (not a confirmed daily close). Signals
   * must be computed on `bars` without it (see `confirmedBars`).
   */
  provisional: boolean;
};

// ------------------------------------------------------------ sessions

type Session = { tz: string; open: number; close: number }; // minutes after local midnight

/** Regular sessions. Holidays are not modeled: on a holiday there is no bar for today. */
const SESSIONS = {
  us: { tz: "America/New_York", open: 9 * 60 + 30, close: 16 * 60 },
  kr: { tz: "Asia/Seoul", open: 9 * 60, close: 15 * 60 + 30 },
} satisfies Record<string, Session>;

/** Which regular session a Yahoo symbol trades in; null for 24h instruments (FX, crypto, futures). */
export function sessionFor(symbol: string): Session | null {
  if (/\.(KS|KQ)$/i.test(symbol) || /^\^(KS|KQ)/i.test(symbol)) return SESSIONS.kr;
  if (/=X$|=F$|-USD$|-KRW$/i.test(symbol)) return null;
  return SESSIONS.us;
}

function localParts(date: Date, tz: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return {
    day: `${get("year")}-${get("month")}-${get("day")}`,
    weekday: get("weekday"),
    minutes: Number(get("hour")) * 60 + Number(get("minute")),
  };
}

/** Is the regular session open at `now`? (Weekdays only; holidays not modeled.) */
export function isSessionOpen(session: Session, now = new Date()): boolean {
  const p = localParts(now, session.tz);
  if (p.weekday === "Sat" || p.weekday === "Sun") return false;
  return p.minutes >= session.open && p.minutes < session.close;
}

/** Last bar is provisional when the session is open and the bar belongs to today. */
export function isProvisional(symbol: string, bars: Bar[], now = new Date()): boolean {
  const session = sessionFor(symbol);
  const last = bars.at(-1);
  if (!session || !last || !isSessionOpen(session, now)) return false;
  return localParts(new Date(last.t * 1000), session.tz).day === localParts(now, session.tz).day;
}

/** Bars with a provisional intraday bar removed: what signals are computed on. */
export function confirmedBars(h: Pick<History, "bars" | "provisional">): Bar[] {
  return h.provisional ? h.bars.slice(0, -1) : h.bars;
}

type YahooChart = {
  chart: {
    result?: {
      meta: {
        symbol: string;
        currency?: string;
        fullExchangeName?: string;
        exchangeName?: string;
        longName?: string;
        shortName?: string;
        regularMarketPrice?: number;
        regularMarketTime?: number;
      };
      timestamp?: number[];
      indicators: {
        quote: {
          open: (number | null)[];
          high: (number | null)[];
          low: (number | null)[];
          close: (number | null)[];
          volume: (number | null)[];
        }[];
      };
    }[];
    error?: { description?: string } | null;
  };
};

// ------------------------------------------------------------ Naver (KRX)

const NAVER_INDEX: Record<string, { code: string; name: string }> = {
  "^KS11": { code: "KOSPI", name: "코스피" },
  "^KQ11": { code: "KOSDAQ", name: "코스닥" },
  "^KS200": { code: "KPI200", name: "코스피 200" },
};

/** Symbols served from Naver: KRX stock/ETF codes and the Korean indexes above. */
export function isNaverSymbol(symbol: string) {
  return /^\d{6}\.(KS|KQ)$/i.test(symbol) || symbol.toUpperCase() in NAVER_INDEX;
}

type NaverDay = {
  localDate: string; // YYYYMMDD
  closePrice: number;
  openPrice: number;
  highPrice: number;
  lowPrice: number;
  accumulatedTradingVolume: number;
};
type NaverBasic = { stockName?: string; closePrice?: string; localTradedAt?: string };

const NAVER_HEADERS = { "User-Agent": "Mozilla/5.0 (stockdash)" };

async function naverJson<T>(url: string, label: string): Promise<T> {
  const res = await fetch(url, { headers: NAVER_HEADERS, signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`${label}: HTTP ${res.status}`);
  return (await res.json()) as T;
}

const ymd = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: "Asia/Seoul" }).replaceAll("-", "");

async function fetchNaverHistory(symbol: string, years: number): Promise<History> {
  const sym = symbol.toUpperCase();
  const index = NAVER_INDEX[sym];
  const code = index ? index.code : sym.slice(0, 6);
  const now = new Date();
  const start = new Date(now.getTime() - (years * 366 + 10) * 86_400_000);
  const path = index ? `index/${code}` : `item/${code}`;
  const [days, basic] = await Promise.all([
    naverJson<NaverDay[]>(
      `https://api.stock.naver.com/chart/domestic/${path}/day?startDateTime=${ymd(start)}0000&endDateTime=${ymd(now)}2359`,
      symbol,
    ),
    index
      ? Promise.resolve<NaverBasic>({})
      : naverJson<NaverBasic>(`https://m.stock.naver.com/api/stock/${code}/basic`, symbol).catch(
          (): NaverBasic => ({}),
        ),
  ]);
  if (!Array.isArray(days)) throw new Error(`${symbol}: no data`);

  const bars: Bar[] = [];
  for (const d of days) {
    if (!Number.isFinite(d.closePrice) || d.closePrice <= 0) continue;
    const date = `${d.localDate.slice(0, 4)}-${d.localDate.slice(4, 6)}-${d.localDate.slice(6, 8)}`;
    bars.push({
      t: Date.parse(`${date}T09:00:00+09:00`) / 1000, // bar = KRX trading day (09:00 KST open)
      o: d.openPrice || d.closePrice,
      h: d.highPrice || d.closePrice,
      l: d.lowPrice || d.closePrice,
      c: d.closePrice,
      v: d.accumulatedTradingVolume ?? 0, // KRX regular market (NXT not included)
    });
  }
  if (bars.length === 0) throw new Error(`${symbol}: empty history`);

  const last = bars[bars.length - 1];
  const live = basic.closePrice ? Number(basic.closePrice.replaceAll(",", "")) : NaN;
  const tradedAt = basic.localTradedAt ? Date.parse(basic.localTradedAt) / 1000 : NaN;
  return {
    symbol: sym,
    name: index?.name ?? basic.stockName ?? sym,
    currency: "KRW",
    exchange: index ? "KRX" : sym.endsWith(".KQ") ? "KOSDAQ" : "KOSPI",
    price: Number.isFinite(live) && live > 0 ? live : last.c,
    marketTime: Number.isFinite(tradedAt) ? tradedAt : last.t,
    bars,
    provisional: isProvisional(sym, bars),
  };
}

// ------------------------------------------------------------ Yahoo

export async function fetchHistory(symbol: string, range = "2y"): Promise<History> {
  if (isNaverSymbol(symbol)) return fetchNaverHistory(symbol, Number.parseInt(range, 10) || 2);
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
    symbol,
  )}?range=${range}&interval=1d&includePrePost=false`;
  const res = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 (stockdash)" },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`${symbol}: HTTP ${res.status}`);
  const json = (await res.json()) as YahooChart;
  const result = json.chart.result?.[0];
  if (!result) throw new Error(`${symbol}: ${json.chart.error?.description ?? "no data"}`);

  const q = result.indicators.quote[0];
  const bars: Bar[] = [];
  (result.timestamp ?? []).forEach((t, i) => {
    const c = q.close[i];
    if (c == null) return;
    bars.push({
      t,
      o: q.open[i] ?? c,
      h: q.high[i] ?? c,
      l: q.low[i] ?? c,
      c,
      v: q.volume[i] ?? 0,
    });
  });
  if (bars.length === 0) throw new Error(`${symbol}: empty history`);

  const m = result.meta;
  return {
    symbol: m.symbol,
    name: m.longName ?? m.shortName ?? m.symbol,
    currency: m.currency ?? "USD",
    exchange: m.fullExchangeName ?? m.exchangeName ?? "",
    price: m.regularMarketPrice ?? bars[bars.length - 1].c,
    marketTime: m.regularMarketTime ?? bars[bars.length - 1].t,
    bars,
    provisional: isProvisional(m.symbol, bars),
  };
}

/** Fetch many symbols with bounded concurrency; failures are dropped and reported. */
export async function fetchMany(symbols: string[], concurrency = 8) {
  const results = new Map<string, History>();
  const errors: string[] = [];
  let next = 0;
  async function worker() {
    while (next < symbols.length) {
      const sym = symbols[next++];
      try {
        results.set(sym, await fetchHistory(sym));
      } catch (e) {
        errors.push(e instanceof Error ? e.message : `${sym}: failed`);
      }
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker));
  return { results, errors };
}
