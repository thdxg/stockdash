// Checks for the stage-3 outside-the-book layer: macro stats and context flags
// (src/lib/macro/rules.ts), the risk budget (src/lib/risk-budget/rules.ts) and
// the 장전 3문장 links (src/lib/premarket/rules.ts).
// Run: npx tsx scripts/check-risk-budget.ts
import assert from "node:assert/strict";
import {
  FLAG_ASSUMED,
  MACRO_DEFS,
  type MacroStat,
  changeOver,
  contextFlags,
  macroStat,
  percentileRank,
  ratioSeries,
} from "../src/lib/macro/rules";
import {
  BUDGET_ASSUMED,
  accountLimits,
  accountUsage,
  budgetFor,
  budgetMatrix,
  budgetQtyCap,
  budgetWarnings,
} from "../src/lib/risk-budget/rules";
import { buildPremarket, linkStatus } from "../src/lib/premarket/rules";
import { budgetGroups, observeBudgets } from "../src/lib/risk-budget/validation";
import type { BudgetRow } from "../src/lib/risk-budget/log";

let passed = 0;
const check = (name: string, fn: () => void) => {
  fn();
  passed++;
  console.log(`ok  ${name}`);
};
const near = (a: number | null, b: number, eps = 1e-6) => assert.ok(a != null && Math.abs(a - b) < eps, `${a} ≈ ${b}`);
const def = (id: string) => MACRO_DEFS.find((d) => d.id === id)!;
const dates = (n: number) => Array.from({ length: n }, (_, i) => new Date(Date.UTC(2025, 0, 1) + i * 86_400_000).toISOString().slice(0, 10));
const series = (values: number[]) => ({ dates: dates(values.length), values });

// ---------------------------------------------------------------- macro

check("changes: percent for levels, basis points for yields", () => {
  near(changeOver([100, 101, 102, 103, 104, 110], 5, "level"), 10);
  near(changeOver([4.0, 4.1, 4.2, 4.3, 4.4, 4.25], 5, "yield"), 25);
  assert.equal(changeOver([1, 2, 3], 5, "level"), null);
});

check("1-year percentile needs 252 sessions and counts ties as at-or-below", () => {
  assert.equal(percentileRank(Array(251).fill(1)), null);
  const v = Array.from({ length: 252 }, (_, i) => i);
  near(percentileRank(v), 100);
  near(percentileRank([...v.slice(1), 0]), (1 / 252) * 100); // the new low is the only value at or below itself
});

check("macro stat: SMA position and missing data", () => {
  const up = macroStat(def("dxy"), series(Array.from({ length: 260 }, (_, i) => 100 + i * 0.1)));
  assert.equal(up.above[20], true);
  assert.equal(up.above[200], true);
  near(up.percentile1y, 100);
  const short = macroStat(def("us2y"), series(Array.from({ length: 120 }, () => 4)));
  assert.equal(short.sma[200], null);
  assert.equal(short.above[200], null);
  assert.equal(short.percentile1y, null);
  const none = macroStat(def("wti"), null, "HTTP 500");
  assert.equal(none.ok, false);
  assert.equal(none.error, "HTTP 500");
});

check("ratio series keeps only dates both legs have", () => {
  const r = ratioSeries({ dates: ["a", "b", "c"], values: [2, 4, 6] }, { dates: ["b", "c", "d"], values: [2, 3, 1] });
  assert.deepEqual(r, { dates: ["b", "c"], values: [2, 2] });
});

const stat = (id: string, patch: Partial<MacroStat>): MacroStat => ({ ...macroStat(def(id), series([1])), ...patch });

check("context flags: thresholds, both rate directions, unknown is never clear", () => {
  const base = [
    stat("hygIef", { above: { 20: false, 60: false, 200: true }, change: { w1: -0.5, w4: FLAG_ASSUMED.creditChange4wPct - 0.1, w12: null } }),
    stat("usdkrw", { change: { w1: 0.2, w4: 1.0, w12: null } }),
    stat("us10y", { change: { w1: -FLAG_ASSUMED.rateChange1wBp, w4: 5, w12: null } }),
  ];
  const f = Object.fromEntries(contextFlags(base).map((x) => [x.id, x.status]));
  assert.deepEqual(f, { credit: "raised", dollar: "clear", rates: "raised" });

  const above60 = [
    stat("hygIef", { above: { 20: false, 60: true, 200: true }, change: { w1: null, w4: -5, w12: null } }),
    stat("usdkrw", { change: { w1: 0.1, w4: FLAG_ASSUMED.krwChange4wPct, w12: null } }),
  ];
  const g = Object.fromEntries(contextFlags(above60).map((x) => [x.id, x.status]));
  assert.deepEqual(g, { credit: "clear", dollar: "raised", rates: "unknown" });
});

// ---------------------------------------------------------------- budget

