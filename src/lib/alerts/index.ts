// Server entry for the notification stage: every holding, concentration and Kiwoom sync alert, from the DB and live data.

import { evaluateHoldings } from "../holdings";
import { getSettings, listPositions, today } from "../portfolio-store";
import { loadBudgetBundle } from "../risk-budget/account";
import { loadConcentrationFindings } from "../exposure/state";
import { type ConcentrationAlert, concentrationAlerts } from "./concentration-alerts";
import { type HoldingAlert, holdingAlerts } from "./holding-alerts";

export { type HoldingAlert, type HoldingAlertKind, ALERT_KIND_KO, holdingAlerts } from "./holding-alerts";
export { type BrokerAlert, type BrokerAlertKind, BROKER_ALERT_KO, brokerAlerts } from "./broker-alerts";
export { loadBrokerAlerts } from "../broker/view";
export { type ConcentrationAlert, type ConcentrationAlertKind, CONCENTRATION_ALERT_KO, concentrationAlerts } from "./concentration-alerts";

export async function loadHoldingAlerts(): Promise<HoldingAlert[]> {
  const [settings, positions, budget] = await Promise.all([getSettings(), listPositions("open"), loadBudgetBundle().catch(() => null)]);
  const d = today();
  const evals = await evaluateHoldings(positions, settings, budget, d);
  return holdingAlerts(evals, d);
}

/** Concentration limit events (over / near) on all accounts combined, exceptions included and marked. */
export async function loadConcentrationAlerts(): Promise<ConcentrationAlert[]> {
  const { today: d, findings } = await loadConcentrationFindings();
  return concentrationAlerts(findings, d);
}
