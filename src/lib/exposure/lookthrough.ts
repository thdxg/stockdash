// ETF look-through sources (researched 2026-12):
// - Naver m.stock.naver.com/api/stock/{code}/etfAnalysis: for KRX-listed ETFs the
//   top 10 constituents (Korean-stock ETFs: code + weight; foreign-stock and bond
//   ETFs: names only, weight "-"), plus asset / country / sector breakdowns with
//   weights for every ETF. No full holdings list (PDF) and no explicit 기준일 for
//   the constituents: the response's performance reference date is used and
//   labeled as such. Returns 404 for a non-ETF code (used to tell ETFs apart).
// - Issuer PDF files / KRX PDF (full holdings): not reachable from this app
//   (KRX needs a login, issuer sites are not on the network allow-list).
// - Otherwise: the owner enters the top 10 by hand with a 기준일 (manual entry),
//   which overrides the constituent list; breakdowns stay from Naver when present.
//
// Personal data lives next to it (manual entries), so this is only read on
// private pages, never in a shared cache.

import { isKrxBareCode } from "../krx-code";
import { getDb, type Queryable } from "../db/client";
import { limiterFor, sleep } from "../prices/throttle";
import { NAVER_SECTOR, type LookThrough, type PSector, stockKey } from "./rules";

type NaverEtf = {
  itemCode: string;
  itemName: string;
  returnPerformanceReferenceDate?: string;
  assetPortfolioList?: { detailTypeCode: string; weight: number }[];
  countryPortfolioList?: { detailTypeCode: string; weight: number }[];
  sectorPortfolioList?: { detailTypeCode: string; weight: number }[];
  etfTop10MajorConstituentAssets?: { itemCode: string; itemName: string; etfWeight: string }[];
};

export type ManualLookThrough = {
  asOf: string;
  constituents: { symbol: string | null; name: string; weightPct: number }[];
  hedged?: boolean;
  note?: string;
};

const pctOf = (s: string) => {
  const n = Number(String(s).replace("%", "").replaceAll(",", ""));
  return Number.isFinite(n) && n > 0 ? n : null;
};

/** Pure: Naver's ETF analysis → LookThrough. `resolve` maps a 6-digit code to our symbol. */
export function parseNaverEtf(d: NaverEtf, symbol: string, resolve: (code: string) => string): LookThrough {
  const assets = { equity: 0, bond: 0, cash: 0, other: 0 };
  for (const a of d.assetPortfolioList ?? []) {
    if (a.detailTypeCode === "EQUITY") assets.equity += a.weight;
    else if (a.detailTypeCode === "BOND") assets.bond += a.weight;
    else if (a.detailTypeCode === "CASH") assets.cash += a.weight;
    else assets.other += a.weight;
  }
  const countries: Record<string, number> = {};
  for (const c of d.countryPortfolioList ?? []) if (c.weight > 0) countries[c.detailTypeCode] = (countries[c.detailTypeCode] ?? 0) + c.weight;
  const sectors: Partial<Record<PSector, number>> = {};
  for (const s of d.sectorPortfolioList ?? []) {
    const k = NAVER_SECTOR[s.detailTypeCode] ?? "UNCLASSIFIED";
    if (s.weight > 0) sectors[k] = (sectors[k] ?? 0) + s.weight;
  }
  const constituents = (d.etfTop10MajorConstituentAssets ?? []).map((c) => {
    const sym = isKrxBareCode(c.itemCode) ? resolve(c.itemCode) : null;
    return { key: stockKey(sym, c.itemName), symbol: sym, name: c.itemName, weightPct: pctOf(c.etfWeight) };
  });
  const notes: string[] = [];
  const ref = d.returnPerformanceReferenceDate?.match(/^(\d{4})\.(\d{2})\.(\d{2})$/);
  if (ref) notes.push("기준일: 네이버 ETF 분석의 성과 기준일 (구성종목 기준일은 별도 제공되지 않음)");
  if (constituents.length && constituents.every((c) => c.weightPct == null)) notes.push("상위 구성종목 비중 미제공 (해외·채권형): 종목 단위 투시는 수동 입력 필요");
  if (constituents.length) notes.push(`상위 ${constituents.length}개 종목만 제공 (전체 구성종목 아님)`);
  return {
    symbol,
    name: d.itemName,
    source: "naver",
    asOf: ref ? `${ref[1]}-${ref[2]}-${ref[3]}` : null,
    constituents,
    countries,
    sectors,
    assets,
    hedged: /\(H\)/.test(d.itemName),
    notes,
  };
}

