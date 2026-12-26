import { type GapStats, type StopCandidate, gapStats, stopCandidates } from "./exits/rules";
import { swingPoints } from "./swing";
import {
  adx,
  bigVolumeDays,
  bollinger,
  breakoutState,
  candleFacts,
  rangePosition,
  type BreakoutState,
  type CandleFacts,
  type VolumeDay,
} from "./chart-facts";
import { cache } from "react";
import { gunzipSync, gzipSync } from "node:zlib";
import { after } from "next/server";
import { cacheLife, cacheTag } from "next/cache";
import { dbStatus } from "./db/client";
import { claimBuild, loadStoredMeta, loadStoredPacked, releaseBuild, saveStoredPacked } from "./snapshot-store";
import { closeInstant, lastClosedSession, sessionStatus } from "./calendar";
import {
  ASSUMPTIONS_VERSION,
  analyzeSector,
  analyzeStock,
  assessIndex,
  assessRegime,
  assignRsPercentiles,
  assignStances,
  computeBreadth,
  computeMetrics,
  windowReturn,
  withVolEventWarning,
  type Decision,
  type IndexState,
  type Regime,
  type SectorAnalysis,
  type RsWindow,
  type StockAnalysis,
} from "./analysis";
import { FUNNEL_ASSUMED, funnelRow, preEventSurvivors, type FunnelRow } from "./funnel";
import { loadStoredHistories, storedFinalHistory } from "./prices";
import { curatedUniverse, loadUniverse, resolveSectors, universeCounts, type UniverseMember } from "./stock-universe";
import { confirmedBars, fetchHistory, fetchMany, type History } from "./market-data";
import { smaSeries, volatility } from "./indicators";
import { MARKETS, benchmarkFor, marketForSymbol, sectorOf } from "./markets";
import { getEventsSafe, lightEvents, managedCodesSafe } from "./events";
import { EVENTS_ASSUMPTIONS_VERSION, type StockEvents } from "./events/types";
import type { MarketConfig, MarketId, MarketTicker } from "./universe";
import { strongFacts, strongList, type StrongList } from "./strong/rules";
import { themesOf } from "./strong/themes";

export type MarketTile = MarketTicker & {
  price: number;
  change1d: number | null;
  change1m: number | null;
  spark: number[];
};

export type Snapshot = {
  marketId: MarketId;
  marketLabel: string;
  benchmarkLabel: string;
  currency: string;
  asOf: number; // market time of the latest bar (unix seconds)
  generatedAt: number; // when this analysis ran (ms)
  provisional: boolean; // some last bars were intraday (장중 잠정) when this ran
  assumptions: string; // version tag of the 가정값 used
  eventsVersion: string; // version tag of the events layer (outside the book)
  market: MarketTile[];
  regime: Regime;
  sectors: SectorAnalysis[];
  stocks: StockAnalysis[]; // sorted: 매수 검토 → 관망 → 배제, then by score
  errors: string[];
  universe: UniverseSummary;
  funnel: FunnelData;
  /** 강한종목발굴 (Korea, outside the book). Missing on snapshots stored before it existed. */
  strong?: StrongList | null;
};

const DECISION_ORDER: Record<Decision, number> = { review: 0, wait: 1, exclude: 2 };

function indexStates(cfg: MarketConfig, results: Map<string, History>): IndexState[] {
  const list = [{ symbol: cfg.benchmark, label: cfg.benchmarkLabel }, ...(cfg.subBenchmarks ?? [])];
  return list.flatMap((b) => {
    const h = results.get(b.symbol);
    return h ? [assessIndex(h, b.label)] : [];
  });
}

/**
 * The market snapshot pages read. Built ahead of time and stored in the database
 * (market_snapshots, see snapshot-store.ts): the record-decisions cron saves one
 * after each close, the Refresh button rebuilds it, and a page that finds it stale
 * still serves it and rebuilds it in the background (`after`, single-flight across
 * instances). So a page waits for a small DB read, never for the 10–20 s analysis.
 * The analysis itself (`computeSnapshot`) is the same whoever runs it and whenever.
 *
 * Each instance keeps the parsed snapshot in memory keyed by its generation time,
 * so a warm instance only reads the row's timestamp. Without a database (or when
 * it fails) it falls back to computing through the remote cache below.
 */
