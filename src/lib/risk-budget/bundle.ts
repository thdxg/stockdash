// Serializable risk budget for client components (calculator, plan form):
// one budget per index plus each account's current use. Pure: safe to import
// from client components.

import type { ContextFlag } from "../macro/rules";
import { benchmarkFor, marketForSymbol } from "../markets";
import type { AccountId, Market } from "../portfolio-types";
import {
  ACCOUNT_BUDGET_MODE,
  type AccountLimits,
  type Budget,
  type BudgetUsage,
  accountLimits,
} from "./rules";

export type BudgetIndex = { market: Market; symbol: string; label: string; primary: boolean; budget: Budget };

export type BudgetBundle = {
  indexes: BudgetIndex[];
  /** Keyed `${account}:${market}`. */
  usage: Record<string, BudgetUsage>;
  flags: Pick<ContextFlag, "id" | "label" | "status">[];
  version: string;
};

export const usageKey = (account: AccountId, market: Market) => `${account}:${market}`;

const EMPTY_USAGE: BudgetUsage = { invested: 0, openRisk: 0, unknownRisk: 0, positions: 0 };

export type AppliedBudget = {
  index: BudgetIndex;
  mode: (typeof ACCOUNT_BUDGET_MODE)[AccountId]["mode"];
  limits: AccountLimits;
  usage: BudgetUsage;
};

/** The budget for a symbol in an account: its benchmark index (KOSDAQ → 코스닥), else the market's primary one. */
export function applyBudget(
  bundle: BudgetBundle | null | undefined,
  symbol: string,
  account: AccountId,
  rules: { riskPerTradePct: number; maxOpenRiskPct: number },
): AppliedBudget | null {
  if (!bundle) return null;
  const cfg = marketForSymbol(symbol);
  const b = benchmarkFor(cfg, symbol);
  const index =
    bundle.indexes.find((i) => i.symbol === b.symbol) ??
    bundle.indexes.find((i) => i.market === cfg.id && i.primary) ??
    bundle.indexes.find((i) => i.market === cfg.id);
  if (!index) return null;
  return {
    index,
    mode: ACCOUNT_BUDGET_MODE[account].mode,
    limits: accountLimits(rules, index.budget),
    usage: bundle.usage[usageKey(account, cfg.id)] ?? EMPTY_USAGE,
  };
}
