// Server entry for the notification stage: every holding alert, from the DB and live data.

import { evaluateHoldings } from "../holdings";
import { getSettings, listPositions, today } from "../portfolio-store";
import { loadBudgetBundle } from "../risk-budget/account";
import { type HoldingAlert, holdingAlerts } from "./holding-alerts";

export { type HoldingAlert, type HoldingAlertKind, ALERT_KIND_KO, holdingAlerts } from "./holding-alerts";

export async function loadHoldingAlerts(): Promise<HoldingAlert[]> {
  const [settings, positions, budget] = await Promise.all([getSettings(), listPositions("open"), loadBudgetBundle().catch(() => null)]);
  const d = today();
  const evals = await evaluateHoldings(positions, settings, budget, d);
  return holdingAlerts(evals, d);
}
