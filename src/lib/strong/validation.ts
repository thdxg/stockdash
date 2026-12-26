// 강한종목 list vs its own population, after the fact. Pure (scripts/check-strong.ts).
//
// Excess = the stock's h-session return − the mean return of every recorded population
// stock from the same record date over the same sessions. Decisions are not read: the
// daily decision record is only where that day's population and its returns come from.

import { HORIZONS, mean, median, type Forward, type Horizon, type Observation } from "../validation";
import { STRONG_TIER_KO } from "./rules";
import type { StrongRow } from "./store";

export type StrongHorizon = {
  n: number;
  pending: number;
  missing: number;
  /** Record dates with a realized return. */
  days: number;
  meanRet: number | null;
  /** Mean of the same-date population means, one per listed stock (so both sides weigh dates alike). */
  popRet: number | null;
  /** Realized population returns behind popRet, over those dates. */
  popN: number;
  meanExcess: number | null;
  medianExcess: number | null;
};

export type StrongGroup = { version: string; label: string; records: number; days: number; byHorizon: Record<Horizon, StrongHorizon> };

export function strongVsPopulation(rows: StrongRow[], population: Observation[]): StrongGroup[] {
  const fwd = new Map(population.map((o) => [`${o.row.tradeDate}|${o.row.symbol}`, o.fwd]));
  const popRets = new Map<string, number[]>();
  for (const o of population)
    for (const h of HORIZONS) {
      const f = o.fwd[h];
      if (f.status !== "ok") continue;
      const k = `${o.row.tradeDate}|${h}`;
      (popRets.get(k) ?? popRets.set(k, []).get(k)!).push(f.ret);
    }
  const popMean = new Map(Array.from(popRets, ([k, v]) => [k, mean(v)!]));

  const stats = (list: StrongRow[], h: Horizon): StrongHorizon => {
    const ok: { ret: number; pop: number; d: string }[] = [];
    let pending = 0;
    let missing = 0;
    for (const r of list) {
      const f: Forward | undefined = fwd.get(`${r.tradeDate}|${r.symbol}`)?.[h];
      if (f?.status === "ok") ok.push({ ret: f.ret, pop: popMean.get(`${r.tradeDate}|${h}`)!, d: r.tradeDate });
      else if (f?.status === "pending") pending++;
      else missing++;
    }
    const dates = Array.from(new Set(ok.map((x) => x.d)));
    const ex = ok.map((x) => x.ret - x.pop);
    return {
      n: ok.length,
      pending,
      missing,
      days: dates.length,
      meanRet: mean(ok.map((x) => x.ret)),
      popRet: mean(ok.map((x) => x.pop)),
      popN: dates.reduce((a, d) => a + (popRets.get(`${d}|${h}`)?.length ?? 0), 0),
      meanExcess: mean(ex),
      medianExcess: median(ex),
    };
  };

  // A new 가정값 version is a new rule: never averaged with the one before.
  return Array.from(new Set(rows.map((r) => r.assumptionsVersion))).flatMap((version) => {
    const mine = rows.filter((r) => r.assumptionsVersion === version);
    const group = (label: string, list: StrongRow[]): StrongGroup => ({
      version,
      label,
      records: list.length,
      days: new Set(list.map((r) => r.tradeDate)).size,
      byHorizon: Object.fromEntries(HORIZONS.map((h) => [h, stats(list, h)])) as Record<Horizon, StrongHorizon>,
    });
    return [group("목록 전체", mine), ...(["large", "mid"] as const).map((t) => group(STRONG_TIER_KO[t], mine.filter((r) => r.tier === t)))];
  });
}
