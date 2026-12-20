// Composes the tracked universe from the source lists (pure, testable).
// Chart layer input (ch12 선정 흐름: the population that breadth, RS percentiles
// and the selection funnel are computed over). Every size below is a 가정값.

import { KR_INDUSTRY_SECTOR, US_GICS_SECTOR, US_TRBC_SECTOR } from "./sector-map";
import type { KrListItem, UsListItem } from "./sources";
import type { MarketId } from "../universe";

export const UNIVERSE_ASSUMED = {
  /** KOSDAQ 150 fallback size when the official list is not available. */
  kosdaqApproxN: 150,
  /** 거래대금 상위 N (last session's trading value) added on top of the index members. */
  valueTopN: 50,
} as const;

export type UniverseSource = "kospi200" | "kosdaq150" | "kosdaq150Approx" | "valueTop" | "sp500" | "ndx100" | "core";

export const UNIVERSE_SOURCE_KO: Record<UniverseSource, string> = {
  kospi200: "코스피200",
  kosdaq150: "코스닥150",
  kosdaq150Approx: "코스닥150 근사(시총 상위)",
  valueTop: "거래대금 상위",
  sp500: "S&P 500",
  ndx100: "나스닥100",
  core: "기본 추적 종목",
};

export type SectorBasis = "curated" | "naver" | "gics" | "trbc" | "none";

export type UniverseMember = {
  market: MarketId;
  symbol: string;
  name: string;
  sources: UniverseSource[];
  /** Sector id with an ETF (universe.ts), or null. */
  sectorId: string | null;
  /** Raw industry / GICS sector name from the source (peer group when sectorId is null). */
  industry: string | null;
  sectorBasis: SectorBasis;
  /** 보통주 (not preferred, SPAC or ETF). */
  common: boolean;
  asOf: string;
};

export type CuratedStock = { symbol: string; name: string; sectorId: string };

/** KRX common stock: 6-digit code ending in 0 (preferred shares end in 5/7/9/K…), not a SPAC. */
export function krCommon(code: string, name: string, etf = false): boolean {
  return !etf && /^\d{5}0$/.test(code) && !/스팩|기업인수목적/.test(name);
}

export function buildKrUniverse(input: {
  kospi200: KrListItem[];
  kospiAll: KrListItem[];
  kosdaqAll: KrListItem[];
  /** Official KOSDAQ 150 codes, when provided (data/universe/kosdaq150.json). */
  kosdaq150Official: string[] | null;
  industryByCode: Map<string, string>;
  curated: CuratedStock[];
  asOf: string;
  valueTopN?: number;
  kosdaqApproxN?: number;
}): UniverseMember[] {
  const bySym = new Map<string, UniverseMember>();
  const all = new Map<string, KrListItem>();
  for (const x of [...input.kospiAll, ...input.kosdaqAll, ...input.kospi200]) all.set(x.code, x);
  const add = (x: { symbol: string; code: string; name: string; etf?: boolean }, src: UniverseSource) => {
    const m = bySym.get(x.symbol);
    if (m) {
      if (!m.sources.includes(src)) m.sources.push(src);
      return;
    }
    const industry = input.industryByCode.get(x.code) ?? null;
    const mapped = industry != null ? KR_INDUSTRY_SECTOR[industry] ?? null : null;
    bySym.set(x.symbol, {
      market: "kr",
      symbol: x.symbol,
      name: x.name,
      sources: [src],
      sectorId: mapped,
      industry,
      sectorBasis: mapped ? "naver" : "none",
      common: krCommon(x.code, x.name, x.etf),
      asOf: input.asOf,
    });
  };

  for (const x of input.kospi200) add(x, "kospi200");
  if (input.kosdaq150Official?.length) {
    for (const code of input.kosdaq150Official) {
      const x = all.get(code);
      add(x ?? { code, symbol: `${code}.KQ`, name: code }, "kosdaq150");
    }
  } else {
    const n = input.kosdaqApproxN ?? UNIVERSE_ASSUMED.kosdaqApproxN;
    const commons = input.kosdaqAll.filter((x) => krCommon(x.code, x.name, x.etf));
    for (const x of commons.slice(0, n)) add(x, "kosdaq150Approx");
  }
  const topN = input.valueTopN ?? UNIVERSE_ASSUMED.valueTopN;
  const byValue = [...all.values()]
    .filter((x) => krCommon(x.code, x.name, x.etf) && x.tradingValue != null)
    .sort((a, b) => (b.tradingValue ?? 0) - (a.tradingValue ?? 0))
    .slice(0, topN);
  for (const x of byValue) add(x, "valueTop");

  // The hand-picked sector stocks stay in, with their curated sector.
  for (const c of input.curated) {
    const code = c.symbol.slice(0, 6);
    add({ symbol: c.symbol, code, name: all.get(code)?.name ?? c.name }, "core");
    const m = bySym.get(c.symbol)!;
    m.sectorId = c.sectorId;
    m.sectorBasis = "curated";
  }
  return [...bySym.values()].sort((a, b) => a.symbol.localeCompare(b.symbol));
}

export function buildUsUniverse(input: {
  sp500: UsListItem[];
  ndx100: UsListItem[];
  gics: Map<string, string>;
  curated: CuratedStock[];
  asOf: string;
}): UniverseMember[] {
  const bySym = new Map<string, UniverseMember>();
  const add = (x: { symbol: string; name: string; trbc?: string | null }, src: UniverseSource) => {
    const m = bySym.get(x.symbol);
    if (m) {
      if (!m.sources.includes(src)) m.sources.push(src);
      return;
    }
    const g = input.gics.get(x.symbol);
    const trbc = x.trbc ? US_TRBC_SECTOR[x.trbc.slice(0, 2)] ?? null : null;
    bySym.set(x.symbol, {
      market: "us",
      symbol: x.symbol,
      name: x.name,
      sources: [src],
      sectorId: g ? US_GICS_SECTOR[g] ?? null : trbc,
      industry: g ?? (x.trbc ? `TRBC ${x.trbc.slice(0, 2)}` : null),
      sectorBasis: g ? "gics" : trbc ? "trbc" : "none",
      common: true,
      asOf: input.asOf,
    });
  };
  for (const x of input.sp500) add(x, "sp500");
  for (const x of input.ndx100) add(x, "ndx100");
  for (const c of input.curated) {
    add({ symbol: c.symbol, name: c.name }, "core");
    const m = bySym.get(c.symbol)!;
    m.sectorId = c.sectorId;
    m.sectorBasis = "curated";
  }
  return [...bySym.values()].sort((a, b) => a.symbol.localeCompare(b.symbol));
}

/** Counts per source and sector basis, for the universe page and README. */
export function universeCounts(members: UniverseMember[]) {
  const bySource: Record<string, number> = {};
  const byBasis: Record<string, number> = {};
  for (const m of members) {
    for (const s of m.sources) bySource[s] = (bySource[s] ?? 0) + 1;
    byBasis[m.sectorBasis] = (byBasis[m.sectorBasis] ?? 0) + 1;
  }
  return { total: members.length, common: members.filter((m) => m.common).length, bySource, byBasis };
}