export const getSnapshot = cache(async (marketId: MarketId): Promise<Snapshot> => {
  if (dbStatus().ok) {
    try {
      const snap = await readStoredSnapshot(marketId);
      if (snap) return snap;
    } catch (e) {
      console.error(`[snapshot] ${marketId} stored read failed, computing instead:`, e);
    }
  }
  return unpackSnapshot(await getPackedSnapshot(marketId));
});

/**
 * Fallback when there is no stored snapshot. `remote`: plain `use cache` is
 * per-instance memory, mostly cold on Vercel; the remote entry is shared but holds
 * at most 2 MB, so it is stored gzipped (~0.6 / 0.9 MB in base64).
 */
async function getPackedSnapshot(marketId: MarketId): Promise<string> {
  "use cache: remote";
  cacheLife("hours");
  cacheTag("market", `market:${marketId}`);
  return packSnapshot(await computeSnapshot(marketId));
}

type GlobalWithSnapshots = typeof globalThis & { __stockdashSnapshots?: Map<MarketId, { generatedAt: number; snap: Snapshot }> };
const memo = ((globalThis as GlobalWithSnapshots).__stockdashSnapshots ??= new Map());
const firstBuild = new Map<MarketId, Promise<Snapshot | null>>();

/** Stored snapshot (memory when current), scheduling a rebuild when stale; null when none is stored. */
async function readStoredSnapshot(marketId: MarketId): Promise<Snapshot | null> {
  const meta = await loadStoredMeta(marketId);
  if (!meta) {
    // Nothing stored yet (first run): build and store it now if no one else is. Calls in
    // this instance share one build (React `cache` does not dedupe in route handlers).
    let p = firstBuild.get(marketId);
    if (!p) {
      p = (async () => ((await claimBuild(marketId)) ? await buildAndStore(marketId) : null))().finally(() => firstBuild.delete(marketId));
      firstBuild.set(marketId, p);
    }
    return p;
  }
  let snap = memo.get(marketId)?.generatedAt === meta.generatedAt ? memo.get(marketId)!.snap : null;
  if (!snap) {
    const t0 = Date.now();
    const row = await loadStoredPacked(marketId);
    if (!row) return null;
    const t1 = Date.now();
    snap = unpackSnapshot(row.packed);
    memo.set(marketId, { generatedAt: row.generatedAt, snap });
    console.log(`[snapshot] ${marketId} loaded stored copy: read ${t1 - t0} ms, unpack ${Date.now() - t1} ms`);
  }
  if (isStale(marketId, meta.generatedAt) && !(meta.buildingSince && Date.now() - meta.buildingSince < 180_000)) {
    scheduleRebuild(marketId);
  }
  return snap;
}

/**
 * When a stored snapshot needs rebuilding (these are refresh timings, not analysis
 * thresholds). During the session live quotes move, so every 15 minutes. After the
 * close, until the closing bars are stored (prices cron, ~70 min), also every 15
 * minutes; after that it is current until the next session, with a 6-hour cap for
 * events and disclosures.
 */
export function isStale(marketId: MarketId, generatedAt: number, now = Date.now()): boolean {
  const age = now - generatedAt;
  if (age > 6 * 3_600_000) return true;
  const at = new Date(now);
  if (sessionStatus(marketId, at).state === "open") return age > 15 * 60_000;
  const close = closeInstant(marketId, lastClosedSession(marketId, at))?.getTime();
  if (close == null) return false;
  const settled = close + 70 * 60_000;
  if (now < settled) return age > 15 * 60_000;
  return generatedAt < settled;
}

function scheduleRebuild(marketId: MarketId) {
  try {
    after(async () => {
      if (!(await claimBuild(marketId))) return;
      await buildAndStore(marketId).catch((e) => console.error(`[snapshot] ${marketId} background rebuild failed:`, e));
    });
  } catch {
    // Inside a cache scope (e.g. getStockDetail) `after` is unavailable; the next page read schedules it.
  }
}

