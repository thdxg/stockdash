// Checks for the IRP allocation rules (src/lib/irp/rules.ts) and the settings migration.
// Run: npx tsx scripts/check-irp.ts
import assert from "node:assert/strict";
import { DEFAULT_SETTINGS, mergeSettings, netWorthKrw } from "../src/lib/portfolio-types";
import {
  type IrpProduct,
  type PricedHolding,
  addInterval,
  allocation,
  blockedReason,
  dcaStatus,
  rebalanceDraft,
  stageTargets,
} from "../src/lib/irp/rules";

let passed = 0;
const check = (name: string, fn: () => void) => {
  fn();
  passed++;
  console.log(`ok  ${name}`);
};
const near = (a: number | null, b: number, eps = 1e-6) => assert.ok(a != null && Math.abs(a - b) < eps, `${a} ≈ ${b}`);
const irp = DEFAULT_SETTINGS.irp;

check("legacy KR/US settings migrate to general-system", () => {
  const s = mergeSettings({
    riskPerTradePct: 0.5,
    maxOpenRiskPct: 4,
    accounts: { kr: { equity: 100_000_000, cash: 20_000_000 }, us: { equity: 50_000, cash: 1_000 } },
    fxUsdKrw: 1350,
  });
  const sys = s.accounts["general-system"];
  assert.equal(sys.balances.KRW.equity, 100_000_000);
  assert.equal(sys.balances.USD.cash, 1_000);
  assert.equal(sys.rules.riskPerTradePct, 0.5);
  assert.equal(sys.rules.maxOpenRiskPct, 4);
  assert.equal(s.accounts.irp.balances.KRW.equity, 0);
  near(netWorthKrw(s).total, 100_000_000 + 50_000 * 1350);
  // Round trip keeps the new shape.
  assert.deepEqual(mergeSettings(JSON.parse(JSON.stringify(s))), s);
});

check("IRP never keeps a USD balance", () => {
  const s = mergeSettings({ accounts: { irp: { balances: { USD: { equity: 5, cash: 5 } } } } });
  assert.equal(s.accounts.irp.balances.USD.equity, 0);
});

check("leveraged / inverse / futures products are blocked", () => {
  assert.equal(blockedReason("TIGER 미국S&P500", "plain"), null);
  assert.ok(blockedReason("KODEX 레버리지", "plain"));
  assert.ok(blockedReason("KODEX 200선물인버스2X", "plain"));
  assert.ok(blockedReason("KODEX 미국S&P500선물(H)", "plain"));
  assert.ok(blockedReason("아무 이름", "inverse"));
});

check("stage → risk target (70/60/50) blended by equity mix, capped", () => {
  const both = stageTargets(irp, { kr: "active", us: "active" });
  near(both.riskTargetPct, 70);
  const mixed = stageTargets({ ...irp, mix: { krEquity: 30, usEquity: 30, bond: 30, safe: 10 } }, { kr: "hold", us: "active" });
  near(mixed.riskTargetPct, 60); // 0.5×50 + 0.5×70
  near(mixed.targets.krEquity, 30);
  near(mixed.targets.bond, 30); // (100−60) × 30/40
  near(Object.values(mixed.targets).reduce((a, b) => a + b, 0), 100);
  const unknown = stageTargets(irp, { kr: null, us: null });
  near(unknown.riskTargetPct, 50);
  assert.ok(unknown.notes.length > 0);
  const capped = stageTargets({ ...irp, maxRiskPct: 55 }, { kr: "active", us: "active" });
  near(capped.riskTargetPct, 55);
});

const prod = (id: string, assetClass: IrpProduct["assetClass"], riskClass: IrpProduct["riskClass"], qty: number, symbol: string | null = `${id}.KS`, manualValue: number | null = null): IrpProduct => ({
  id,
  symbol,
  name: id,
  assetClass,
  riskClass,
  qty,
  manualValue,
  note: "",
  createdAt: "",
  updatedAt: "",
});