const flags = (n: number) =>
  (["credit", "dollar", "rates"] as const).map((id, i) => ({ id, label: id, status: i < n ? ("raised" as const) : ("clear" as const) }));

check("budget: user's table — 적극+0 → 100%/1.0, 축소 → 70%/0.7, 보류 or 2+ flags → ≤0.5", () => {
  const a = budgetFor({ stage: "active", vol: { kind: "vix", value: 15, label: "VIX" }, flags: flags(0) });
  assert.equal(a.exposurePct, 100);
  assert.equal(a.riskMult, 1);
  const r = budgetFor({ stage: "reduce", vol: { kind: "vix", value: 15, label: "VIX" }, flags: flags(0) });
  assert.deepEqual([r.exposurePct, r.riskMult], [70, 0.7]);
  const h = budgetFor({ stage: "hold", vol: { kind: "vix", value: 15, label: "VIX" }, flags: flags(0) });
  assert.ok(h.riskMult <= 0.5);
  const two = budgetFor({ stage: "active", vol: { kind: "vix", value: 15, label: "VIX" }, flags: flags(2) });
  assert.ok(two.riskMult <= 0.5);
  assert.deepEqual(two.raised, ["credit", "dollar"]);
});

check("budget: one flag and high volatility each step down; unknown stage is defensive", () => {
  assert.equal(budgetFor({ stage: "active", vol: null, flags: flags(1) }).level, 1);
  assert.equal(budgetFor({ stage: "active", vol: { kind: "vix", value: BUDGET_ASSUMED.highVix, label: "VIX" }, flags: flags(0) }).level, 1);
  assert.equal(
    budgetFor({ stage: "active", vol: { kind: "realized", valuePct: BUDGET_ASSUMED.highRealizedVolPct + 1, label: "K" }, flags: flags(1) }).level,
    2,
  );
  assert.equal(budgetFor({ stage: "active", vol: { kind: "realized", valuePct: 10, label: "K" }, flags: flags(0) }).level, 0);
  assert.equal(budgetFor({ stage: null, vol: null, flags: flags(0) }).level, 2);
  const u = budgetFor({ stage: "active", vol: null, flags: [{ id: "credit", label: "c", status: "unknown" }] });
  assert.equal(u.level, 0);
  assert.deepEqual(u.unknown, ["credit"]);
  assert.equal(u.highVol, null);
});

check("budget matrix matches budgetFor", () => {
  const m = budgetMatrix();
  assert.deepEqual(
    m.map((r) => r.cells.map((c) => c.def.level)),
    [
      [0, 1, 2],
      [1, 2, 2],
      [2, 2, 2],
    ],
  );
});

check("account limits, usage, warnings and the quantity cap", () => {
  const lim = accountLimits({ riskPerTradePct: 1, maxOpenRiskPct: 6 }, { riskMult: 0.7, exposurePct: 70 });
  near(lim.riskPerTradePct, 0.7);
  near(lim.maxOpenRiskPct, 4.2);
  const usage = accountUsage(
    [
      { accountId: "general-system", market: "kr", entryPrice: 10_000, qty: 3000, stop: 9_000 },
      { accountId: "general-system", market: "kr", entryPrice: 5_000, qty: 1000, stop: null },
      { accountId: "general-long", market: "kr", entryPrice: 1, qty: 1, stop: 0 },
      { accountId: "general-system", market: "us", entryPrice: 1, qty: 1, stop: 0 },
    ],
    "general-system",
    "kr",
  );
  assert.deepEqual(usage, { invested: 35_000_000, openRisk: 3_000_000, unknownRisk: 1, positions: 2 });
  const equity = 100_000_000;
  // Inside every limit: 0.5% risk, open 3.5% < 4.2%, exposure 45% < 70%.
  const ok = budgetWarnings({ equity, plannedLoss: 500_000, positionValue: 10_000_000, usage: { ...usage, unknownRisk: 0 }, limits: lim, levelLabel: "축소" });
  assert.deepEqual(ok, []);
  const over = budgetWarnings({ equity, plannedLoss: 1_000_000, positionValue: 40_000_000, usage, limits: lim, levelLabel: "축소" });
  assert.equal(over.length, 3, over.join("\n")); // risk, exposure, unknown stop (open 4.0% ≤ 4.2%)
  assert.ok(over[0].startsWith("거래당 위험 1.00% > 위험 예산 0.70%"));
  // Cap: by risk 700k/1000 = 700, by open (4.2M−3M)/1000 = 1200, by exposure (70M−35M)/10k = 3500.
  assert.equal(budgetQtyCap({ equity, entry: 10_000, perShareRisk: 1_000, usage, limits: lim }), 700);
  assert.equal(budgetQtyCap({ equity, entry: 10_000, perShareRisk: 100, usage, limits: lim }), 3500);
});

