// Where the universe comes from (researched 2026-12):
// - KOSPI 200 members: Naver m.stock.naver.com/api/index/KPI200/enrollStocks (60 per page).
// - KOSDAQ 150 members: no reachable free source. KRX 정보데이터시스템 now needs a login,
//   Naver answers "지수의 구성종목을 서비스하지 않는 지수" and ETF pages list the top 10
//   only. Fallback: the official list pasted into data/universe/kosdaq150.json (an array
//   of 6-digit codes) when present, else the KOSDAQ market-cap top 150 common
//   stocks (labeled 코스닥150 근사).
// - KOSPI/KOSDAQ full lists with the last day's trading value and trading status:
//   Naver index/KOSPI|KOSDAQ/enrollStocks (market-cap order).
// - KR industry (업종): Naver api/stocks/industry (79 groups) and each group's members.
// - S&P 500 / Nasdaq-100 members: Naver api.stock.naver.com/index/.INX|.NDX/enrollStocks,
//   which also carry the TRBC industry code and the last OHLC.
// - GICS sectors: github.com/datasets/s-and-p-500-companies (constituents.csv).

import { limiterFor, sleep } from "../prices/throttle";

const HEADERS = { "User-Agent": "Mozilla/5.0 (stockdash)" };

async function getJson<T>(url: string, provider: "naver" | "yahoo" = "naver", tries = 2): Promise<T> {
  const run = limiterFor(provider);
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      return await run(async () => {
        const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(15_000) });
        if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
        return (await res.json()) as T;
      });
    } catch (e) {
      last = e;
      await sleep(500 * (i + 1));
    }
  }
  throw last instanceof Error ? last : new Error(String(last));
}

const num = (s: unknown) => {
  const n = Number(String(s ?? "").replaceAll(",", ""));
  return Number.isFinite(n) ? n : null;
};

export type KrListItem = {
  code: string;
  symbol: string; // ######.KS / .KQ
  name: string;
  etf: boolean;
  /** Last session's trading value in KRW (Naver reports 백만원). */
  tradingValue: number | null;
  /** Market cap in KRW (Naver reports 억원). */
  marketCap: number | null;
  halted: boolean;
  /** Current (or last) price, volume and the quote time (KST ISO). */
  price: number | null;
  volume: number | null;
  tradedAt: string | null;
};

type NaverKrStock = {
  itemCode: string;
  stockName: string;
  sosok: string;
  stockEndType: string;
  accumulatedTradingValue?: string;
  marketValue?: string;
  tradeStopType?: { name?: string };
  closePrice?: string;
  accumulatedTradingVolume?: string;
  localTradedAt?: string;
};

const krItem = (x: NaverKrStock): KrListItem => {
  const tv = num(x.accumulatedTradingValue);
  const mc = num(x.marketValue);
  return {
    code: x.itemCode,
    symbol: `${x.itemCode}.${x.sosok === "1" ? "KQ" : "KS"}`,
    name: x.stockName,
    etf: x.stockEndType !== "stock",
    tradingValue: tv != null ? tv * 1e6 : null,
    marketCap: mc != null ? mc * 1e8 : null,
    halted: !!x.tradeStopType?.name && x.tradeStopType.name !== "TRADING",
    price: num(x.closePrice),
    volume: num(x.accumulatedTradingVolume),
    tradedAt: x.localTradedAt ?? null,
  };
};

/** Members of a Naver domestic index (KPI200, KOSPI, KOSDAQ), in Naver's order (market cap). */
export async function naverKrIndexMembers(code: "KPI200" | "KOSPI" | "KOSDAQ", maxPages = 60): Promise<KrListItem[]> {
  const out: KrListItem[] = [];
  for (let page = 1; page <= maxPages; page++) {
    const rows = await getJson<NaverKrStock[]>(`https://m.stock.naver.com/api/index/${code}/enrollStocks?page=${page}&pageSize=60`);
    if (!Array.isArray(rows) || rows.length === 0) break;
    out.push(...rows.map(krItem));
    if (rows.length < 60) break;
  }
  return out;
}

export type KrIndustry = { no: number; name: string };

