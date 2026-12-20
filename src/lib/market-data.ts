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
};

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

export async function fetchHistory(symbol: string, range = "1y"): Promise<History> {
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
