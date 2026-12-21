// Server loader for the Kiwoom status page (/broker) and the broker alerts.
// Personal data: callers check access first; never call inside 'use cache'.

import { brokerAlerts, type BrokerAlert } from "../alerts/broker-alerts";
import { getSettings, listPlans, listPositions, today } from "../portfolio-store";
import type { Plan, Position, Settings } from "../portfolio-types";
import { loadBudgetBundle } from "../risk-budget/account";
import { applyBudget } from "../risk-budget/bundle";
import { type DraftResult, type ReconcileIssue, type SyncHealth, orderDraft, reconcile, syncHealth, syncedPositions } from "./rules";
import { type BrokerOrderRow, type BrokerRun, type BrokerState, getBrokerState, krSnapshotFor, listBrokerOrders, listRuns, mockArtifacts } from "./store";

export type BrokerView = {
  state: BrokerState;
  health: SyncHealth;
  issues: ReconcileIssue[];
  alerts: BrokerAlert[];
  runs: BrokerRun[];
  failures: BrokerRun[];
  orders: BrokerOrderRow[];
  drafts: DraftResult[];
  /** Positions the sync is responsible for in the snapshot's mode (for the holdings table). */
  positions: Position[];
  mock: { orders: number; positions: number; trades: number };
  settings: Settings;
  budgetError: string | null;
};

export async function loadBrokerView(now = new Date()): Promise<BrokerView> {
  const [state, runs, failures, orders, positions, plans, settings, mock] = await Promise.all([
    getBrokerState(),
    listRuns(20),
    listRuns(20, true),
    listBrokerOrders(30),
    listPositions("open"),
    listPlans(),
    getSettings(),
    mockArtifacts(),
  ]);
  const health = syncHealth({ lastOkAt: state.lastOkAt, lastRunAt: state.lastRunAt, lastRunOk: runs[0]?.ok ?? null, heartbeatAt: state.heartbeatAt }, now);
  const kr = krSnapshotFor(state);
  const mode = state.snapshot?.mode ?? state.mode ?? "mock";
  const issues = kr ? reconcile(kr.holdings, positions, mode) : [];
  const last = runs[0];
  const alerts = brokerAlerts({
    health,
    issues,
    lastFailure: last ? { at: last.startedAt, error: last.error, ok: last.ok !== false } : null,
    mode: state.mode,
    date: today(),
  });

  const active = plans.filter((p: Plan) => p.status === "active" && p.accountId === "general-system");
  let budgetError: string | null = null;
  const bundle = active.length ? await loadBudgetBundle().catch((e) => ((budgetError = String((e as Error).message ?? e)), null)) : null;
  const rules = settings.accounts["general-system"].rules;
  const drafts = active.map((plan) => orderDraft({ plan, settings, budget: applyBudget(bundle, plan.symbol, "general-system", rules) }));

  return { state, health, issues, alerts, runs, failures, orders, drafts, positions: syncedPositions(positions, mode), mock, settings, budgetError };
}

/** For the notification stage: stale / failed sync and reconciliation events. */
export async function loadBrokerAlerts(): Promise<BrokerAlert[]> {
  const [state, runs, positions] = await Promise.all([getBrokerState(), listRuns(1), listPositions("open")]);
  const health = syncHealth({ lastOkAt: state.lastOkAt, lastRunAt: state.lastRunAt, lastRunOk: runs[0]?.ok ?? null, heartbeatAt: state.heartbeatAt }, new Date());
  const kr = krSnapshotFor(state);
  const issues = kr ? reconcile(kr.holdings, positions, state.snapshot?.mode ?? "mock") : [];
  const last = runs[0];
  return brokerAlerts({ health, issues, lastFailure: last ? { at: last.startedAt, error: last.error, ok: last.ok !== false } : null, mode: state.mode, date: today() });
}
