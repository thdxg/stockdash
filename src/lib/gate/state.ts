// Server loader for /gate, the daily gate record (cron) and the gate alerts.
// Personal data: callers check access first or hold CRON_SECRET. Never inside 'use cache'.

import { reconcile } from "../broker/rules";
import { getBrokerState, krSnapshotFor } from "../broker/store";
import { irpLiveValue } from "../irp/state";
import { getSettings, listPositions, listTrades, today as todayKst } from "../portfolio-store";
import { ACCOUNT_LABEL, RULE_KEYS, type Position, type Settings, type Trade, netWorthKrw } from "../portfolio-types";
import {
  type CashFlow,
  type EquityPoint,
  GATE_ACCOUNTS,
  type GateRecord,
  type GateTrade,
  type ProfitResult,
  type StageView,
  type SystemResult,
  gateRecord,
  profitResult,
  signedFlows,
  stageViews,
  systemResult,
} from "./rules";
import { GATE_ASSUMPTIONS_VERSION, type GateAccount } from "./settings";
import { type EquitySnapshot, gateRecordBefore, listCashFlows, listEquitySnapshots, listGateRecords, upsertEquitySnapshots, upsertGateRecord } from "./store";

export type LiveEquity = { byAccount: Record<GateAccount, number>; sources: Record<GateAccount, string>; notes: string[] };

/** Net worth per account now, KRW: IRP from priced products + cash when registered, else the settings balances. */
export async function liveEquity(settings: Settings): Promise<LiveEquity> {
  const notes: string[] = [];
  const irpLive = await irpLiveValue().catch((e) => {
    notes.push(`IRP 시세 평가 실패: 설정 잔고 사용 (${e instanceof Error ? e.message : String(e)})`);
    return null;
  });
  const nw = netWorthKrw(settings, irpLive);
  const fxNote = `USD × 설정 환율 ${settings.fxUsdKrw.toLocaleString("ko-KR")}`;
  const sources: Record<GateAccount, string> = {
    irp: irpLive != null ? "IRP 상품 시세 + 현금" : "설정 잔고 (수동)",
    "general-long": `설정 잔고 (수동, ${fxNote})`,
    "general-system": `설정 잔고 (키움 동기화 또는 수동, ${fxNote})`,
  };
  for (const a of GATE_ACCOUNTS) if (!(nw.byAccount[a] > 0)) notes.push(`${ACCOUNT_LABEL[a]} 순자산이 0입니다: 설정에서 잔고를 입력하세요.`);
  return { byAccount: nw.byAccount, sources, notes };
}

/** A closed system trade as the gate reads it (same rows as the journal: a partial close is its own row). */
export function toGateTrade(t: Trade, positions: Map<string, Position>, fx: number): GateTrade {
  const p = t.positionId ? positions.get(t.positionId) : undefined;
  const unjustified = p ? p.stopHistory.some((h) => h.from != null && h.to < h.from && !h.reason.trim()) : t.stopWidened;
  const k = t.currency === "USD" ? fx : 1;
  return {
    id: t.id,
    date: t.exitDate,
    sortKey: t.exitDate + t.createdAt,
    pnlKrw: t.realizedPnl * k,
    r: t.realizedR,
    planned: t.planId != null,
    stopSet: t.initialStop != null,
    unjustifiedLowering: unjustified,
    recorded: t.mistake.trim() !== "" && RULE_KEYS.every((r) => t.ruleFlags[r.key] != null),
    symbol: t.symbol,
    name: t.name || t.symbol,
  };
}

export type GateView = {
  settings: Settings;
  today: string;
  equity: LiveEquity;
  flows: CashFlow[];
  profit: ProfitResult | null;
  system: SystemResult;
  trades: GateTrade[];
  mockExcluded: number;
  stages: { stages: StageView[]; nextReady: boolean; missing: string[] };
  record: GateRecord;
  history: Awaited<ReturnType<typeof listGateRecords>>;
  snapshots: EquitySnapshot[];
  notes: string[];
  version: string;
};

