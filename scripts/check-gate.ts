// Checks for stage 9: the 전업 전환 게이트 (/gate). Profit net of cash flows (a 10억 IRP
// deposit is not profit), Modified Dietz, transfers, the flow-adjusted drawdown, expectancy
// with the bootstrap range, rule compliance, capital stages, gate alerts, and the real
// loader on an embedded PGlite with example data. Run: npx tsx scripts/check-gate.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  type CashFlow,
  type GateRecord,
  type GateTrade,
  bootstrapMean,
  flowAdjustedIndex,
  maxDrawdownPct,
  modifiedDietz,
  progressBand,
  profitResult,
  stageViews,
  systemResult,
} from "../src/lib/gate/rules";
import { DEFAULT_GATE_SETTINGS, type GateSettings, mergeGateSettings, parseStages } from "../src/lib/gate/settings";
import { gateAlerts } from "../src/lib/alerts/rules";

let passed = 0;
const check = async (name: string, fn: () => void | Promise<void>) => {
  await fn();
  passed++;
  console.log(`ok  ${name}`);
};
const close = (a: number | null | undefined, b: number, eps = 1e-9) => assert.ok(a != null && Math.abs(a - b) < eps, `${a} ≉ ${b}`);

const G: GateSettings = mergeGateSettings({
  ...DEFAULT_GATE_SETTINGS,
  startDate: "2026-01-02",
  startEquity: { irp: 200_000_000, "general-long": 300_000_000, "general-system": 100_000_000 },
});
const flow = (p: Partial<CashFlow> & Pick<CashFlow, "date" | "account" | "kind" | "amountKrw">): CashFlow => ({ id: Math.random().toString(36), toAccount: null, memo: "", ...p });

/** Example: 10억 퇴직금 enters the IRP on 2026-07-01. */
const EXAMPLE_FLOWS = [flow({ date: "2026-07-01", account: "irp", kind: "deposit", amountKrw: 1_000_000_000, memo: "퇴직금 IRP 입금" })];
const EXAMPLE_NOW = { irp: 1_250_000_000, "general-long": 330_000_000, "general-system": 110_000_000 };

const tr = (i: number, pnl: number, p: Partial<GateTrade> = {}): GateTrade => ({
  id: `t${i}`,
  date: `2026-03-${String(i + 1).padStart(2, "0")}`,
  sortKey: `2026-03-${String(i + 1).padStart(2, "0")}`,
  pnlKrw: pnl,
  r: pnl / 1_000_000,
  planned: true,
  stopSet: true,
  unjustifiedLowering: false,
  recorded: true,
  symbol: "005930.KS",
  name: "삼성전자",
  ...p,
});