/**
 * Computes (unless given) and stores a market's snapshot. The caller holds the build
 * claim or, like the cron, does not need one. An empty analysis (data outage) is not
 * stored over a good one.
 */
export async function buildAndStore(marketId: MarketId, computed?: Snapshot): Promise<Snapshot> {
  try {
    const snap = computed ?? (await computeSnapshot(marketId));
    if (snap.stocks.length === 0) {
      await releaseBuild(marketId);
      return snap;
    }
    await saveStoredPacked(marketId, snap.generatedAt, packSnapshot(snap));
    memo.set(marketId, { generatedAt: snap.generatedAt, snap });
    return snap;
  } catch (e) {
    await releaseBuild(marketId).catch(() => {});
    throw e;
  }
}

// JSON would turn NaN/±Infinity into null; tag them so they survive the trip.
const NONFINITE = "__nonfinite";
function packSnapshot(s: Snapshot): string {
  const json = JSON.stringify(s, (_k, v) => (typeof v === "number" && !Number.isFinite(v) ? { [NONFINITE]: String(v) } : v));
  const packed = gzipSync(json).toString("base64");
  // Once per cache fill: the remote cache refuses entries over 2 MB (413), so log what we store.
  const fields: Record<string, number> = {};
  for (const st of s.stocks) for (const [k, v] of Object.entries(st)) fields[k] = (fields[k] ?? 0) + (JSON.stringify(v)?.length ?? 0);
  const top = Object.entries(fields).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, n]) => `${k}=${Math.round(n / 1024)}K`).join(" ");
  console.log(`[snapshot] ${s.marketId} stocks=${s.stocks.length} json=${(json.length / 1048576).toFixed(2)}MB packed=${(packed.length / 1048576).toFixed(2)}MB top: ${top}`);
  return packed;
}
function unpackSnapshot(packed: string): Snapshot {
  const json = gunzipSync(Buffer.from(packed, "base64")).toString("utf8");
  return JSON.parse(json, (_k, v) => (v && typeof v === "object" && NONFINITE in v ? Number(v[NONFINITE]) : v)) as Snapshot;
}

/** What the snapshot was computed over (ch12 선정 흐름의 모집단). */
export type UniverseSummary = {
  /** "db": refreshed index lists + stored bars; "baseline": committed lists; "curated": hand-picked stocks only (live), an approximation. */
  origin: "db" | "baseline" | "curated";
  /** Short tag stored with each recorded decision, e.g. "db:2026-12-21:361". */
  tag: string;
  asOf: string | null;
  members: number;
  analysed: number;
  /** Price source of the stocks: stored daily bars, or live per-symbol requests. */
  prices: "store" | "live";
  latestD: string | null;
  missing: number;
  stale: number;
  counts: ReturnType<typeof universeCounts>;
  notes: string[];
};

/** Per-stock facts the selection funnel reads (rerun with custom cutoffs on /screener). */
export type FunnelData = { rows: FunnelRow[] };

/** Live per-symbol fetches allowed for core stocks missing from the store. */
const MAX_LIVE_FALLBACK = 60;

function tradingValueStats(h: History): { tv20: number | null; tv5: number | null } {
  const cb = confirmedBars(h);
  if (cb.length < 20) return { tv20: null, tv5: null };
  const vals = cb.slice(-20).map((b) => b.c * b.v);
  const sorted = [...vals].sort((a, b) => a - b);
  const tv20 = (sorted[9] + sorted[10]) / 2;
  const last5 = vals.slice(-5);
  return { tv20, tv5: last5.reduce((a, b) => a + b, 0) / last5.length };
}