export async function naverKrIndustries(): Promise<KrIndustry[]> {
  const out: KrIndustry[] = [];
  for (let page = 1; page <= 5; page++) {
    const d = await getJson<{ groups: KrIndustry[]; totalCount: number }>(`https://m.stock.naver.com/api/stocks/industry?page=${page}&pageSize=60`);
    out.push(...d.groups.map((g) => ({ no: g.no, name: g.name })));
    if (out.length >= d.totalCount || d.groups.length === 0) break;
  }
  return out;
}

export async function naverKrIndustryMembers(no: number): Promise<string[]> {
  const codes: string[] = [];
  for (let page = 1; page <= 20; page++) {
    const d = await getJson<{ stocks: NaverKrStock[]; totalCount: number }>(`https://m.stock.naver.com/api/stocks/industry/${no}?page=${page}&pageSize=100`);
    codes.push(...d.stocks.map((s) => s.itemCode));
    if (codes.length >= d.totalCount || d.stocks.length === 0) break;
  }
  return codes;
}

/** code → 업종 name over all 79 Naver industry groups. */
export async function naverKrIndustryByCode(): Promise<Map<string, string>> {
  const groups = await naverKrIndustries();
  const lists = await Promise.all(groups.map((g) => naverKrIndustryMembers(g.no).then((c) => ({ g, c }))));
  const m = new Map<string, string>();
  for (const { g, c } of lists) for (const code of c) if (!m.has(code)) m.set(code, g.name);
  return m;
}

export type UsListItem = {
  symbol: string; // Yahoo form: BRK-B
  name: string;
  nameKo: string;
  trbc: string | null;
  quote: { o: number; h: number; l: number; c: number; v: number; tradedAt: string } | null;
};

type NaverWorldStock = {
  symbolCode: string;
  stockName: string;
  stockNameEng?: string;
  industryCodeType?: { code?: string } | null;
  openPrice?: string;
  highPrice?: string;
  lowPrice?: string;
  closePrice?: string;
  accumulatedTradingVolume?: string;
  localTradedAt?: string;
};

/** Naver's symbol ("BRK B", "BF.B") → Yahoo's ("BRK-B", "BF-B"). */
export const yahooSymbol = (s: string) => s.trim().replace(/[ .]/g, "-").toUpperCase();

export async function naverUsIndexMembers(code: ".INX" | ".NDX"): Promise<UsListItem[]> {
  const out: UsListItem[] = [];
  for (let page = 1; page <= 10; page++) {
    const d = await getJson<{ stocks?: NaverWorldStock[] }>(`https://api.stock.naver.com/index/${code}/enrollStocks?page=${page}&pageSize=100`);
    const rows = d.stocks ?? [];
    for (const x of rows) {
      const c = num(x.closePrice);
      out.push({
        symbol: yahooSymbol(x.symbolCode),
        name: x.stockNameEng ?? x.stockName,
        nameKo: x.stockName,
        trbc: x.industryCodeType?.code ?? null,
        quote:
          c != null && x.localTradedAt
            ? {
                o: num(x.openPrice) ?? c,
                h: num(x.highPrice) ?? c,
                l: num(x.lowPrice) ?? c,
                c,
                v: num(x.accumulatedTradingVolume) ?? 0,
                tradedAt: x.localTradedAt,
              }
            : null,
      });
    }
    if (rows.length < 100) break;
  }
  return out;
}

/** symbol → GICS sector from the S&P 500 constituents file. */
export async function gicsSectors(): Promise<Map<string, string>> {
  const run = limiterFor("yahoo");
  const text = await run(async () => {
    const res = await fetch("https://raw.githubusercontent.com/datasets/s-and-p-500-companies/main/data/constituents.csv", {
      headers: HEADERS,
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`GICS csv HTTP ${res.status}`);
    return res.text();
  });
  const m = new Map<string, string>();
  for (const line of text.split("\n").slice(1)) {
    // Symbol,Security,GICS Sector,… — Security may be quoted with commas.
    const cells = line.match(/("([^"]|"")*"|[^,]*)(,|$)/g)?.map((c) => c.replace(/,$/, "").replace(/^"|"$/g, "")) ?? [];
    if (cells.length >= 3 && cells[0]) m.set(yahooSymbol(cells[0]), cells[2]);
  }
  return m;
}