export async function loadGateView(opts: { settings?: Settings; equity?: LiveEquity; today?: string } = {}): Promise<GateView> {
  const settings = opts.settings ?? (await getSettings());
  const g = settings.gate;
  const today = opts.today ?? todayKst();
  const [equity, flows, tradesAll, positions, broker, history, snapshots] = await Promise.all([
    opts.equity ?? liveEquity(settings),
    listCashFlows(),
    listTrades("general-system"),
    listPositions("all"),
    getBrokerState().catch(() => null),
    listGateRecords(60),
    listEquitySnapshots(g.startDate),
  ]);
  const notes = [...equity.notes];
  if (!g.startDate) notes.unshift("파일럿 시작일과 시작 순자산을 설정하면 수익·진행률을 계산합니다.");

  // System trades: real only (Kiwoom 모의투자 rows are excluded).
  const real = tradesAll.filter((t) => t.brokerMode !== "mock");
  const byId = new Map(positions.map((p) => [p.id, p]));
  const trades = real.map((t) => toGateTrade(t, byId, settings.fxUsdKrw));

  // Kiwoom reconcile: an unplanned buy on the real account counts as a rule violation.
  let brokerUnplanned = 0;
  const kr = broker ? krSnapshotFor(broker) : null;
  const mode = broker?.snapshot?.mode ?? broker?.mode ?? null;
  if (kr && mode === "real")
    brokerUnplanned = reconcile(
      kr.holdings,
      positions.filter((p) => p.status === "open"),
      mode,
    ).filter((i) => i.kind === "noPlan" || i.kind === "unplannedHolding").length;

  // System account equity series: start point, daily snapshots, and today's live value.
  const sysFlows = signedFlows(flows)
    .filter((f) => f.account === "general-system" && (!g.startDate || f.date >= g.startDate))
    .map((f) => ({ date: f.date, amount: f.amount }));
  const points: EquityPoint[] = [];
  if (g.startDate && g.startEquity["general-system"] > 0) points.push({ date: g.startDate, equity: g.startEquity["general-system"] });
  for (const s of snapshots) if (s.account === "general-system" && s.equityKrw > 0) points.push({ date: s.date, equity: s.equityKrw });
  if (!snapshots.some((s) => s.account === "general-system" && s.date === today) && equity.byAccount["general-system"] > 0)
    points.push({ date: today, equity: equity.byAccount["general-system"] });

  const profit = profitResult({ settings: g, now: equity.byAccount, flows, today });
  const system = systemResult({ settings: g, trades, brokerUnplanned, equityPoints: points, flows: sysFlows, startEquity: g.startEquity["general-system"] });
  const stages = stageViews(g, system);
  return {
    settings,
    today,
    equity,
    flows,
    profit,
    system,
    trades,
    mockExcluded: tradesAll.length - real.length,
    stages,
    record: gateRecord(today, profit, system, g.stageIndex, stages.nextReady),
    history,
    snapshots,
    notes,
    version: GATE_ASSUMPTIONS_VERSION,
  };
}

/** Daily record (cron after the close, or by hand): equity per account, then the gate state. */
export async function recordGateDaily(): Promise<{ date: string; equity: Record<GateAccount, number>; record: GateRecord }> {
  const settings = await getSettings();
  const date = todayKst();
  const equity = await liveEquity(settings);
  await upsertEquitySnapshots(GATE_ACCOUNTS.map((a) => ({ date, account: a, equityKrw: equity.byAccount[a], source: equity.sources[a] })));
  const v = await loadGateView({ settings, equity, today: date });
  await upsertGateRecord(v.record, {
    profitKrw: v.profit?.total.profit ?? null,
    returnMd: v.profit?.total.returnMd ?? null,
    trades: v.system.n,
    expectancyKrw: v.system.expectancy,
    drawdownPct: v.system.drawdown.pct,
    compliancePct: v.system.compliance.pct,
  });
  return { date, equity: equity.byAccount, record: v.record };
}

/** For the alerts: the live gate state and the last recorded state before today. */
export async function loadGateAlertInput(): Promise<{ prev: GateRecord | null; cur: GateRecord }> {
  const v = await loadGateView();
  return { prev: await gateRecordBefore(v.today), cur: v.record };
}