/** Compares each member with its own index (코스피 / 코스닥, not the KODEX 200 benchmark). */
function strongPicks(members: UniverseMember[], results: Map<string, History>, stale: Map<string, string>): StrongList | null {
  const index = { KS: results.get("^KS11"), KQ: results.get("^KQ11") };
  if (!index.KS || !index.KQ) return null;
  const bars = { KS: confirmedBars(index.KS), KQ: confirmedBars(index.KQ) };
  return strongList(
    members.map((m) => {
      const h = stale.has(m.symbol) ? undefined : results.get(m.symbol);
      return {
        symbol: m.symbol,
        name: m.name || m.symbol,
        marketCap: m.marketCap ?? null,
        themes: themesOf(m.symbol, m.industry),
        // Foreign flow arrives after the close from the Kiwoom worker and is applied on read
        // (strong/view.ts) and in the record (strong/store.ts); here it is 미확인, not "no".
        facts: h ? strongFacts(confirmedBars(h), m.symbol.endsWith(".KQ") ? bars.KQ : bars.KS, null) : null,
      };
    }),
  );
}

/**
 * The same analysis without the cache: the decision recorder (cron) must not
 * read an hour-old snapshot taken while the session was still open.
 *
 * Population (ch12): the stored universe (Korea: common stocks at or above the
 * market-cap line; US: index members + core stocks) read from price_bars; without a database, the curated sector stocks
 * fetched live as an approximation (근사), without those below the line. Benchmarks, sector ETFs and tickers are always fetched live.
 */
