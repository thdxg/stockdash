// Korean index / KOSPI200 futures data from Naver's mobile stock API
// (m.stock.naver.com, free, no key, unofficial, 20-minute delay for futures).
// KRX's own data portal now requires a login, and Yahoo has no Korean
// derivatives or investor-flow data, so this is the source for the
// 선물·옵션 page. Nothing in the stock scores depends on it.

import { cacheLife, cacheTag } from "next/cache";

const BASE = "https://m.stock.naver.com";
const HEADERS = { "User-Agent": "Mozilla/5.0 (stockdash)" };

/** Naver index codes used here. */
export type NaverIndexCode = "KOSPI" | "KOSDAQ" | "KPI200" | "FUT";

export type DailyBar = { date: string; o: number; h: number; l: number; c: number }; // date = YYYY-MM-DD

/** Investor net buying for one day as Naver reports it (sign kept; null = not reported). */
export type InvestorDay = {
  date: string;
  individual: number | null;
  foreign: number | null;
  institution: number | null;
};

export type FuturesQuote = {
  name: string;
  expiryMonth: string | null; // e.g. "2027-03"
  price: number;
  prevClose: number;
  open: number;
  high: number;
  low: number;
  volume: number | null; // contracts
  tradingValue: number | null; // KRW
  tradedAt: string; // ISO with +09:00
  marketStatus: string; // "OPEN" | "CLOSE" | ...
};

export type KospiExtras = {
  program: { date: string; arbitrage: number | null; nonArbitrage: number | null; total: number | null } | null;
  breadth: { rise: number; fall: number; steady: number; upper: number; lower: number } | null;
};

/** "+8,154" → 8154, "-2,451" → -2451; anything unparsable → null (never 0). */
export function parseNum(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string") return null;
  const s = v.replace(/[,+\s]/g, "");
  if (s === "" || s === "-" || s === "N/A") return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE}${path}`, { headers: HEADERS, signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`naver ${path}: HTTP ${res.status}`);
  const text = await res.text();
  if (text.trimStart().startsWith("<")) throw new Error(`naver ${path}: not JSON`);
  return JSON.parse(text) as T;
}

type RawPrice = { localTradedAt: string; closePrice: string; openPrice: string; highPrice: string; lowPrice: string };

/** Daily bars, oldest first. Naver pages at most 60 rows per request. */
export async function fetchDailyBars(code: NaverIndexCode, count: number): Promise<DailyBar[]> {
  "use cache";
  cacheLife("minutes");
  cacheTag("market", "derivatives");
  const pageSize = 60;
  const pages = Math.ceil(count / pageSize);
  const rows = (
    await Promise.all(
      Array.from({ length: pages }, (_, i) =>
        getJson<RawPrice[]>(`/api/index/${code}/price?pageSize=${pageSize}&page=${i + 1}`),
      ),
    )
  ).flat();
  const byDate = new Map<string, DailyBar>();
  for (const r of rows) {
    const c = parseNum(r.closePrice);
    if (c == null) continue;
    byDate.set(r.localTradedAt, {
      date: r.localTradedAt,
      o: parseNum(r.openPrice) ?? c,
      h: parseNum(r.highPrice) ?? c,
      l: parseNum(r.lowPrice) ?? c,
      c,
    });
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)).slice(-count);
}

type RawTrend = { bizdate: string; personalValue: string; foreignValue: string; institutionalValue: string };

/**
 * Investor net buying for one trading day. `settled` is part of the cache key:
 * a day fetched while still in progress is cached briefly, the same day
 * fetched after it has closed is cached for a long time.
 * Naver answers non-trading days with all zeros, so all-zero rows are treated as "not reported".
 */
export async function fetchInvestorDay(
  code: "KOSPI" | "KOSDAQ" | "FUT",
  date: string,
  settled: boolean,
): Promise<InvestorDay> {
  "use cache";
  if (settled) cacheLife("max");
  else cacheLife("minutes");
  cacheTag("derivatives");
  const raw = await getJson<RawTrend>(`/api/index/${code}/trend?bizdate=${date.replaceAll("-", "")}`);
  const ind = parseNum(raw.personalValue);
  const fgn = parseNum(raw.foreignValue);
  const ins = parseNum(raw.institutionalValue);
  const sameDay = raw.bizdate === date.replaceAll("-", "");
  const allZero = ind === 0 && fgn === 0 && ins === 0;
  if (!sameDay || allZero) return { date, individual: null, foreign: null, institution: null };
  return { date, individual: ind, foreign: fgn, institution: ins };
}

type RawDetail = {
  result: {
    name: string;
    expiryMonth?: string;
    currentPrice: number;
    previousClosingPrice: number;
    openPrice: number;
    highPrice: number;
    lowPrice: number;
    accumulatedTradingVolume?: number;
    accumulatedTradingValue?: number;
    localTradedAt: string;
  };
};
type RawBasic = { marketStatus?: string };

export async function fetchFuturesQuote(): Promise<FuturesQuote> {
  "use cache";
  cacheLife("minutes");
  cacheTag("market", "derivatives");
  const [detail, basic] = await Promise.all([
    getJson<RawDetail>(`/front-api/domestic/index/detail?indexCode=FUT`),
    getJson<RawBasic>(`/api/index/FUT/basic`),
  ]);
  const r = detail.result;
  return {
    name: r.name,
    expiryMonth: r.expiryMonth ?? null,
    price: r.currentPrice,
    prevClose: r.previousClosingPrice,
    open: r.openPrice,
    high: r.highPrice,
    low: r.lowPrice,
    volume: r.accumulatedTradingVolume ?? null,
    tradingValue: r.accumulatedTradingValue ?? null,
    tradedAt: r.localTradedAt,
    marketStatus: basic.marketStatus ?? "UNKNOWN",
  };
}

type RawIntegration = {
  programTrendInfo?: {
    bizdate: string;
    indexDifferenceReal?: string;
    indexBiDifferenceReal?: string;
    indexTotalReal?: string;
  } | null;
  upDownStockInfo?: {
    upperCount: string;
    riseCount: string;
    lowerCount: string;
    fallCount: string;
    steadyCount: string;
  } | null;
};

/** Today's KOSPI program trading (차익/비차익) and advancers/decliners. Naver offers no history for these. */
export async function fetchKospiExtras(): Promise<KospiExtras> {
  "use cache";
  cacheLife("minutes");
  cacheTag("market", "derivatives");
  const raw = await getJson<RawIntegration>(`/api/index/KOSPI/integration`);
  const p = raw.programTrendInfo;
  const b = raw.upDownStockInfo;
  const counts = b
    ? [b.riseCount, b.fallCount, b.steadyCount, b.upperCount, b.lowerCount].map(parseNum)
    : [];
  const [rise, fall, steady, upper, lower] = counts;
  return {
    program: p
      ? {
          date: `${p.bizdate.slice(0, 4)}-${p.bizdate.slice(4, 6)}-${p.bizdate.slice(6, 8)}`,
          arbitrage: parseNum(p.indexDifferenceReal),
          nonArbitrage: parseNum(p.indexBiDifferenceReal),
          total: parseNum(p.indexTotalReal),
        }
      : null,
    breadth:
      rise != null && fall != null && steady != null && upper != null && lower != null
        ? { rise, fall, steady, upper, lower }
        : null,
  };
}
