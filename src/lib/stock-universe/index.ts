// The tracked universe per market: refresh from the sources into the DB, read it
// back (falling back to the committed baseline in data/universe/*.json), and
// resolve each market's sectors with their member stocks.
//
// Market data only: no personal data here, so the cached snapshot may read it.

import krBaseline from "../../../data/universe/kr.json";
import usBaseline from "../../../data/universe/us.json";
import { getDb, dbStatus, type Queryable } from "../db/client";
import { MARKETS } from "../markets";
import type { MarketId, Sector } from "../universe";
import { type CuratedStock, type UniverseMember, UNIVERSE_MIN_MEMBERS, buildKrUniverse, buildUsUniverse, coreApproximation, inKrPopulation, universeCounts, unmappedIndustries } from "./build";
import { gicsSectors, naverKrIndexMembers, naverKrIndustryByCode, naverUsIndexMembers } from "./sources";

export * from "./build";

const BASELINE: Record<MarketId, UniverseMember[]> = {
  kr: krBaseline as UniverseMember[],
  us: usBaseline as UniverseMember[],
};

export function curatedStocks(market: MarketId): CuratedStock[] {
  const cfg = MARKETS[market];
  return cfg.sectors.flatMap((s) => s.stocks.map((symbol) => ({ symbol, name: cfg.names?.[symbol] ?? symbol, sectorId: s.id })));
}

export type UniverseRefresh = { members: UniverseMember[]; notes: string[]; ms: number };

/** Pulls the source lists and composes the universe (network; no DB). */
export async function buildUniverse(market: MarketId, asOf: string): Promise<UniverseRefresh> {
  const t0 = Date.now();
  const notes: string[] = [];
  if (market === "kr") {
    const [kospiAll, kosdaqAll, industryByCode] = await Promise.all([naverKrIndexMembers("KOSPI"), naverKrIndexMembers("KOSDAQ"), naverKrIndustryByCode()]);
    const members = buildKrUniverse({ kospiAll, kosdaqAll, industryByCode, curated: curatedStocks("kr"), asOf });
    notes.push(`한국: 시가총액 5천억 원 이상 보통주 ${members.length}종목 (코스피·코스닥, ${asOf} 조회 기준)`);
    const unmapped = unmappedIndustries(members);
    if (unmapped.length) notes.push(`매핑표에 없는 업종 ${unmapped.length}개 (sector-map.ts에 추가 필요, 그동안 업종 안에서만 비교): ${unmapped.join(", ")}`);
    return { members, notes, ms: Date.now() - t0 };
  }
  const [sp500, ndx100, gics] = await Promise.all([naverUsIndexMembers(".INX"), naverUsIndexMembers(".NDX"), gicsSectors().catch(() => new Map<string, string>())]);
  if (gics.size === 0) notes.push("GICS 섹터 파일 조회 실패: TRBC 업종 코드로 근사");
  const members = buildUsUniverse({ sp500, ndx100, gics, curated: curatedStocks("us"), asOf });
  const trbc = members.filter((m) => m.sectorBasis === "trbc").length;
  if (trbc) notes.push(`GICS 정보가 없는 ${trbc}종목(주로 나스닥100 단독 편입)은 TRBC 업종으로 섹터 근사`);
  return { members, notes, ms: Date.now() - t0 };
}

/**
 * Multi-row insert in chunks (parameterized). `casts[i]` is appended to column
 * i's placeholder, e.g. "::text::jsonb" for a jsonb column (see db/client.ts).
 */
export async function insertRows(
  q: Queryable,
  sql: (values: string) => string,
  rows: unknown[][],
  chunk = 200,
  casts: (string | undefined)[] = [],
) {
  for (let i = 0; i < rows.length; i += chunk) {
    const part = rows.slice(i, i + chunk);
    const params: unknown[] = [];
    const values = part
      .map((r) => {
        const ph = r.map((v, j) => {
          params.push(v);
          return `$${params.length}${casts[j] ?? ""}`;
        });
        return `(${ph.join(", ")})`;
      })
      .join(", ");
    await q.query(sql(values), params);
  }
}