check("allocation: cash counts as safe; near/over the ceiling", () => {
  const h: PricedHolding[] = [
    { product: prod("US", "usEquity", "risk", 100), price: 6_500_000 / 100 }, // 6.5M
    { product: prod("BOND", "bond", "safe", 10), price: 200_000 }, // 2M
  ];
  const a = allocation(h, 1_500_000, irp);
  near(a.total, 10_000_000);
  near(a.riskPct, 65);
  assert.equal(a.status, "near"); // ≥ 70 − 5
  near(a.roomKrw, 500_000);
  near(a.byClass.safe, 1_500_000);
  assert.equal(allocation([{ product: prod("US", "usEquity", "risk", 100), price: 75_000 }], 2_500_000, irp).status, "over");
});

check("rebalance: sells first, buys within cash and the risk ceiling, whole shares", () => {
  const h: PricedHolding[] = [
    { product: prod("US", "usEquity", "risk", 1000), price: 8_000 }, // 8M (80%)
    { product: prod("KR", "krEquity", "risk", 0), price: 10_000 },
    { product: prod("BOND", "bond", "safe", 100), price: 10_000 }, // 1M
    { product: prod("DEP", "safe", "safe", 0, null, 1_000_000) }, // 1M deposit
  ].map((x) => ({ price: null, ...x }));
  const targets = stageTargets(irp, { kr: "reduce", us: "reduce" }).targets; // risk 60
  const d = rebalanceDraft({ holdings: h, cash: 0, extraCash: 0, targets, irp, buyable: h });
  const sells = d.orders.filter((o) => o.side === "sell");
  const buys = d.orders.filter((o) => o.side === "buy");
  assert.ok(sells.length > 0 && sells.every((o) => o.qty != null && Number.isInteger(o.qty)));
  assert.equal(d.orders.findIndex((o) => o.side === "buy") > d.orders.findIndex((o) => o.side === "sell"), true);
  assert.ok(buys.some((o) => o.name === "KR")); // underweight 국내주식 bought
  assert.ok(d.cashAfter >= -1e-6);
  assert.ok(d.riskPctAfter != null && d.riskPctAfter <= irp.maxRiskPct + 1e-9);
});

check("rebalance: no orders within the band", () => {
  const targets = { krEquity: 25, usEquity: 45, bond: 20, safe: 10 };
  const h: PricedHolding[] = [
    { product: prod("KR", "krEquity", "risk", 26), price: 100_000 },
    { product: prod("US", "usEquity", "risk", 44), price: 100_000 },
    { product: prod("BOND", "bond", "safe", 20), price: 100_000 },
  ];
  const d = rebalanceDraft({ holdings: h, cash: 1_000_000, extraCash: 0, targets, irp, buyable: h });
  assert.equal(d.orders.length, 0);
});

check("split investment: speed by stage, shortfall carried, no catch-up", () => {
  assert.equal(addInterval("2026-01-31", "monthly", 1), "2026-02-28");
  assert.equal(addInterval("2026-01-01", "weekly", 2), "2026-01-15");
  const plan = {
    id: "d",
    name: "t",
    totalAmount: 12_000_000,
    rounds: 12,
    startDate: "2026-01-10",
    interval: "monthly" as const,
    executions: [{ date: "2026-01-10", amount: 400_000, speed: 0.4, note: "" }],
    note: "",
    status: "active" as const,
    createdAt: "",
    updatedAt: "",
  };
  const s = dcaStatus(plan, 0.7, "2026-02-15");
  near(s.base, 1_000_000);
  near(s.suggested, 700_000);
  near(s.remaining, 11_600_000);
  near(s.behind, 1_600_000); // 2 rounds due × 1M − 0.4M
  assert.equal(s.nextDate, "2026-02-10");
  assert.equal(s.roundsLeftAtSpeed, Math.ceil(11_600_000 / 700_000));
  const last = dcaStatus({ ...plan, executions: [{ date: "x", amount: 11_500_000, speed: 1, note: "" }] }, 1, "2026-12-31");
  near(last.suggested, 500_000); // never above the remaining amount
});

console.log(`${passed} checks passed`);
