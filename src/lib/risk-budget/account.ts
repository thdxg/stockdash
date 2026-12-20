// Server-side: joins the public risk budget with the owner's open positions.
// Personal data — callers check access first; never call inside 'use cache'.

import { listPositions } from "../portfolio-store";
import { ACCOUNT_IDS, accountSupports } from "../portfolio-types";
import type { BudgetBundle } from "./bundle";
import { usageKey } from "./bundle";
import { accountUsage } from "./rules";
import { getRiskBudgetContext, type RiskBudgetContext } from "./state";

export async function loadBudgetBundle(ctx?: RiskBudgetContext): Promise<BudgetBundle> {
  const [c, positions] = await Promise.all([ctx ?? getRiskBudgetContext(), listPositions("open")]);
  const usage: BudgetBundle["usage"] = {};
  for (const a of ACCOUNT_IDS)
    for (const m of ["kr", "us"] as const) if (accountSupports(a, m)) usage[usageKey(a, m)] = accountUsage(positions, a, m);
  return {
    indexes: c.indexes.map((i) => ({ market: i.market, symbol: i.symbol, label: i.label, primary: i.primary, budget: i.budget })),
    usage,
    flags: c.macro.flags.map((f) => ({ id: f.id, label: f.label, status: f.status })),
    version: c.version,
  };
}
