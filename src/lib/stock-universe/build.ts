// Composes the tracked universe from the source lists (pure, testable).
// Chart layer input (ch12 선정 흐름: the population that breadth, RS percentiles
// and the selection funnel are computed over). Every size below is a 가정값.

import { KR_INDUSTRY_SECTOR, US_GICS_SECTOR, US_TRBC_SECTOR } from "./sector-map";
import type { KrListItem, UsListItem } from "./sources";
import type { MarketId } from "../universe";

export const UNIVERSE_ASSUMED = {
  /** Korea: common stocks with at least this market cap (KRW), KOSPI and KOSDAQ alike. */
  krMinMarketCap: 500_000_000_000,
} as const;

export type UniverseSource = "marketCap" | "sp500" | "ndx100" | "core";

export const UNIVERSE_SOURCE_KO: Record<UniverseSource, string> = {
  marketCap: "시총 5천억 원 이상",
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
  /** KRW at the refresh (Korea only; undefined on rows stored before it was kept). */
  marketCap?: number | null;
  asOf: string;
};

export type CuratedStock = { symbol: string; name: string; sectorId: string };

/** KRX common stock: 6-digit code ending in 0 (preferred shares end in 5/7/9/K…), not a SPAC. */
export function krCommon(code: string, name: string, etf = false): boolean {
  return !etf && /^\d{5}0$/.test(code) && !/스팩|기업인수목적/.test(name);
}

/**
 * Every KOSPI/KOSDAQ common stock at or above the market-cap line, and nothing else:
 * a hand-picked core stock keeps its curated sector while it qualifies and leaves
 * when it does not.
 */
export function buildKrUniverse(input: {
  kospiAll: KrListItem[];
  kosdaqAll: KrListItem[];
  industryByCode: Map<string, string>;
  curated: CuratedStock[];
  asOf: string;
  minMarketCap?: number;
}): UniverseMember[] {
  const min = input.minMarketCap ?? UNIVERSE_ASSUMED.krMinMarketCap;
  const curated = new Map(input.curated.map((c) => [c.symbol, c]));
  const bySym = new Map<string, UniverseMember>();
  for (const x of [...input.kospiAll, ...input.kosdaqAll]) {
    if (!krCommon(x.code, x.name, x.etf) || x.marketCap == null || x.marketCap < min) continue;
    const industry = input.industryByCode.get(x.code) ?? null;
    const mapped = industry != null ? KR_INDUSTRY_SECTOR[industry] ?? null : null;
    const core = curated.get(x.symbol);
    bySym.set(x.symbol, {
      market: "kr",
      symbol: x.symbol,
      name: x.name,
      sources: core ? ["marketCap", "core"] : ["marketCap"],
      sectorId: core ? core.sectorId : mapped,
      industry,
      sectorBasis: core ? "curated" : mapped ? "naver" : "none",
      common: true,
      marketCap: x.marketCap,
      asOf: input.asOf,
    });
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