async function main() {
  await check("profit excludes the 10억 IRP deposit: 현재 − 시작 − 순유입", () => {
    const r = profitResult({ settings: G, now: EXAMPLE_NOW, flows: EXAMPLE_FLOWS, today: "2026-12-21" })!;
    const irp = r.byAccount.find((a) => a.account === "irp")!;
    assert.equal(irp.netFlow, 1_000_000_000);
    assert.equal(irp.profit, 50_000_000, "IRP: 12.5억 − 2억 − 10억 = 0.5억");
    assert.equal(r.byAccount.find((a) => a.account === "general-long")!.profit, 30_000_000);
    assert.equal(r.byAccount.find((a) => a.account === "general-system")!.profit, 10_000_000);
    assert.equal(r.total.profit, 90_000_000);
    assert.notEqual(r.total.now - r.total.start, r.total.profit, "the naive difference (10.9억) would count the deposit");
    close(r.progress, 0.3);
    close(r.byAccount.find((a) => a.account === "general-system")!.shareOfProfit, 10 / 90);
  });

  await check("flows before the start date and after today are ignored", () => {
    const r = profitResult({
      settings: G,
      now: EXAMPLE_NOW,
      flows: [...EXAMPLE_FLOWS, flow({ date: "2025-12-31", account: "irp", kind: "deposit", amountKrw: 5e8 }), flow({ date: "2027-01-05", account: "irp", kind: "withdrawal", amountKrw: 1e8 })],
      today: "2026-12-21",
    })!;
    assert.equal(r.total.profit, 90_000_000);
  });

  await check("a transfer moves profit between accounts' flows but not the total", () => {
    const flows = [...EXAMPLE_FLOWS, flow({ date: "2026-09-01", account: "general-long", kind: "transfer", toAccount: "general-system", amountKrw: 20_000_000 })];
    const now = { ...EXAMPLE_NOW, "general-long": 310_000_000, "general-system": 130_000_000 };
    const r = profitResult({ settings: G, now, flows, today: "2026-12-21" })!;
    assert.equal(r.total.profit, 90_000_000);
    assert.equal(r.byAccount.find((a) => a.account === "general-system")!.netFlow, 20_000_000);
    assert.equal(r.byAccount.find((a) => a.account === "general-system")!.profit, 10_000_000);
    assert.equal(r.byAccount.find((a) => a.account === "general-long")!.profit, 30_000_000);
  });

  await check("modified Dietz: weights by remaining time; start-day flow has weight 1; no start → null", () => {
    close(modifiedDietz(100, 210, [{ date: "2026-01-11", amount: 100 }], "2026-01-01", "2026-01-21"), 10 / 150);
    close(modifiedDietz(100, 210, [{ date: "2026-01-01", amount: 100 }], "2026-01-01", "2026-01-21"), 10 / 200);
    assert.equal(modifiedDietz(100, 110, [], "2026-01-01", "2026-01-01"), null);
    const r = profitResult({ settings: G, now: EXAMPLE_NOW, flows: EXAMPLE_FLOWS, today: "2026-12-21" })!;
    assert.ok(r.total.returnMd! > 0 && r.total.returnMd! < 0.2, `total MD ${r.total.returnMd}`);
    assert.equal(profitResult({ settings: { ...G, startDate: null }, now: EXAMPLE_NOW, flows: [], today: "2026-12-21" }), null);
  });

  await check("drawdown is flow-adjusted: a withdrawal is not a loss, a deposit does not hide one", () => {
    const pts = [
      { date: "2026-01-02", equity: 100 },
      { date: "2026-01-05", equity: 80 },
      { date: "2026-01-06", equity: 80 },
    ];
    // −20 withdrawn on 01-05: no loss at all.
    close(maxDrawdownPct(flowAdjustedIndex(pts, [{ date: "2026-01-05", amount: -20 }]).map((p) => p.index)), 0);
    // Without the flow the same series is a 20 % drawdown.
    close(maxDrawdownPct(flowAdjustedIndex(pts, []).map((p) => p.index)), 0.2);
    // 100 → 90 (loss), then +50 deposited → 140: still a 10 % drawdown, not a new high.
    const dep = flowAdjustedIndex(
      [
        { date: "2026-01-02", equity: 100 },
        { date: "2026-01-05", equity: 90 },
        { date: "2026-01-06", equity: 140 },
      ],
      [{ date: "2026-01-06", amount: 50 }],
    );
    close(maxDrawdownPct(dep.map((p) => p.index)), 0.1);
    // A flow dated on the start day enters the first step (start equity is before it).
    close(flowAdjustedIndex([{ date: "2026-01-02", equity: 100 }, { date: "2026-01-02", equity: 150 }], [{ date: "2026-01-02", amount: 50 }])[1].index, 1);
  });

  await check("system conditions: trades ≥ 30, E > 0 with a bootstrap range, DD ≤ limit, compliance ≥ 90 %", () => {
    const trades = Array.from({ length: 32 }, (_, i) => tr(i, i % 3 === 0 ? -1_000_000 : 1_500_000, i === 5 ? { planned: false } : i === 6 ? { recorded: false } : {}));
    const s = systemResult({ settings: G, trades, brokerUnplanned: 1, equityPoints: [], flows: [], startEquity: 100_000_000 });
    assert.equal(s.n, 32);
    assert.equal(s.conditions.find((c) => c.id === "trades")!.met, true);
    assert.ok(s.expectancy! > 0);
    assert.ok(s.boot && s.boot.lo <= s.expectancy! && s.expectancy! <= s.boot.hi);
    assert.deepEqual(bootstrapMean(trades.map((t) => t.pnlKrw), 0.95, 2000), s.boot, "deterministic (fixed seed)");
    assert.equal(s.compliance.items, 33, "32 trades + 1 키움 계획 없는 매수");
    assert.equal(s.compliance.ok, 30);
    close(s.compliance.pct, (30 / 33) * 100);
    assert.equal(s.compliance.byRule.find((r) => r.key === "planned")!.violations, 2);
    assert.equal(s.conditions.find((c) => c.id === "compliance")!.met, true);
    assert.match(s.drawdown.method, /실현 손익/);
    assert.equal(s.conditions.find((c) => c.id === "drawdown")!.met, true);
    assert.equal(s.allMet, true);
  });

  await check("small sample and a failing condition: E range includes 0, compliance below 90 %, DD over the limit", () => {
    const trades = [tr(0, 3_000_000), tr(1, -2_500_000, { stopSet: false }), tr(2, 500_000, { unjustifiedLowering: true })];
    const pts = [
      { date: "2026-01-02", equity: 100_000_000 },
      { date: "2026-02-01", equity: 80_000_000 },
    ];
    const s = systemResult({ settings: G, trades, brokerUnplanned: 0, equityPoints: pts, flows: [], startEquity: 100_000_000 });
    assert.equal(s.smallSample, true);
    assert.equal(s.conditions.find((c) => c.id === "trades")!.met, false);
    assert.ok(s.boot!.lo < 0 && s.boot!.hi > 0);
    assert.match(s.conditions.find((c) => c.id === "expectancy")!.note, /0을 포함/);
    close(s.drawdown.pct, 20);
    assert.equal(s.conditions.find((c) => c.id === "drawdown")!.met, false);
    close(s.compliance.pct, (1 / 3) * 100);
    assert.equal(s.allMet, false);
    const empty = systemResult({ settings: G, trades: [], brokerUnplanned: 0, equityPoints: [], flows: [], startEquity: 0 });
    assert.equal(empty.conditions.find((c) => c.id === "expectancy")!.met, null);
  });

  await check("recent window vs all for the trend column", () => {
    const trades = [...Array.from({ length: 20 }, (_, i) => tr(i, 1_000_000)), ...Array.from({ length: 10 }, (_, i) => tr(20 + i, -500_000, { recorded: false }))];
    const s = systemResult({ settings: G, trades, brokerUnplanned: 0, equityPoints: [], flows: [], startEquity: 100_000_000 });
    const e = s.conditions.find((c) => c.id === "expectancy")!;
    assert.equal(e.recent, -500_000);
    close(e.all, (20 * 1_000_000 - 10 * 500_000) / 30);
    assert.equal(s.compliance.recentPct, 0);
  });

  await check("capital stages: next stage only labelled, needs its own minimum trades", () => {
    const good = Array.from({ length: 40 }, (_, i) => tr(i, 1_000_000));
    const s = systemResult({ settings: G, trades: good, brokerUnplanned: 0, equityPoints: [], flows: [], startEquity: 100_000_000 });
    const v = stageViews(G, s);
    assert.equal(v.nextReady, false, "stage 2 needs 60 trades");
    assert.deepEqual(v.missing, ["실전 거래 40/60건"]);
    const s2 = systemResult({ settings: G, trades: Array.from({ length: 60 }, (_, i) => tr(i, 1_000_000)), brokerUnplanned: 0, equityPoints: [], flows: [], startEquity: 100_000_000 });
    const v2 = stageViews(G, s2);
    assert.equal(v2.nextReady, true);
    assert.equal(v2.stages[1].nextReady, true);
    assert.equal(stageViews({ ...G, stageIndex: 3 }, s2).nextReady, false, "last stage");
  });

  await check("parseStages accepts 억/만 and plain numbers; rejects bad input", () => {
    const r = parseStages("3억:60, 1억:30\n6억:100");
    assert.ok("stages" in r);
    assert.deepEqual(r.stages.map((x) => x.capitalKrw), [100_000_000, 300_000_000, 600_000_000]);
    const r2 = parseStages("5,000만:30, 1,000,000,000:150");
    assert.ok("stages" in r2);
    assert.deepEqual(r2.stages, [{ capitalKrw: 50_000_000, minTrades: 30 }, { capitalKrw: 1_000_000_000, minTrades: 150 }]);
    assert.ok("error" in parseStages("1억"));
    assert.ok("error" in parseStages(""));
  });

  await check("gate alerts: condition flips, progress bands, next stage — percentages only", () => {
    const rec = (p: Partial<GateRecord>): GateRecord => ({
      date: "2026-12-21",
      conditions: { trades: false, expectancy: true, drawdown: true, compliance: true },
      allMet: false,
      progressPct: 20,
      stageIndex: 0,
      nextStageReady: false,
      version: "v",
      ...p,
    });
    assert.equal(gateAlerts(null, rec({})).length, 0, "no baseline → no transition");
    const out = gateAlerts(
      rec({ date: "2026-12-18" }),
      rec({ conditions: { trades: true, expectancy: false, drawdown: true, compliance: true }, progressPct: 52.3, nextStageReady: true }),
    );
    const keys = out.map((a) => a.key).sort();
    assert.deepEqual(keys, ["gateCondition:expectancy:2026-12-21", "gateCondition:trades:2026-12-21", "gateNextStage:1:2026-12-21", "gateProgress:50:2026-12-21"]);
    assert.equal(out.find((a) => a.key.startsWith("gateCondition:expectancy"))!.severity, "warning");
    assert.equal(out.find((a) => a.key.startsWith("gateCondition:trades"))!.severity, "info");
    assert.match(out.find((a) => a.kind === "gateProgress")!.title, /50% 구간/);
    for (const a of out) for (const s of [a.title, ...a.details]) assert.ok(!/\d[\d,.]*\s*(원|억|만원)/.test(s), `amount in ${s}`);
    const done = gateAlerts(rec({ date: "2026-12-18", progressPct: 80 }), rec({ progressPct: 101 }));
    assert.equal(done[0].severity, "warning");
    assert.match(done[0].title, /목표 도달/);
    assert.equal(gateAlerts(rec({ date: "2026-12-18", progressPct: 55 }), rec({ progressPct: 60 })).length, 0, "same band");
    assert.equal(progressBand(74.9), 50);
  });

  // ------------------------------------------------------------ the real loader on PGlite
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gate-check-"));
  process.env.PGLITE_DIR = dir;
  delete process.env.DATABASE_URL;
  const { getDb } = await import("../src/lib/db/client");
  const { saveSettings, getSettings, upsertTrade } = await import("../src/lib/portfolio-store");
  const { insertCashFlow, listEquitySnapshots } = await import("../src/lib/gate/store");
  const { loadGateView, recordGateDaily } = await import("../src/lib/gate/state");
  await check("example data on PGlite: 10억 IRP deposit excluded, mock trades excluded, daily record written", async () => {
    await getDb();
    const s = await getSettings();
    s.accounts.irp.balances.KRW = { equity: 1_250_000_000, cash: 0 };
    s.accounts["general-long"].balances.KRW = { equity: 330_000_000, cash: 0 };
    s.accounts["general-system"].balances.KRW = { equity: 110_000_000, cash: 0 };
    s.gate = G;
    await saveSettings(s);
    for (const f of EXAMPLE_FLOWS) await insertCashFlow(f);
    const base = {
      accountId: "general-system" as const,
      positionId: null,
      planId: "plan-1",
      name: "삼성전자",
      symbol: "005930.KS",
      market: "kr" as const,
      currency: "KRW",
      strategy: "",
      entryDate: "2026-03-02",
      entryPrice: 70000,
      exitPrice: 73000,
      qty: 100,
      fees: 0,
      initialStop: 68000,
      plannedRR: 2,
      realizedR: 1.5,
      stopWidened: false,
      entryReason: "",
      exitReason: "",
      exitType: "목표 도달",
      ruleFlags: { plan: "met", risk: "met", execution: "met", record: "met" } as const,
      tags: [],
      mistake: "없음 (원칙대로)",
      review: "",
      createdAt: "2026-03-03T00:00:00Z",
      updatedAt: "2026-03-03T00:00:00Z",
    };
    await upsertTrade({ ...base, id: "real-1", exitDate: "2026-03-03", realizedPnl: 300_000, brokerMode: null });
    await upsertTrade({ ...base, id: "real-2", exitDate: "2026-03-10", realizedPnl: -150_000, realizedR: -0.75, brokerMode: "real", planId: null });
    await upsertTrade({ ...base, id: "mock-1", exitDate: "2026-03-11", realizedPnl: 9_999_999, brokerMode: "mock" });
    const v = await loadGateView({ today: "2026-12-21" });
    assert.equal(v.profit!.total.profit, 90_000_000, "deposit not counted as profit");
    assert.equal(v.profit!.byAccount.find((a) => a.account === "irp")!.profit, 50_000_000);
    close(v.profit!.progress, 0.3);
    assert.equal(v.system.n, 2);
    assert.equal(v.mockExcluded, 1);
    assert.equal(v.system.expectancy, 75_000);
    assert.equal(v.system.compliance.byRule.find((r) => r.key === "planned")!.violations, 1);
    const r = await recordGateDaily();
    const snaps = await listEquitySnapshots();
    assert.equal(snaps.filter((x) => x.date === r.date).length, 3);
    const rows = await (await getDb()).query(`SELECT d, all_met, progress_pct FROM gate_snapshots`);
    assert.equal(rows.length, 1);
  });
  fs.rmSync(dir, { recursive: true, force: true });

  console.log(`\n${passed} checks passed`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