export async function saveUniverse(market: MarketId, r: UniverseRefresh, asOf: string) {
  if (r.members.length < UNIVERSE_MIN_MEMBERS[market]) throw new Error(`구성종목이 ${r.members.length}개뿐이라 저장하지 않음`);
  const db = await getDb();
  await db.transaction(async (tx) => {
    await tx.query(`DELETE FROM universe_members WHERE market = $1`, [market]);
    await insertRows(
      tx,
      (v) => `INSERT INTO universe_members (market, symbol, name, sources, sector_id, industry, sector_basis, common, market_cap, as_of) VALUES ${v}`,
      r.members.map((m) => [market, m.symbol, m.name, JSON.stringify(m.sources), m.sectorId, m.industry, m.sectorBasis, m.common, m.marketCap ?? null, m.asOf]),
      200,
      [undefined, undefined, undefined, "::text::jsonb"],
    );
    await tx.query(
      `INSERT INTO universe_meta (market, as_of, counts, notes, refreshed_at) VALUES ($1, $2, $3::text::jsonb, $4::text::jsonb, now())
       ON CONFLICT (market) DO UPDATE SET as_of = EXCLUDED.as_of, counts = EXCLUDED.counts, notes = EXCLUDED.notes, refreshed_at = now()`,
      [market, asOf, JSON.stringify(universeCounts(r.members)), JSON.stringify(r.notes)],
    );
  });
}

export type UniverseInfo = {
  members: UniverseMember[];
  /** "db": refreshed list; "baseline": committed JSON; "curated": hand-picked sector stocks only. */
  origin: "db" | "baseline" | "curated";
  asOf: string | null;
  notes: string[];
};

const parseJson = <T,>(v: unknown, fb: T): T => {
  if (v == null) return fb;
  if (typeof v === "string") {
    try {
      return JSON.parse(v) as T;
    } catch {
      return fb;
    }
  }
  return v as T;
};

/** Core stocks only (근사), kept to the market's population rule. */
export function curatedUniverse(market: MarketId, known: UniverseMember[]): { members: UniverseMember[]; notes: string[] } {
  const { members, dropped } = coreApproximation(market, curatedStocks(market), known);
  return {
    members,
    notes: dropped.length ? [`시총 5천억 원 미만이거나 시총을 모르는 기본 종목 ${dropped.length}개는 모집단에서 제외: ${dropped.map((d) => d.name).join(", ")}`] : [],
  };
}

/**
 * Korea switched from index members to the market-cap rule (가정값 v7). Rows stored under
 * the old rule are skipped until the next universe refresh, so the committed list applies
 * as soon as this version is deployed.
 */
function currentRule(market: MarketId, rows: Record<string, unknown>[]): boolean {
  return (
    market !== "kr" ||
    rows.every((r) => parseJson<string[]>(r.sources, []).includes("marketCap") && inKrPopulation({ common: Boolean(r.common), marketCap: r.market_cap == null ? null : Number(r.market_cap) }))
  );
}

/** The stored universe, else the committed baseline, else the curated sector stocks. */
export async function loadUniverse(market: MarketId): Promise<UniverseInfo> {
  if (dbStatus().ok) {
    try {
      const db = await getDb();
      const rows = await db.query(`SELECT * FROM universe_members WHERE market = $1 ORDER BY symbol`, [market]);
      if (rows.length && currentRule(market, rows)) {
        const meta = (await db.query(`SELECT as_of, notes FROM universe_meta WHERE market = $1`, [market]))[0];
        return {
          origin: "db",
          asOf: meta ? String(meta.as_of) : null,
          notes: parseJson<string[]>(meta?.notes, []),
          members: rows.map((r) => ({
            market,
            symbol: String(r.symbol),
            name: String(r.name),
            sources: parseJson(r.sources, []),
            sectorId: r.sector_id == null ? null : String(r.sector_id),
            industry: r.industry == null ? null : String(r.industry),
            sectorBasis: String(r.sector_basis) as UniverseMember["sectorBasis"],
            common: Boolean(r.common),
            marketCap: r.market_cap == null ? null : Number(r.market_cap),
            asOf: String(r.as_of),
          })),
        };
      }
    } catch (e) {
      console.warn("[universe] DB read failed", e instanceof Error ? e.message : e);
    }
  }
  const base = BASELINE[market];
  if (base.length) return { origin: "baseline", asOf: base[0]?.asOf ?? null, notes: ["현재 규칙으로 저장된 유니버스 없음: 저장소에 커밋된 기준 목록 사용"], members: base };
  const cur = curatedUniverse(market, []);
  return { origin: "curated", asOf: null, notes: ["확장 유니버스 없음: 기본 추적 종목으로 근사", ...cur.notes], members: cur.members };
}

/** The market's sectors with member stocks from the universe (sector ETF stays from universe.ts). */
export function resolveSectors(market: MarketId, members: UniverseMember[]): Sector[] {
  return MARKETS[market].sectors.map((s) => ({
    ...s,
    stocks: members.filter((m) => m.sectorId === s.id).map((m) => m.symbol),
  }));
}