/** Manual top 10 over the auto data (breakdowns kept from Naver when present). */
export function applyManual(auto: LookThrough | null, m: ManualLookThrough, symbol: string, name: string): LookThrough {
  const constituents = m.constituents.map((c) => ({ key: stockKey(c.symbol, c.name), symbol: c.symbol, name: c.name, weightPct: c.weightPct }));
  const base: LookThrough = auto ?? {
    symbol,
    name,
    source: "manual",
    asOf: null,
    constituents: [],
    countries: {},
    sectors: {},
    assets: { equity: 100, bond: 0, cash: 0, other: 0 },
    hedged: /\(H\)/.test(name),
    notes: ["국가·섹터·자산 구성 정보 없음 (수동 입력은 구성종목만)"],
  };
  return {
    ...base,
    source: auto ? "naver+manual" : "manual",
    asOf: m.asOf,
    constituents,
    hedged: m.hedged ?? base.hedged,
    notes: [`구성종목: 수동 입력 (기준일 ${m.asOf})${m.note ? ` — ${m.note}` : ""}`, ...base.notes.filter((n) => !n.startsWith("상위") && !n.startsWith("기준일"))],
  };
}

/** Naver's ETF analysis for a KRX code; null when it is not an ETF (404). */
export async function fetchNaverEtf(symbol: string, resolve: (code: string) => string): Promise<LookThrough | null> {
  const code = symbol.slice(0, 6);
  const run = limiterFor("naver");
  for (let i = 0; i < 2; i++) {
    const res = await run(() => fetch(`https://m.stock.naver.com/api/stock/${code}/etfAnalysis`, { headers: { "User-Agent": "Mozilla/5.0 (stockdash)" }, signal: AbortSignal.timeout(10_000) }));
    if (res.status === 404) return null;
    if (res.ok) {
      const d = (await res.json()) as NaverEtf;
      if (!d || !d.itemCode) return null;
      return parseNaverEtf(d, symbol, resolve);
    }
    if (i === 0) await sleep(800);
    else throw new Error(`etfAnalysis ${code}: HTTP ${res.status}`);
  }
  return null;
}

// ---------------------------------------------------------------- store

type Row = { symbol: string; name: string; auto: unknown; auto_fetched_at: unknown; auto_error: string | null; manual: unknown; updated_at: unknown };
const parse = <T,>(v: unknown): T | null => (v == null ? null : typeof v === "string" ? (JSON.parse(v) as T) : (v as T));

export type StoredLookThrough = { symbol: string; name: string; auto: LookThrough | null; autoFetchedAt: number | null; autoError: string | null; manual: ManualLookThrough | null };

export async function listLookThrough(): Promise<StoredLookThrough[]> {
  const db = await getDb();
  const rows = await db.query<Row>(`SELECT * FROM etf_lookthrough ORDER BY symbol`);
  return rows.map((r) => ({
    symbol: r.symbol,
    name: r.name,
    auto: parse<LookThrough>(r.auto),
    autoFetchedAt: r.auto_fetched_at ? new Date(r.auto_fetched_at as string).getTime() : null,
    autoError: r.auto_error,
    manual: parse<ManualLookThrough>(r.manual),
  }));
}

/** `auto` null + error: the fetch failed (the old auto data is kept). `notEtf`: Naver says it is not an ETF. */
export async function saveAuto(symbol: string, name: string, r: { auto: LookThrough | null; error: string | null; notEtf?: boolean }) {
  const db = await getDb();
  await db.query(
    `INSERT INTO etf_lookthrough (symbol, name, auto, auto_fetched_at, auto_error, updated_at) VALUES ($1, $2, $3::text::jsonb, now(), $4, now())
     ON CONFLICT (symbol) DO UPDATE SET name = EXCLUDED.name,
       auto = CASE WHEN $4::text IS NULL THEN EXCLUDED.auto ELSE etf_lookthrough.auto END,
       auto_fetched_at = now(), auto_error = $4, updated_at = now()`,
    [symbol, name, r.auto ? JSON.stringify(r.auto) : r.notEtf ? JSON.stringify({ notEtf: true }) : null, r.error],
  );
}

export async function saveManual(symbol: string, name: string, m: ManualLookThrough | null, q?: Queryable) {
  const db = q ?? (await getDb());
  await db.query(
    `INSERT INTO etf_lookthrough (symbol, name, manual, updated_at) VALUES ($1, $2, $3::text::jsonb, now())
     ON CONFLICT (symbol) DO UPDATE SET manual = EXCLUDED.manual, name = CASE WHEN EXCLUDED.name = '' THEN etf_lookthrough.name ELSE EXCLUDED.name END, updated_at = now()`,
    [symbol, name, m ? JSON.stringify(m) : null],
  );
}

/** Effective look-through for one stored row. */
export function effectiveLookThrough(r: StoredLookThrough): LookThrough | null {
  const auto = r.auto && !(r.auto as unknown as { notEtf?: boolean }).notEtf ? r.auto : null;
  if (r.manual) return applyManual(auto, r.manual, r.symbol, r.name);
  return auto;
}

export const isNotEtf = (r: StoredLookThrough) => !!(r.auto as unknown as { notEtf?: boolean } | null)?.notEtf;