export async function computeSnapshot(marketId: MarketId): Promise<Snapshot> {
  const cfg = MARKETS[marketId];
  const liveSymbols = Array.from(
    new Set([
      cfg.benchmark,
      ...(cfg.subBenchmarks ?? []).map((b) => b.symbol),
      ...(cfg.volatility ? [cfg.volatility] : []),
      ...cfg.tickers.map((t) => t.symbol),
      ...cfg.sectors.map((s) => s.etf),
    ]),
  );
  // Universe + stored bars (falls back to the curated list fetched live).
  let uni = await loadUniverse(marketId);
  const live = fetchMany(liveSymbols);
  let stored = uni.origin === "curated" ? null : await loadStoredHistories(marketId, uni.members.map((m) => m.symbol), Object.fromEntries(uni.members.map((m) => [m.symbol, m.name]))).catch(() => null);
  if (stored && stored.histories.size < Math.min(50, uni.members.length / 2)) stored = null; // store not backfilled yet
  const notes = [...uni.notes];
  if (!stored && uni.origin !== "curated") {
    notes.push("가격 저장소가 비어 있거나 DB가 없어 기본 추적 종목만 실시간 조회로 분석 (전체 모집단의 근사)");
    const cur = curatedUniverse(marketId, uni.members);
    notes.push(...cur.notes);
    uni = { ...uni, origin: "curated", members: cur.members };
  }
  // Core stocks that are in the population: one that fell below the line is neither fetched nor counted.
  const isMember = new Set(uni.members.map((m) => m.symbol));
  const coreSymbols = Array.from(new Set(cfg.sectors.flatMap((s) => s.stocks))).filter((s) => isMember.has(s));
  const results = new Map<string, History>();
  const errors: string[] = [];
  if (stored) {
    for (const [k, h] of stored.histories) results.set(k, h);
    if (stored.liveError) errors.push(`실시간 목록 조회 실패: ${stored.liveError}`);
    // Core stocks not stored (yet) or lagging: live per-symbol fetch, bounded.
    const fill = coreSymbols.filter((s) => !results.has(s) || stored!.stale.has(s)).slice(0, MAX_LIVE_FALLBACK);
    if (fill.length) {
      const f = await fetchMany(fill);
      for (const [k, h] of f.results) {
        results.set(k, h);
        stored.stale.delete(k);
      }
      errors.push(...f.errors);
    }
  } else {
    const f = await fetchMany(uni.members.map((m) => m.symbol));
    for (const [k, h] of f.results) results.set(k, h);
    errors.push(...f.errors);
  }
  const liveRes = await live;
  for (const [k, h] of liveRes.results) results.set(k, h);
  errors.push(...liveRes.errors);

  const memberBy = new Map(uni.members.map((m) => [m.symbol, m]));
  const name = (sym: string) => memberBy.get(sym)?.name || cfg.names?.[sym];
  const sectorDefs = resolveSectors(marketId, uni.members);
  const sectorIdOf = (sym: string) => memberBy.get(sym)?.sectorId ?? sectorOf(cfg, sym)?.id ?? null;
  const stale = stored?.stale ?? new Map<string, string>();

  const bench = results.get(cfg.benchmark);
  const benchOf = (sym: string) => {
    const b = benchmarkFor(cfg, sym);
    return { history: results.get(b.symbol) ?? bench, label: results.has(b.symbol) ? b.label : cfg.benchmarkLabel, symbol: b.symbol };
  };

  // 1) Market: index structure per (sub-)market, breadth over the universe's common stocks.
  const indexes = indexStates(cfg, results);
  const stageOf = (sym: string) => {
    const b = benchOf(sym);
    const st = indexes.find((i) => i.symbol === b.symbol) ?? indexes[0];
    return st ? { stage: st.stage, stageLabel: st.label } : { stage: null, stageLabel: b.label };
  };
  // Analysed population: members with current bars (stale ones are only listed in the funnel).
  const population = uni.members.filter((m) => results.has(m.symbol) && !stale.has(m.symbol));
  const breadthHistories = population.filter((m) => m.common).map((m) => results.get(m.symbol)!);
  const breadth = computeBreadth(breadthHistories);
  const volH = cfg.volatility ? results.get(cfg.volatility) : undefined;
  const volLabel = cfg.tickers.find((t) => t.symbol === cfg.volatility)?.label ?? "VIX";
  const realized = bench ? volatility(confirmedBars(bench).map((b) => b.c)) : null;
  const regime = assessRegime(
    indexes,
    breadth,
    volH
      ? { value: volH.price, label: volLabel }
      : realized != null
        ? { realized, label: cfg.benchmarkLabel }
        : undefined,
  );

  // 2) Sectors (stock scores include a sector part); members come from the universe mapping.
  const rawSectors = sectorDefs.flatMap((def) => {
    const etf = results.get(def.etf);
    if (!etf) return [];
    const members = def.stocks.filter((s) => !stale.has(s)).map((s) => results.get(s)).filter((h): h is History => !!h);
    const techScores = members.map(
      (h) => analyzeStock(h, benchOf(h.symbol).history, null, { benchLabel: benchOf(h.symbol).label, stage: null }).technicalScore,
    );
    return [analyzeSector(def, etf, bench, members, techScores, cfg.benchmarkLabel)];
  });
  const sectors = assignStances(rawSectors);

  // 3) Stocks: metrics, score, decision (market stage first).
  const analyse = (sym: string, events: StockEvents | null) => {
    const h = results.get(sym)!;
    const b = benchOf(sym);
    const sid = sectorIdOf(sym);
    const sec = sid ? sectors.find((s) => s.id === sid) : undefined;
    return analyzeStock(
      h,
      b.history,
      sec ? { id: sec.id, name: sec.name, score: sec.score, stance: sec.stance, etf: sec.etf, history: results.get(sec.etf) } : null,
      { benchLabel: b.label, name: name(sym), ...stageOf(sym), events },
    );
  };
  const rsReturn = (s: StockAnalysis, w: RsWindow) => {
    const h = results.get(s.symbol);
    return h ? windowReturn(h, w) : null;
  };
  const managed = marketId === "kr" ? await managedCodesSafe() : null;
  const haltedOf = (sym: string): boolean | null => (marketId === "kr" ? (stored?.live?.get(sym)?.halted ?? null) : null);
  const managedOf = (sym: string): boolean | null => (marketId === "kr" && managed ? managed.has(sym.slice(0, 6)) : null);
  const funnelRows = (list: StockAnalysis[]): FunnelRow[] => {
    const bySym = new Map(list.map((a) => [a.symbol, a]));
    return uni.members.map((m) => {
      const h = results.get(m.symbol);
      const a = bySym.get(m.symbol) ?? null;
      const sid = m.sectorId;
      return funnelRow(a, {
        symbol: m.symbol,
        name: m.name || a?.name || m.symbol,
        sectorId: sid,
        sectorName: sid ? (sectorDefs.find((d) => d.id === sid)?.name ?? null) : null,
        industry: m.industry,
        common: m.common,
        halted: haltedOf(m.symbol),
        managed: managedOf(m.symbol),
        bars: h ? confirmedBars(h).length : 0,
        staleD: stale.get(m.symbol) ?? null,
        ...(h ? tradingValueStats(h) : { tv20: null, tv5: null }),
        ret: h && !stale.has(m.symbol) ? windowReturn(h, FUNNEL_ASSUMED.rsWindow as RsWindow) : null,
      });
    });
  };

  // First pass without the events layer: the funnel's stages 1–5 decide whose disclosures are looked up.
  const pass1 = assignRsPercentiles(population.map((m) => analyse(m.symbol, null)), rsReturn);
  const eventSet = new Set([...preEventSurvivors(funnelRows(pass1), marketId), ...coreSymbols.filter((s) => results.has(s))]);
  const target = (sym: string) => ({ symbol: sym, name: name(sym) ?? sym, bars: confirmedBars(results.get(sym)!).length });
  // US: one earnings-calendar request covers everyone. KR: per-stock DART only for the funnel survivors and core stocks.
  const fullTargets = population.filter((m) => marketId === "us" || eventSet.has(m.symbol)).map((m) => target(m.symbol));
  const events = await getEventsSafe(marketId, fullTargets);
  for (const m of population)
    if (!events[m.symbol]) events[m.symbol] = lightEvents(marketId, target(m.symbol), { halted: haltedOf(m.symbol), managed: managedOf(m.symbol) });

  const analyzed = population.map((m) => analyse(m.symbol, events[m.symbol] ?? null));
  const atrPopulation = analyzed.flatMap((s) => (s.atrPct != null ? [s.atrPct] : []));
  const stocks = assignRsPercentiles(analyzed, rsReturn)
    .map((s) => withVolEventWarning(s, atrPopulation))
    .sort((a, b) => DECISION_ORDER[a.decision.decision] - DECISION_ORDER[b.decision.decision] || b.score - a.score);

  const market: MarketTile[] = cfg.tickers.flatMap((t) => {
    const h = results.get(t.symbol);
    if (!h) return [];
    const m = computeMetrics(h);
    return [{ ...t, price: h.price, change1d: m.change1d, change1m: m.change1m, spark: h.bars.slice(-30).map((b) => b.c) }];
  });

  // 강한종목발굴 (outside the book): its own list from the same confirmed bars. Nothing above reads it.
  const strong = marketId === "kr" && uni.origin !== "curated" ? strongPicks(uni.members, results, stale) : null;

  const asOf = Math.max(0, ...Array.from(results.values()).map((h) => h.marketTime));
  const prices = stored ? "store" : "live";
  if (stored?.missing.length) notes.push(`가격 미저장 ${stored.missing.length}종목 (백필 대기·조회 실패): 퍼널 기본 필터에서 제외`);
  if (stale.size) notes.push(`가격 미갱신 ${stale.size}종목 (마지막 확정일이 최신일보다 이전): 시장 폭·RS 모집단에서 제외`);

  return {
    marketId,
    marketLabel: cfg.label,
    benchmarkLabel: cfg.benchmarkLabel,
    currency: cfg.currency,
    asOf,
    generatedAt: Date.now(),
    provisional: population.some((m) => results.get(m.symbol)?.provisional),
    assumptions: ASSUMPTIONS_VERSION,
    eventsVersion: EVENTS_ASSUMPTIONS_VERSION,
    market,
    regime,
    sectors,
    stocks,
    errors,
    universe: {
      origin: uni.origin,
      tag: `${uni.origin}:${uni.asOf ?? "-"}:${population.length}`,
      asOf: uni.asOf,
      members: uni.members.length,
      analysed: population.length,
      prices,
      latestD: stored?.latestD ?? null,
      missing: stored?.missing.length ?? 0,
      stale: stale.size,
      counts: universeCounts(uni.members),
      notes,
    },
    funnel: { rows: funnelRows(stocks) },
    strong,
  };
}

