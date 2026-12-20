// Unit-style checks for src/lib/risk.ts using the book's worked examples
// (ch03, ch26, ch28). Run: npx tsx scripts/check-risk.ts
import assert from "node:assert/strict";
import {
  atr,
  atrSeries,
  breakEvenWinRate,
  chaseCheck,
  expectancy,
  gapScenarios,
  journalStats,
  maxDrawdown,
  positionSize,
  rDistribution,
  recoveryNeeded,
  rewardRisk,
  rMultiple,
  trueRanges,
} from "../src/lib/risk";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`ok  ${name}`);
}
const near = (a: number | null, b: number, eps = 1e-6) => {
  assert.ok(a != null && Math.abs(a - b) < eps, `${a} ≈ ${b}`);
};

check("ch03 한빛테크: 1천만 × 1%, 50,000/47,000 → 33주", () => {
  const r = positionSize({ equity: 10_000_000, riskPct: 1, entry: 50_000, stop: 47_000 });
  assert.equal(r.riskBudget, 100_000);
  assert.equal(r.qty, 33);
  assert.equal(r.plannedLoss, 99_000);
  assert.equal(r.positionValue, 1_650_000);
  near(r.stopDistancePct, 6);
});

check("ch03: 주당 200원 비용 완충 → 31주, 계획 위험 99,200", () => {
  const r = positionSize({ equity: 10_000_000, riskPct: 1, entry: 50_000, stop: 47_000, costPerShare: 200 });
  assert.equal(r.qty, 31);
  assert.equal(r.plannedLoss, 99_200);
});

check("ch03: 종목 한도 1,200,000 (12%) → 24주, 한도가 수량을 정함", () => {
  const r = positionSize({ equity: 10_000_000, riskPct: 1, entry: 50_000, stop: 47_000, costPerShare: 200, maxWeightPct: 12 });
  assert.equal(r.qty, 24);
  assert.equal(r.binding, "weight");
});

check("ch03: 현금 제약", () => {
  const r = positionSize({ equity: 10_000_000, riskPct: 1, entry: 50_000, stop: 47_000, cash: 1_000_000 });
  assert.equal(r.qty, 20);
  assert.equal(r.binding, "cash");
});

check("ch03: 손절가별 수량 48,000→50 / 45,000→20 / 44,000→16", () => {
  for (const [stop, q] of [
    [48_000, 50],
    [45_000, 20],
    [44_000, 16],
  ]) {
    assert.equal(positionSize({ equity: 10_000_000, riskPct: 1, entry: 50_000, stop }).qty, q);
  }
});

check("ch03: 추격 51,500 → 22주, 손익비 2.0 → 0.8 (진입 52,000)", () => {
  const base = { equity: 10_000_000, riskPct: 1, stop: 47_000, target: 56_000 };
  const c = chaseCheck(base, 50_000, 51_500);
  assert.equal(c.current.qty, 22);
  assert.ok(c.chased);
  near(rewardRisk(50_000, 47_000, 56_000), 2);
  near(rewardRisk(52_000, 47_000, 56_000), 0.8);
  const c2 = positionSize({ ...base, entry: 52_000 });
  assert.ok(c2.warnings.some((w) => w.includes("1 미만")));
});

check("ch26: 3천만 × 0.4%, 31,200/29,700 → 80주, 손익비 2:1; 32,700 추격 → 40주, 0.5:1", () => {
  const a = positionSize({ equity: 30_000_000, riskPct: 0.4, entry: 31_200, stop: 29_700, target: 34_200 });
  assert.equal(a.riskBudget, 120_000);
  assert.equal(a.qty, 80);
  near(a.rr, 2);
  const b = positionSize({ equity: 30_000_000, riskPct: 0.4, entry: 32_700, stop: 29_700, target: 34_200 });
  assert.equal(b.qty, 40);
  near(b.rr, 0.5);
});

check("refusals: 손절 ≥ 진입, 손절 거리 과대, 예산 부족", () => {
  assert.ok(positionSize({ equity: 1e7, riskPct: 1, entry: 100, stop: 100 }).refusal);
  const far = positionSize({ equity: 1e7, riskPct: 1, entry: 100, stop: 80, maxStopDistancePct: 15 });
  assert.equal(far.ok, false);
  assert.match(far.refusal!, /위험 거리 과대/);
  const tiny = positionSize({ equity: 100_000, riskPct: 1, entry: 500_000, stop: 400_000 });
  assert.equal(tiny.qty, 0);
  assert.equal(tiny.ok, false);
});

