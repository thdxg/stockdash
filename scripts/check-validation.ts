// Checks for the after-the-fact validation math (src/lib/validation.ts).
// Run: npx tsx scripts/check-validation.ts
import assert from "node:assert/strict";
import { forwardReturn, groupStats, median, observe, type DailySeries } from "../src/lib/validation";
import type { DecisionRow } from "../src/lib/decision-log";

const near = (a: number | null, b: number, eps = 1e-9) => assert.ok(a != null && Math.abs(a - b) < eps, `${a} ≉ ${b}`);
const dates = Array.from({ length: 10 }, (_, i) => `2026-01-${String(i + 1).padStart(2, "0")}`);
const bench: DailySeries = { dates, closes: dates.map((_, i) => 100 + i) };
const stock: DailySeries = { dates, closes: dates.map((_, i) => 50 * (1 + 0.02 * i)) };

// 5 sessions after day 0: stock +10%, bench +5% → excess +5%p.
const f = forwardReturn(stock, bench, dates[0], 5);
assert.equal(f.status, "ok");
if (f.status === "ok") {
  near(f.ret, 0.1);
  near(f.bench, 0.05);
  near(f.excess, 0.05);
  assert.equal(f.endDate, dates[5]);
}
// Not enough future sessions → pending, never estimated.
assert.equal(forwardReturn(stock, bench, dates[6], 5).status, "pending");
// Record after the last bar → pending.
assert.equal(forwardReturn(stock, bench, "2026-02-01", 5).status, "pending");
// Stock halted on the end date → missing (not interpolated).
const halted: DailySeries = { dates: dates.filter((d) => d !== dates[5]), closes: stock.closes.filter((_, i) => i !== 5) };
const m = forwardReturn(halted, bench, dates[0], 5);
assert.equal(m.status, "missing");
assert.equal(forwardReturn(undefined, bench, dates[0], 5).status, "missing");

near(median([3, 1, 2]), 2);
near(median([4, 1, 2, 3]), 2.5);
assert.equal(median([]), null);

// Grouping: a row with two flags counts in both groups; pending is counted, not averaged.
const row = (symbol: string, tradeDate: string, flags: DecisionRow["waitFlags"]): DecisionRow => ({
  tradeDate,
  market: "us",
  symbol,
  close: 1,
  decision: flags.length ? "wait" : "review",
  waitFlags: flags,
  maType: "A",
  score: 50,
  marketStage: "active",
  sectorId: null,
  assumptionsVersion: "가정값 v2",
  eventCheck: null,
  universe: null,
});
const obs = observe(
  [row("X", dates[0], ["extended", "weakRS"]), row("X", dates[1], ["extended"]), row("X", dates[8], [])],
  () => stock,
  () => bench,
);
const g = groupStats(obs, (r) => (r.waitFlags.length ? r.waitFlags : ["none"]), ["weakRS", "extended"]);
assert.deepEqual(g.map((x) => x.key), ["weakRS", "extended", "none"]);
assert.equal(g[1].records, 2);
assert.equal(g[1].byHorizon[5].n, 2);
assert.equal(g[2].byHorizon[5].n, 0);
assert.equal(g[2].byHorizon[5].pending, 1);
assert.equal(g[2].byHorizon[5].meanRet, null);

console.log("validation checks passed");
