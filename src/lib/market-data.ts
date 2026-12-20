// Market-data provider. Uses Yahoo Finance's public chart endpoint (free, no
// API key, unofficial). To switch providers, reimplement `fetchHistory` with
// the same return shape; nothing else depends on Yahoo.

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

export async function fetchHistory(symbol: string, range = "2y"): Promise<History> {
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
