// Held positions, evaluated in one place (server): exit criteria (ch27, chart
// layer) and the 보유 판단 카드 (outside the book). The portfolio page, the
// stock page overlay and the alert events (holdingAlerts) all read from here.

import { ASSUMED, computeMetrics } from "./analysis";
import { evaluateExit, type ExitView } from "./exits/rules";
import { type HoldFacts, type HoldView, holdView } from "./hold/rules";
import { confirmedBars, type History } from "./market-data";
import { priceDigits } from "./markets";
import { getHistoryCached } from "./portfolio-market";
import { type Position, type Settings, balanceOf } from "./portfolio-types";
import { today as todayKst } from "./portfolio-store";
import { type BudgetBundle, applyBudget } from "./risk-budget/bundle";

export const MARKET_TZ = { kr: "Asia/Seoul", us: "America/New_York" } as const;

export type HoldingEval = {
  position: Position;
  digits: number;
  price: number | null;
  exit: ExitView | null;
  facts: HoldFacts | null;
  hold: HoldView | null;
};

/** Chart-layer facts the hold card reads (never changes them). */
export function holdFacts(h: History): HoldFacts {
  const m = computeMetrics(h);
  const cb = confirmedBars(h);
  return {
    close: m.close,
    closeDate: new Date(cb[cb.length - 1].t * 1000).toISOString().slice(0, 10),
    sma60: m.sma60,
    sma200: m.sma200,
    slope60: m.slope60,
    flatSlope: ASSUMED.flatSlope,
    positionCode: m.position.code,
    positionLabel: m.position.label,
    swingLow: m.swingLow,
    structure: m.structure,
  };
}

export function evaluateHolding(p: Position, h: History | null, s: Settings, budget: BudgetBundle | null, today: string): HoldingEval {
  const digits = priceDigits(p.currency);
  const tz = MARKET_TZ[p.market];
  const bars = h ? confirmedBars(h) : [];
  const exit =
    bars.length >= 2
      ? evaluateExit(
          bars,
          { entryDate: p.entryDate, entryPrice: p.entryPrice, initialStop: p.initialStop, stop: p.stop, targets: p.targets, plan: p.exitPlan, tz, krx: p.market === "kr" },
          digits,
        )
      : null;
  const facts = h && bars.length >= 2 ? { ...holdFacts(h), closeDate: exit?.closeDate ?? "" } : null;
  const price = h?.price ?? null;
  let hold: HoldView | null = null;
  if (p.holdCard) {
    const equity = balanceOf(s, p.accountId, p.market).equity;
    const applied = applyBudget(budget, p.symbol, p.accountId, s.accounts[p.accountId].rules);
    const value = (price ?? p.entryPrice) * p.qty;
    const exposurePct = applied?.limits.maxExposurePct ?? null;
    hold = holdView({
      card: p.holdCard,
      facts,
      entryDate: p.entryDate,
      today,
      digits,
      exposure: {
        value,
        equity,
        weightPct: equity > 0 ? (value / equity) * 100 : null,
        maxWeightPct: s.accounts[p.accountId].rules.maxPositionWeightPct,
        accountInvested: applied?.usage.invested ?? value,
        accountExposurePct: equity > 0 && applied ? (applied.usage.invested / equity) * 100 : null,
        budgetExposurePct: exposurePct,
        budgetLabel: applied ? `${applied.index.label} ${applied.index.budget.label}` : null,
        shareOfBudgetPct: equity > 0 && exposurePct ? (value / ((equity * exposurePct) / 100)) * 100 : null,
      },
    });
  }
  return { position: p, digits, price, exit, facts, hold };
}

/** Evaluates every given open position (histories fetched once per symbol). */
export async function evaluateHoldings(positions: Position[], s: Settings, budget: BudgetBundle | null, today = todayKst()): Promise<HoldingEval[]> {
  const symbols = [...new Set(positions.map((p) => p.symbol))];
  const hs = await Promise.all(symbols.map((sym) => getHistoryCached(sym).catch(() => null)));
  const bySym = new Map(symbols.map((sym, i) => [sym, hs[i]]));
  return positions.map((p) => evaluateHolding(p, bySym.get(p.symbol) ?? null, s, budget, today));
}