/**
 * One daily candle for the stock chart. `sma*` are computed on confirmed
 * closes; on a provisional (장중 잠정) bar they are null, since an intraday
 * average is not the confirmed one (ch21).
 */
export type ChartPoint = {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
  sma20: number | null;
  sma60: number | null;
  sma200: number | null;
  provisional?: boolean;
};

export type StockDetail = {
  analysis: StockAnalysis;
  benchmarkLabel: string;
  exchange: string;
  currency: string;
  chart: ChartPoint[];
  index: IndexState | null; // the market index this stock's stage comes from
  sector: { name: string; etf: string; rank: number; stance: SectorAnalysis["stance"]; score: number; count: number } | null;
  inUniverse: boolean; // percentiles exist only for tracked stocks
  assumptions: string;
  events: StockEvents; // full event list, coverage, risk tags and links (outside the book)
  eventsVersion: string;
  /** Swing highs/lows (좌우 N봉) inside the chart window; unconfirmed = 후보 (ch05). */
  swings: { t: number; kind: "high" | "low"; price: number; confirmed: boolean }[];
  /** Structural stop candidates below the last confirmed close (ch03); ATR one is comparison only. */
  stops: StopCandidate[];
  /** Nearest resistance above the close: last swing high or the 52-week closing high (ch26). */
  resistance: { price: number; label: string } | null;
  /** Last year's opening gaps (ch27): 손절가 ≠ 체결가. */
  gap: GapStats | null;
  /** Last confirmed candle: relative size, two kinds of gap, pattern questions, limits (ch04, ch19). */
  candle: CandleFacts | null;
  /** Box / breakout state with confirm, invalidation and resistance prices (ch08, ch20). */
  breakout: BreakoutState;
  /** High-volume days in the last ~6 months and what followed (ch07). */
  volumeDays: VolumeDay[];
  /** Descriptions only (ch15, ch16, ch22): never fed into the decision. */
  strength: {
    adx: { adx: number; plusDI: number; minusDI: number } | null;
    bollinger: ReturnType<typeof bollinger>;
    range52: number | null; // 0 = 52-week closing low, 1 = high
  };
};

