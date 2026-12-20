// Risk budget inputs from public market data: the book's market stage per index
// (read from the snapshot, never changed), volatility and the macro flags.
// No personal data here; account usage is joined on the private pages.

import { getSnapshot } from "../snapshot";
import type { Regime } from "../analysis";
import { getMacroSafe, type MacroContext } from "../macro";
import type { ContextFlag } from "../macro/rules";
import { MARKETS, benchmarkFor, marketForSymbol } from "../markets";
import type { MarketId } from "../universe";
import { type Budget, type VolInput, budgetFor, RISK_BUDGET_ASSUMPTIONS_VERSION } from "./rules";

export type IndexBudget = {
  market: MarketId;
  symbol: string;
  label: string;
  close: number | null;
  budget: Budget;
  /** The primary index of its market (the account cards use it). */
  primary: boolean;
};

export type RiskBudgetContext = {
  macro: MacroContext;
  indexes: IndexBudget[];
  version: string;
  /** Markets whose snapshot failed: their budget uses an unknown stage (→ 방어). */
  failed: MarketId[];
};

type SnapLike = { marketId: MarketId; regime: Pick<Regime, "indexes" | "volatility"> };

export function volFromSnapshot(snap: SnapLike): VolInput {
  const v = snap.regime.volatility;
  if (!v) return null;
  return snap.marketId === "us" ? { kind: "vix", value: v.value, label: v.label } : { kind: "realized", valuePct: v.value * 100, label: v.label };
}

/** One budget per index the market stage is judged on (KOSPI 200 and KOSDAQ separately in Korea). */
export function indexBudgets(snap: SnapLike, flags: ContextFlag[]): IndexBudget[] {
  const vol = volFromSnapshot(snap);
  const cfg = MARKETS[snap.marketId];
  const list = snap.regime.indexes.length
    ? snap.regime.indexes.map((ix) => ({ symbol: ix.symbol, label: ix.label, close: ix.close, stage: ix.stage }))
    : [{ symbol: cfg.benchmark, label: cfg.benchmarkLabel, close: null, stage: null }];
  return list.map((ix, i) => ({
    market: snap.marketId,
    symbol: ix.symbol,
    label: ix.label,
    close: ix.close,
    budget: budgetFor({ stage: ix.stage, vol, flags }),
    primary: i === 0,
  }));
}

export async function getRiskBudgetContext(): Promise<RiskBudgetContext> {
  const failed: MarketId[] = [];
  const snapOf = async (id: MarketId) => {
    try {
      return await getSnapshot(id);
    } catch {
      failed.push(id);
      return null;
    }
  };
  const [us, kr, macro] = await Promise.all([snapOf("us"), snapOf("kr"), getMacroSafe()]);
  const indexes = (["us", "kr"] as const).flatMap((id) => {
    const snap = id === "us" ? us : kr;
    return indexBudgets(snap ?? { marketId: id, regime: { indexes: [], volatility: null } }, macro.flags);
  });
  return { macro, indexes, version: RISK_BUDGET_ASSUMPTIONS_VERSION, failed };
}

/** The budget that applies to a symbol: its benchmark index (KOSDAQ stocks → 코스닥), else the market's primary index. */
export function budgetForSymbol(ctx: RiskBudgetContext, symbol: string): IndexBudget {
  const cfg = marketForSymbol(symbol);
  const b = benchmarkFor(cfg, symbol);
  return ctx.indexes.find((i) => i.symbol === b.symbol) ?? primaryBudget(ctx, cfg.id);
}

export function primaryBudget(ctx: RiskBudgetContext, market: MarketId): IndexBudget {
  return ctx.indexes.find((i) => i.market === market && i.primary) ?? ctx.indexes.find((i) => i.market === market)!;
}
