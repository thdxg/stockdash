// Checks for the after-the-fact validation math (src/lib/validation.ts).
// Run: npx tsx scripts/check-validation.ts
import assert from "node:assert/strict";
import { forwardReturn, groupStats, median, observe, transitionKeys, type DailySeries } from "../src/lib/validation";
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
  typeDays: null,
  prevType: null,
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

// A–F transitions (ch13): v12 rows carry type_days/prev_type; older rows compare consecutive records.
{
  const t = (symbol: string, tradeDate: string, maType: DecisionRow["maType"], typeDays: number | null = null, prevType: DecisionRow["prevType"] = null) => ({
    symbol,
    tradeDate,
    maType,
    typeDays,
    prevType,
  });
  const keys = transitionKeys([
    t("X", "2026-12-01", "B"),
    t("X", "2026-12-02", "A"), // older rows: B→A from the previous record
    t("X", "2026-12-03", "A"),
    t("Y", "2026-12-01", "C"),
    t("Y", "2026-12-03", "A"), // gap in Y's records on 12-02: no guess
    t("Z", "2026-12-03", "D", 1, "B"), // v12 row
    t("W", "2026-12-03", "A", 7, "B"), // v12 row, not a transition day
  ]);
  assert.equal(keys.get("2026-12-02|X"), "B→A");
  assert.equal(keys.get("2026-12-03|X"), null);
  assert.equal(keys.get("2026-12-03|Y"), null);
  assert.equal(keys.get("2026-12-03|Z"), "B→D");
  assert.equal(keys.get("2026-12-03|W"), null);
  console.log("ok - transitionKeys: v12 columns, consecutive records, gaps not guessed");
}

console.log("validation checks passed");