// ---------------------------------------------------------------- premarket

check("premarket: strong/weak vs SPY, links, waiting before the KR session", () => {
  const usIndexes = [
    { symbol: "SPY", label: "S&P 500", change: 0.5, date: "2026-12-18" },
    { symbol: "QQQ", label: "나스닥 100", change: 1.0, date: "2026-12-18" },
    { symbol: "IWM", label: "러셀 2000", change: -0.2, date: "2026-12-18" },
  ];
  const usSectors = [
    { symbol: "SOXX", label: "반도체(SOXX)", change: 2.5, date: "2026-12-18" },
    { symbol: "XLK", label: "기술(XLK)", change: 1.5, date: "2026-12-18" },
    { symbol: "XLE", label: "에너지(XLE)", change: -1.5, date: "2026-12-18" },
    { symbol: "XLU", label: "유틸리티(XLU)", change: -0.8, date: "2026-12-18" },
    { symbol: "XLF", label: "금융(XLF)", change: 0.4, date: "2026-12-18" },
  ];
  const krSectors = [
    { id: "semis", name: "반도체", change: 1.2 },
    { id: "internet", name: "인터넷/게임", change: -0.9 },
    { id: "energychem", name: "화학/에너지", change: -0.1 },
  ];
  const before = buildPremarket({ usIndexes, usSectors, krSectors, kr: { date: "2026-12-18", provisional: false, benchChange: 0.2 } });
  assert.deepEqual(before.strong.map((m) => m.symbol), ["SOXX", "XLK"]);
  assert.deepEqual(before.weak.map((m) => m.symbol), ["XLE", "XLU"]);
  assert.equal(before.kr.phase, "before");
  assert.ok(before.links.every((l) => l.status === "waiting"));
  assert.ok(before.sentences[2].includes("확인 대기"));
  assert.equal(before.sentences.length, 3);

  const after = buildPremarket({ usIndexes, usSectors, krSectors, kr: { date: "2026-12-21", provisional: true, benchChange: 0.2 } });
  assert.equal(after.kr.phase, "intraday");
  const st = Object.fromEntries(after.links.map((l) => [l.sectorId, l.status]));
  // semis +1.0%p confirmed, internet −1.1%p contradicted, energychem −0.3%p confirmed (band 0.3).
  assert.deepEqual(st, { semis: "confirmed", internet: "contradicted", energychem: "confirmed" });
  assert.ok(after.sentences[2].includes("장중 잠정"));
});

check("premarket: a sector linked both ways is a conflict, not a hypothesis", () => {
  const p = buildPremarket({
    usIndexes: [{ symbol: "SPY", label: "S&P 500", change: 0, date: "2026-12-18" }],
    usSectors: [
      { symbol: "XLE", label: "에너지", change: 2, date: "2026-12-18" },
      { symbol: "XLB", label: "소재", change: -2, date: "2026-12-18" },
    ],
    krSectors: [],
    kr: { date: null, provisional: false, benchChange: null },
  });
  assert.deepEqual(p.conflicts, ["energychem"]);
  assert.deepEqual(p.links.map((l) => l.sectorId), ["steel"]);
  assert.equal(linkStatus("weak", -0.1), "unclear");
  assert.equal(linkStatus("weak", null), "nodata");
});

// ---------------------------------------------------------------- budget validation

check("budget validation: index forward returns by level, pending past the series", () => {
  const idx = { dates: ["d1", "d2", "d3", "d4", "d5", "d6", "d7"], closes: [100, 101, 102, 103, 104, 110, 90] };
  const row = (tradeDate: string, level: 0 | 1 | 2): BudgetRow => ({
    tradeDate,
    market: "kr",
    indexSymbol: "069500.KS",
    indexLabel: "K",
    indexClose: null,
    marketStage: "active",
    volKind: null,
    volValue: null,
    highVol: null,
    flags: {},
    flagCount: 0,
    level,
    exposurePct: 100,
    riskMult: 1,
    assumptionsVersion: "v",
  });
  const obs = observeBudgets([row("d1", 0), row("d2", 2), row("d6", 2)], (s) => (s === "069500.KS" ? idx : undefined));
  const g = budgetGroups(obs, (r) => String(r.level), ["0", "1", "2"]);
  assert.deepEqual(g.map((x) => x.key), ["0", "1", "2"]);
  near(g[0].byHorizon[5].meanRet, 0.1); // d1 → d6: 100 → 110
  assert.equal(g[1].records, 0);
  assert.equal(g[2].byHorizon[5].n, 1); // d2 → d7: 101 → 90
  assert.equal(g[2].byHorizon[5].pending, 1); // d6 + 5 sessions not out yet
  near(g[2].byHorizon[5].worst, 90 / 101 - 1);
});

console.log(`\n${passed} checks passed`);
