// Network sources of the events layer. Each fetcher (except the corpCode
// download) is cached for a day ('use cache' + cacheLife("days"), keyed by the
// date it is asked for) and
// THROWS on failure, so a failure is never cached and the caller turns it
// into "미확인". Public market data only; nothing personal is sent or cached.
//
// - DART OpenAPI (opendart.fss.or.kr, DART_API_KEY): corpCode.xml (stock code →
//   corp code; downloaded by the dart-corp cron and stored in the DB) and
//   list.json (a company's disclosures over a date range).
// - Naver mobile API (m.stock.naver.com, free, unofficial): per-stock trading
//   halt status and the 관리종목 lists for KOSPI/KOSDAQ.
// - Finnhub (finnhub.io, FINNHUB_API_KEY, free plan): US earnings calendar.

import { cacheLife, cacheTag } from "next/cache";
import { parseCorpCodes, unzipFirst } from "./zip";

const TIMEOUT = 15_000;

// ------------------------------------------------------------ DART

const DART = "https://opendart.fss.or.kr/api";

export const hasDartKey = () => !!process.env.DART_API_KEY;

/**
 * Downloads corpCode.xml and returns stock code → DART corp code (listed companies only).
 * Not cached and slow (a ~3.6 MB zip; over a minute from outside Korea): only the
 * dart-corp cron and scripts call it, pages read the stored copy (dart-corp.ts).
 */
export async function downloadDartCorpCodes(timeoutMs = 240_000): Promise<Record<string, string>> {
  const key = process.env.DART_API_KEY;
  if (!key) throw new Error("DART_API_KEY 미설정");
  let buf: Buffer;
  try {
    const res = await fetch(`${DART}/corpCode.xml?crtfc_key=${encodeURIComponent(key)}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`DART corpCode HTTP ${res.status}`);
    buf = Buffer.from(await res.arrayBuffer());
  } catch (e) {
    if (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError")) {
      throw new Error(`DART corpCode: ${Math.round(timeoutMs / 1000)}초 안에 내려받지 못함`);
    }
    throw e;
  }
  if (buf.subarray(0, 2).toString() !== "PK") {
    // Errors come back as a small XML/JSON body with status and message.
    const text = buf.toString("utf8").slice(0, 300);
    const msg = /<message>([^<]*)<\/message>/.exec(text)?.[1] ?? /"message"\s*:\s*"([^"]*)"/.exec(text)?.[1] ?? text;
    throw new Error(`DART corpCode: ${msg}`);
  }
  const map = parseCorpCodes(unzipFirst(buf).toString("utf8"));
  if (Object.keys(map).length === 0) throw new Error("DART corpCode: 빈 목록");
  return map;
}

export type DartItem = { rcept_no: string; report_nm: string; rcept_dt: string; flr_nm: string; rm: string };

type DartList = {
  status: string;
  message: string;
  page_no?: number;
  total_page?: number;
  list?: DartItem[];
};

/** A company's disclosures filed between bgn and end (YYYYMMDD), newest first. */
export async function dartList(corpCode: string, bgn: string, end: string, maxPages: number): Promise<DartItem[]> {
  "use cache";
  cacheLife("days");
  // No per-stock tag: inner cache tags are carried up to the snapshot entry around
  // this call, and one per KR stock (~360) made the remote cache refuse it (413).
  // Nothing invalidates per-stock tags; "events" is enough.
  cacheTag("events");
  const key = process.env.DART_API_KEY;
  if (!key) throw new Error("DART_API_KEY 미설정");
  const out: DartItem[] = [];
  for (let page = 1; page <= maxPages; page++) {
    const url =
      `${DART}/list.json?crtfc_key=${encodeURIComponent(key)}&corp_code=${corpCode}` +
      `&bgn_de=${bgn}&end_de=${end}&page_no=${page}&page_count=100`;
    const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(TIMEOUT) });
    if (!res.ok) throw new Error(`DART list HTTP ${res.status}`);
    const json = (await res.json()) as DartList;
    if (json.status === "013") break; // 조회된 데이터가 없습니다
    if (json.status !== "000") throw new Error(`DART ${json.status}: ${json.message}`);
    out.push(...(json.list ?? []));
    if (!json.total_page || page >= json.total_page) break;
  }
  return out;
}

// ------------------------------------------------------------ Naver (KRX status)

const NAVER = "https://m.stock.naver.com/api";
const NAVER_HEADERS = { "User-Agent": "Mozilla/5.0 (stockdash)" };

async function naverJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: NAVER_HEADERS, cache: "no-store", signal: AbortSignal.timeout(TIMEOUT) });
  if (!res.ok) throw new Error(`naver HTTP ${res.status}`);
  return (await res.json()) as T;
}

type NaverList = { totalCount?: number; stocks?: { itemCode: string }[] };

/** 6-digit codes on Naver's 관리종목 lists (KOSPI + KOSDAQ). */
export async function naverManagedCodes(dateKey: string): Promise<string[]> {
  "use cache";
  cacheLife("days");
  cacheTag("events", `managed:${dateKey}`);
  const codes: string[] = [];
  for (const market of ["KOSPI", "KOSDAQ"]) {
    for (let page = 1; page <= 10; page++) {
      const j = await naverJson<NaverList>(`${NAVER}/stocks/management/${market}?page=${page}&pageSize=100`);
      if (!Array.isArray(j.stocks)) throw new Error("naver management: 형식 오류");
      codes.push(...j.stocks.map((s) => s.itemCode));
      if (j.stocks.length < 100 || (j.totalCount != null && page * 100 >= j.totalCount)) break;
    }
  }
  return codes;
}

type NaverBasic = { tradeStopType?: { name?: string }; tradableStatus?: string };

/** True when Naver reports the stock as halted (매매거래정지). `dateKey` only keys the cache per day. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export async function naverHalted(code: string, dateKey: string): Promise<boolean> {
  "use cache";
  cacheLife("days");
  cacheTag("events"); // no per-stock tag (see dartList)
  const j = await naverJson<NaverBasic>(`${NAVER}/stock/${code}/basic`);
  const stop = j.tradeStopType?.name;
  if (!stop && !j.tradableStatus) throw new Error("naver basic: 거래 상태 없음");
  return stop === "HALTED" || j.tradableStatus === "halt";
}

// ------------------------------------------------------------ Finnhub (US earnings)

export const hasFinnhubKey = () => !!process.env.FINNHUB_API_KEY;

export type EarningsDate = { symbol: string; date: string; hour: string };

/** US earnings calendar between from and to (YYYY-MM-DD), all symbols. */
export async function finnhubEarnings(from: string, to: string): Promise<EarningsDate[]> {
  "use cache";
  cacheLife("days");
  cacheTag("events", `finnhub:${from}`);
  const key = process.env.FINNHUB_API_KEY;
  if (!key) throw new Error("FINNHUB_API_KEY 미설정");
  const res = await fetch(
    `https://finnhub.io/api/v1/calendar/earnings?from=${from}&to=${to}&token=${encodeURIComponent(key)}`,
    { cache: "no-store", signal: AbortSignal.timeout(TIMEOUT) },
  );
  if (!res.ok) throw new Error(`Finnhub HTTP ${res.status}`);
  const json = (await res.json()) as { earningsCalendar?: { symbol?: string; date?: string; hour?: string }[] };
  if (!Array.isArray(json.earningsCalendar)) throw new Error("Finnhub: 형식 오류");
  return json.earningsCalendar.flatMap((e) =>
    e.symbol && e.date ? [{ symbol: e.symbol.toUpperCase(), date: e.date, hour: e.hour ?? "" }] : [],
  );
}
