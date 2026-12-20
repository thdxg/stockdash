// After-the-fact market returns by recorded risk budget level (outside the book).
// Pure: no fetching. Uses the same close-to-close forward return as the decision
// validation (src/lib/validation.ts), on the index the budget was computed for.

import { type DailySeries, type Forward, HORIZONS, type Horizon, forwardReturn, mean, median } from "../validation";
import type { BudgetRow } from "./log";

export type BudgetObs = { row: BudgetRow; fwd: Record<Horizon, Forward> };

export function observeBudgets(rows: BudgetRow[], seriesOf: (symbol: string) => DailySeries | undefined): BudgetObs[] {
  return rows.map((row) => {
    const s = seriesOf(row.indexSymbol);
    const fwd = Object.fromEntries(HORIZONS.map((h) => [h, forwardReturn(s, s, row.tradeDate, h)])) as Record<Horizon, Forward>;
    return { row, fwd };
  });
}

export type BudgetHorizonStats = {
  n: number;
  pending: number;
  missing: number;
  meanRet: number | null;
  medianRet: number | null;
  positive: number;
  worst: number | null;
};

export type BudgetGroup = { key: string; records: number; days: number; byHorizon: Record<Horizon, BudgetHorizonStats> };

export function budgetGroups(obs: BudgetObs[], keyOf: (r: BudgetRow) => string, order: string[] = []): BudgetGroup[] {
  const groups = new Map<string, BudgetObs[]>(order.map((k) => [k, []]));
  for (const o of obs) {
    const k = keyOf(o.row);
    groups.set(k, [...(groups.get(k) ?? []), o]);
  }
  return [...groups.entries()].map(([key, list]) => ({
    key,
    records: list.length,
    days: new Set(list.map((o) => o.row.tradeDate)).size,
    byHorizon: Object.fromEntries(
      HORIZONS.map((h) => {
        const ok = list.flatMap((o) => (o.fwd[h].status === "ok" ? [(o.fwd[h] as Extract<Forward, { status: "ok" }>).ret] : []));
        return [
          h,
          {
            n: ok.length,
            pending: list.filter((o) => o.fwd[h].status === "pending").length,
            missing: list.filter((o) => o.fwd[h].status === "missing").length,
            meanRet: mean(ok),
            medianRet: median(ok),
            positive: ok.filter((x) => x > 0).length,
            worst: ok.length ? Math.min(...ok) : null,
          },
        ];
      }),
    ) as Record<Horizon, BudgetHorizonStats>,
  }));
}