check("ATR noise warning & comparison stop", () => {
  const r = positionSize({ equity: 1e7, riskPct: 1, entry: 50_000, stop: 49_500, atr: 1_500, atrMultiple: 2 });
  assert.ok(r.warnings.some((w) => w.includes("ATR")));
  assert.equal(r.atrStop, 47_000);
  near(r.stopInAtr, 1 / 3);
});

check("true range includes gaps; Wilder ATR", () => {
  const bars = [
    { h: 10, l: 9, c: 9.5 },
    { h: 12, l: 11, c: 11.5 }, // gap up: TR = 12 − 9.5 = 2.5
    { h: 11, l: 10, c: 10.2 }, // TR = max(1, 0.5, 1.5) = 1.5
    { h: 10.5, l: 10, c: 10.4 }, // TR = max(0.5, 0.3, 0.2) = 0.5
  ];
  assert.deepEqual(trueRanges(bars), [1, 2.5, 1.5, 0.5]);
  const s = atrSeries(bars, 3);
  assert.equal(s[0], null);
  near(s[2], (1 + 2.5 + 1.5) / 3);
  near(s[3], ((5 / 3) * 2 + 0.5) / 3);
  near(atr(bars, 3), ((5 / 3) * 2 + 0.5) / 3);
  assert.equal(atr(bars.slice(0, 2), 3), null);
});

check("gap scenarios: stop −1×/−2× ATR", () => {
  const g = gapScenarios(50_000, 47_000, 33, 1_000);
  assert.equal(g[0].loss, 4_000 * 33);
  assert.equal(g[1].loss, 5_000 * 33);
});

check("ch28: 승률 함정 A(70%, +1만/−3만) = −2,000 / B(40%, +3만/−1만) = +6,000", () => {
  near(expectancy(0.7, 10_000, 30_000), -2_000);
  near(expectancy(0.4, 30_000, 10_000), 6_000);
  near(breakEvenWinRate(2, 1), 1 / 3);
  near(breakEvenWinRate(10_000, 30_000), 0.75);
});

check("recovery d/(1−d): 10% → 11.1%, 20% → 25%, 50% → 100%", () => {
  near(recoveryNeeded(0.1), 0.1 / 0.9);
  near(recoveryNeeded(0.2), 0.25);
  near(recoveryNeeded(0.5), 1);
});

check("max drawdown", () => {
  const dd = maxDrawdown([100, 120, 90, 130, 117]);
  assert.equal(dd.amount, 30);
  near(dd.pct, 0.25);
});

check("R multiple (ch30: 20,000/19,500, exit 19,370 → −1.26R)", () => {
  near(rMultiple(20_000, 19_500, 19_370), -1.26);
  assert.equal(rMultiple(100, null, 120), null);
});

check("journal stats (R and money, streaks, beyond −1R)", () => {
  const s = journalStats([
    { pnl: 200, r: 2, plannedRR: 2, date: "2026-01-01" },
    { pnl: -100, r: -1, plannedRR: 2, date: "2026-01-02" },
    { pnl: -130, r: -1.3, plannedRR: 2, date: "2026-01-03" },
    { pnl: 300, r: 3, plannedRR: 3, date: "2026-01-04" },
  ]);
  assert.equal(s.n, 4);
  near(s.winRate, 0.5);
  near(s.avgWin, 250);
  near(s.avgLoss, 115);
  near(s.expectancy, 0.5 * 250 - 0.5 * 115);
  near(s.expectancyR, 0.5 * 2.5 - 0.5 * 1.15);
  assert.equal(s.maxConsecutiveLosses, 2);
  assert.equal(s.beyondMinusOneR, 1);
  near(s.avgPlannedRR, 2.25);
});

check("R distribution buckets", () => {
  const d = rDistribution([-5, -1, -0.5, 0.5, 2.2, 9]);
  assert.equal(d.reduce((a, b) => a + b.count, 0), 6);
  assert.equal(d[0].count, 1);
  assert.equal(d[d.length - 1].count, 1);
});

console.log(`\n${passed} checks passed`);
