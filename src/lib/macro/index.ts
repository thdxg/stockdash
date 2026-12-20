// Macro context loader (outside the book). Public market data from Yahoo's
// chart endpoint; cached hourly like the market snapshot.

import { cacheLife, cacheTag } from "next/cache";
import { confirmedBars, fetchHistory, type History } from "../market-data";
import {
  MACRO_DEFS,
  RISK_BUDGET_ASSUMPTIONS_VERSION,
  type ContextFlag,
  type MacroStat,
  type Series,
  contextFlags,
  curveSpread,
  macroStat,
  ratioSeries,
} from "./rules";

export type MacroContext = {
  stats: MacroStat[];
  flags: ContextFlag[];
  curve: { value: number; date: string } | null;
  generatedAt: number;
  version: string;
};

/**
 * Trading date of a bar: New York for US ETFs, COMEX/NYMEX futures and ICE DXY;
 * UTC for Yahoo FX (=X), whose daily bars are stamped 00:00 London.
 */
const barDate = (symbol: string, t: number) =>
  new Date(t * 1000).toLocaleDateString("en-CA", { timeZone: /=X$/i.test(symbol) ? "UTC" : "America/New_York" });

const isWeekend = (d: string) => {
  const w = new Date(`${d}T12:00:00Z`).getUTCDay();
  return w === 0 || w === 6;
};

function toSeries(h: History): Series {
  // Confirmed bars only for exchange-traded symbols; 24h instruments (FX, futures) keep their last bar.
  const bars = confirmedBars(h);
  const map = new Map<string, number>();
  for (const b of bars) {
    const d = barDate(h.symbol, b.t);
    if (!isWeekend(d)) map.set(d, b.c); // one value per weekday (the later bar wins); FX weekend stubs dropped
  }
  const dates = [...map.keys()].sort();
  return { dates, values: dates.map((d) => map.get(d)!) };
}

type NaverBondRow = { localTradedAt: string; closePrice: string };

/** Daily closes of a bond yield from Naver's market-index pages (60 rows per page, newest first). */
async function fetchNaverBond(code: string, pages = 5): Promise<Series> {
  const all = await Promise.all(
    Array.from({ length: pages }, async (_, i) => {
      const res = await fetch(
        `https://m.stock.naver.com/front-api/marketIndex/prices?category=bond&reutersCode=${encodeURIComponent(code)}&page=${i + 1}&pageSize=60`,
        { headers: { "User-Agent": "Mozilla/5.0 (stockdash)" }, signal: AbortSignal.timeout(10_000) },
      );
      if (!res.ok) throw new Error(`${code}: HTTP ${res.status}`);
      const json = (await res.json()) as { result?: NaverBondRow[] | string };
      return Array.isArray(json.result) ? json.result : [];
    }),
  );
  const map = new Map<string, number>();
  for (const r of all.flat()) {
    const v = Number(r.closePrice);
    const d = r.localTradedAt?.slice(0, 10);
    if (d && Number.isFinite(v) && !isWeekend(d)) map.set(d, v);
  }
  if (map.size === 0) throw new Error(`${code}: 데이터 없음`);
  const dates = [...map.keys()].sort();
  return { dates, values: dates.map((d) => map.get(d)!) };
}

/** Fetches every macro series and computes stats and flags, without the cache (used by the daily recorder). */
export async function computeMacro(): Promise<MacroContext> {
  const symbols = new Set<string>();
  for (const d of MACRO_DEFS) {
    if ("symbol" in d.source) symbols.add(d.source.symbol);
    else if ("ratio" in d.source) for (const s of d.source.ratio) symbols.add(s);
  }
  const fetched = new Map<string, Series>();
  const errors = new Map<string, string>();
  const load = async (key: string, fn: () => Promise<Series>) => {
    try {
      fetched.set(key, await fn());
    } catch (e) {
      errors.set(key, e instanceof Error ? e.message : `${key}: 실패`);
    }
  };
  await Promise.all([
    ...[...symbols].map((sym) => load(sym, async () => toSeries(await fetchHistory(sym, "2y")))),
    ...MACRO_DEFS.flatMap((d) => ("naverBond" in d.source ? [d.source.naverBond] : [])).map((code) => load(code, () => fetchNaverBond(code))),
  ]);
  const stats = MACRO_DEFS.map((d) => {
    if ("symbol" in d.source) return macroStat(d, fetched.get(d.source.symbol) ?? null, errors.get(d.source.symbol) ?? null);
    if ("naverBond" in d.source) return macroStat(d, fetched.get(d.source.naverBond) ?? null, errors.get(d.source.naverBond) ?? null);
    const [a, b] = d.source.ratio;
    const sa = fetched.get(a);
    const sb = fetched.get(b);
    if (!sa || !sb) return macroStat(d, null, errors.get(a) ?? errors.get(b) ?? null);
    return macroStat(d, ratioSeries(sa, sb));
  });
  return { stats, flags: contextFlags(stats), curve: curveSpread(stats), generatedAt: Date.now(), version: RISK_BUDGET_ASSUMPTIONS_VERSION };
}

export async function getMacro(): Promise<MacroContext> {
  "use cache";
  cacheLife("hours");
  cacheTag("market", "macro");
  return computeMacro();
}

/** Never throws: a failed load shows every flag as 미확인. */
export async function getMacroSafe(): Promise<MacroContext> {
  try {
    return await getMacro();
  } catch {
    const stats = MACRO_DEFS.map((d) => macroStat(d, null, "불러오기 실패"));
    return { stats, flags: contextFlags(stats), curve: null, generatedAt: Date.now(), version: RISK_BUDGET_ASSUMPTIONS_VERSION };
  }
}