/** Index and sector ETF histories for the stock pages, shared across stocks and instances. */
async function sharedHistory(symbol: string): Promise<History> {
  "use cache: remote";
  cacheLife("hours");
  cacheTag("market");
  return fetchHistory(symbol, "2y");
}

/**
 * Full analysis for one ticker, including ones outside the tracked universe.
 *
 * `remote`: shared by every instance (per-instance memory was mostly cold). Outside
 * the session the stock's own bars come from the price store when they are final
 * (the bars the stored snapshot analysed); the index and sector ETF histories go
 * through a shared cache, and everything starts at once.
 */
export async function getStockDetail(symbol: string): Promise<StockDetail | null> {
  "use cache: remote";
  cacheLife("hours");
  cacheTag("market", `stock:${symbol}`, `stocks:${marketForSymbol(symbol).id}`);
  const t0 = Date.now();

  const cfg = marketForSymbol(symbol);
  const b = benchmarkFor(cfg, symbol);
  let source = "stored";
  const own = storedFinalHistory(symbol)
    .catch(() => null)
    .then((stored) => {
      if (stored) return stored;
      source = "live";
      return fetchHistory(symbol, "2y");
    });
  const universe = loadUniverse(cfg.id);
  const snapshotP = getSnapshot(cfg.id);
  const benchP = sharedHistory(b.symbol).catch(() => undefined);
  // The sector is known before the stock's bars arrive (universe member, else curated list).
  const defP = universe.then((u) => {
    const m = u.members.find((x) => x.symbol === symbol);
    return { member: m, def: (m?.sectorId ? cfg.sectors.find((x) => x.id === m.sectorId) : undefined) ?? sectorOf(cfg, symbol) };
  });
  const etfP = defP.then(({ def }) => (def ? sharedHistory(def.etf).catch(() => undefined) : undefined));
  // Settle the background fetches whatever happens to the stock's own fetch.
  for (const p of [snapshotP, benchP, etfP]) p.catch(() => {});

  let h: History;
  try {
    h = await own;
  } catch {
    return null;
  }
  const { member, def } = await defP;
  const stockName = member?.name || cfg.names?.[h.symbol] || h.name;
  const [benchFetched, snapshot, etf, events] = await Promise.all([
    benchP,
    snapshotP,
    etfP,
    getEventsSafe(cfg.id, [{ symbol: h.symbol, name: stockName, bars: confirmedBars(h).length }]).then((r) => r[h.symbol]),
  ]);
  const bench = benchFetched ?? (await sharedHistory(cfg.benchmark).catch(() => undefined));
  const benchLabel = benchFetched ? b.label : cfg.benchmarkLabel;
  const sec = def ? snapshot.sectors.find((s) => s.id === def.id) : undefined;
  const index =
    snapshot.regime.indexes.find((i) => i.symbol === (benchFetched ? b.symbol : cfg.benchmark)) ??
    snapshot.regime.indexes[0] ??
    null;
  const base = analyzeStock(
    h,
    bench,
    sec ? { id: sec.id, name: sec.name, score: sec.score, stance: sec.stance, etf: sec.etf, history: etf } : null,
    { benchLabel, name: stockName, stage: index?.stage ?? null, stageLabel: index?.label, events },
  );
  const tracked = snapshot.stocks.find((s) => s.symbol === h.symbol);
  const atrPopulation = snapshot.stocks.flatMap((s) => (s.atrPct != null ? [s.atrPct] : []));
  const analysis = withVolEventWarning(tracked ? { ...base, rsPct: tracked.rsPct, rsN: tracked.rsN } : base, atrPopulation);

  const cb = confirmedBars(h);
  const closes = cb.map((x) => x.c);
  const s20 = smaSeries(closes, 20);
  const s60 = smaSeries(closes, 60);
  const s200 = smaSeries(closes, 200);
  const chart: ChartPoint[] = h.bars.map((x, i) => {
    const prov = h.provisional && i === h.bars.length - 1;
    return {
      t: x.t,
      o: x.o,
      h: x.h,
      l: x.l,
      c: x.c,
      v: x.v,
      sma20: prov ? null : s20[i] ?? null,
      sma60: prov ? null : s60[i] ?? null,
      sma200: prov ? null : s200[i] ?? null,
      ...(prov ? { provisional: true } : {}),
    };
  });

  // Show one year; the extra year warms up the 200-day average and its slope.
  const shown = chart.slice(-252);
  const firstT = shown[0]?.t ?? 0;
  const digits = h.currency === "KRW" ? 0 : 2;
  const swings = swingPoints(cb)
    .filter((p) => p.t >= firstT)
    .map((p) => ({ t: p.t, kind: p.kind, price: p.price, confirmed: p.confirmed }));
  console.log(`[stock] ${symbol} built in ${Date.now() - t0} ms (bars: ${source}${h.provisional ? ", provisional" : ""})`);
  return {
    analysis,
    benchmarkLabel: benchLabel,
    exchange: h.exchange,
    currency: h.currency,
    chart: shown,
    index,
    sector: sec
      ? { name: sec.name, etf: sec.etf, rank: sec.rank, stance: sec.stance, score: sec.score, count: snapshot.sectors.length }
      : null,
    inUniverse: !!tracked,
    assumptions: snapshot.assumptions,
    events,
    eventsVersion: EVENTS_ASSUMPTIONS_VERSION,
    swings,
    stops: stopCandidates(cb, analysis.close, digits),
    resistance: analysis.firstResistance,
    gap: gapStats(cb),
    candle: candleFacts(cb, h.currency, analysis.volumeRatio),
    breakout: breakoutState(
      cb,
      [
        analysis.swingHigh != null ? { price: analysis.swingHigh, label: "직전 스윙 고점" } : null,
        { price: analysis.high52, label: "52주 종가 고점" },
        analysis.sma200 != null ? { price: analysis.sma200, label: "200일선" } : null,
      ].filter((x): x is { price: number; label: string } => x != null),
    ),
    volumeDays: bigVolumeDays(cb),
    strength: {
      adx: adx(cb),
      bollinger: bollinger(closes),
      range52: rangePosition(analysis.close, analysis.low52, analysis.high52),
    },
  };
}
