// 강한종목발굴 checks (src/lib/strong). Pure: no network, no database.
//
//   npx tsx scripts/check-strong.ts

import assert from "node:assert/strict";
import type { Bar } from "../src/lib/market-data";
import { readFileSync, readdirSync } from "node:fs";
import type { DecisionRow } from "../src/lib/decision-log";
import { STRONG_ASSUMED, STRONG_ASSUMPTIONS_VERSION, applyForeign, strongFacts, strongList, type StrongInput } from "../src/lib/strong/rules";
import type { StrongRow } from "../src/lib/strong/store";
import { THEMES_AS_OF, THEMES_MAX_AGE_DAYS, themesAgeDays, themesOf } from "../src/lib/strong/themes";
import { strongVsPopulation } from "../src/lib/strong/validation";
import { observe, type DailySeries } from "../src/lib/validation";

let n = 0;
const ok = (label: string) => console.log(`ok ${++n} - ${label}`);

const DAY = 86_400;
const T0 = Date.parse("2026-09-01T00:00:00Z") / 1000;
const bars = (closes: number[], volumes?: number[]): Bar[] =>
  closes.map((c, i) => ({ t: T0 + i * DAY, o: c, h: c, l: c, c, v: volumes?.[i] ?? 100 }));
const flat = (len: number, c = 1000) => Array.from({ length: len }, () => c);
const index = bars(flat(70));

// 69 flat sessions, then +10% on 3× volume: everything met except the unchecked foreign flow.
const jump = bars([...flat(69), 1100], [...flat(69, 100), 300]);
const f = strongFacts(jump, index)!;
assert.deepEqual(f.signals, { value: true, rs5: true, rs20: true, ma5: true, high20: true, day: true, foreign: null });
assert.equal(f.n, 6, "미확인 is not counted");
assert.ok(Math.abs(f.valueRatio - 3.3) < 1e-9, "the average is over the 20 sessions before today");
assert.ok(Math.abs(f.dayExcess - 0.1) < 1e-9 && f.early);
assert.equal(strongFacts(jump, index, 5)!.n, 7);
assert.equal(strongFacts(jump, index, -5)!.signals.foreign, false);
ok("strongFacts: breakout day meets all price conditions, foreign stays unchecked without data");

const equalHigh = strongFacts(bars([...flat(60), 1100, ...flat(8), 1100]), index)!;
assert.equal(equalHigh.signals.high20, false, "equal to the earlier high is not a breakout");
const rising = bars(Array.from({ length: 70 }, (_, i) => 1000 + i * 20));
assert.equal(strongFacts(jump, rising)!.signals.rs20, false, "a stronger market beats the stock over 20 sessions");
ok("strongFacts: strict breakout, market-relative strength");

assert.equal(strongFacts(jump.slice(-20), index), null, "needs 21 sessions");
assert.equal(strongFacts(bars(flat(70), [...flat(69, 100), 0]), index), null, "no trading that day");
assert.equal(strongFacts(jump, index.slice(0, -1)), null, "index date missing");
// A halted stock (gap in its bars) is compared with the index over the same dates.
const halted = jump.filter((_, i) => i < 60 || i > 64);
const steep = bars(Array.from({ length: 70 }, (_, i) => (i <= 60 ? 1000 : 1200)));
assert.ok(Math.abs(strongFacts(halted, steep)!.excess5 - (1100 / 1000 - 1200 / 1000)) < 1e-9);
ok("strongFacts: missing data gives null, halted gaps are matched by date");

const late = strongFacts(bars([...flat(40), ...flat(29, 1500), 1600]), index)!;
assert.ok(late.fromLow > STRONG_ASSUMED.earlyMax && !late.early);
assert.ok(late.signals.high20, "늦음 is a label only");
ok("초기 후보 / 늦음 from the 60-session closing low");

const input = (symbol: string, marketCap: number | null, patch: Partial<typeof f> = {}): StrongInput => ({
  symbol,
  name: symbol,
  marketCap,
  themes: [],
  facts: { ...f, ...patch },
});
const list = strongList([
  input("A", 6e12),
  input("B", 5e12, { n: 7 }),
  input("C", 4.9e12, { dayExcess: 0.05 }),
  input("D", null, { dayExcess: 0.2 }),
  input("E", 1e12, { signals: { ...f.signals, high20: false } }),
  { symbol: "F", name: "F", marketCap: 1e12, themes: [], facts: null },
  ...Array.from({ length: 20 }, (_, i) => input(`M${i}`, 1e12, { dayExcess: 0.01 })),
]);
assert.deepEqual(list.picks.filter((p) => p.tier === "large").map((p) => p.symbol), ["B", "A"]);
assert.deepEqual(list.picks.filter((p) => p.tier === "mid").slice(0, 2).map((p) => p.symbol), ["D", "C"]);
assert.equal(list.picks.filter((p) => p.tier === "mid").length, STRONG_ASSUMED.perTier);
assert.deepEqual([list.scanned, list.skipped, list.passed], [25, 1, 24]);
assert.ok(!list.picks.some((p) => p.symbol === "E"), "one required condition missing = not listed");
ok("strongList: required conditions, 5조 원 split, order and cap per tier");

assert.ok(themesOf("218410.KQ", null).includes("방산"));
assert.deepEqual(themesOf("999990.KS", "건설"), ["건설"]);
assert.deepEqual(themesOf("999990.KS", null), []);
assert.deepEqual(themesOf("005380.KS", null), ["로봇", "자동차"], "hand-written entries win over the ETF ones");
assert.equal(themesAgeDays(new Date("2027-01-25T03:00:00Z"), "2026-12-26"), 30);
assert.equal(themesAgeDays(new Date("2027-01-25T15:00:00Z"), "2026-12-26"), 31, "the day turns at midnight in Korea");
assert.ok(THEMES_MAX_AGE_DAYS === 30 && /^\d{4}-\d{2}-\d{2}$/.test(THEMES_AS_OF));
ok("themesOf: hand-written, then ETF themes, else the industry; age in Korean calendar days");

// ------------------------------------------------------------ foreign flows
assert.equal(list.tradeDate, f.date);
assert.equal(list.picks.length + list.rest!.length, list.passed);
const lastOut = list.rest!.at(-1)!;
const flowed = applyForeign(list, new Map([[lastOut.symbol, 1200], ["D", -5], ["C", null]]));
const flowedMid = flowed.picks.filter((p) => p.tier === "mid");
assert.equal(flowedMid[0].symbol, lastOut.symbol, "one more signal moves a stock from below the cap to the top");
assert.equal(flowedMid.length, STRONG_ASSUMED.perTier);
const get = (s: string) => flowed.picks.find((p) => p.symbol === s)!;
assert.equal(get("D").signals.foreign, false);
assert.equal(get("C").signals.foreign, null, "no value stays 미확인");
assert.equal(get("D").n, get("C").n, "net selling is not a met signal, and not a penalty");
assert.equal(flowed.passed, list.passed);
assert.deepEqual(applyForeign(list, new Map()), list, "no flows = the list as computed");
assert.equal(lastOut.signals.foreign, null, "the input list is not modified");
ok("applyForeign: known values set the reference signal and re-rank; nobody is added or removed");

// ------------------------------------------------------------ list vs population
{
  const dates = Array.from({ length: 8 }, (_, i) => `2026-12-${String(i + 1).padStart(2, "0")}`);
  const series = (r5: number): DailySeries => ({ dates, closes: dates.map((_, i) => (i === 5 ? 100 * (1 + r5) : 100)) });
  const px: Record<string, DailySeries> = { A: series(0.1), B: series(0.02), C: series(-0.03), D: series(0.03) };
  const pop = observe(
    ["A", "B", "C", "D"].flatMap((symbol) => [dates[0], dates[6]].map((tradeDate) => ({ symbol, tradeDate }) as DecisionRow)),
    (s) => px[s],
    () => series(0),
  );
  const row = (symbol: string, tradeDate: string, tier: "large" | "mid", assumptionsVersion = STRONG_ASSUMPTIONS_VERSION) => ({ symbol, tradeDate, tier, assumptionsVersion, listed: true }) as StrongRow;
  const g = strongVsPopulation([row("A", dates[0], "large"), row("C", dates[0], "mid"), row("GONE", dates[0], "mid"), row("A", dates[6], "large"), row("B", dates[0], "mid", "v-next")], pop);
  assert.deepEqual(g.map((x) => [x.version, x.label, x.records]).slice(0, 4), [
    [STRONG_ASSUMPTIONS_VERSION, "목록 전체", 4],
    [STRONG_ASSUMPTIONS_VERSION, "대형주", 2],
    [STRONG_ASSUMPTIONS_VERSION, "중소형주", 2],
    ["v-next", "목록 전체", 1],
  ]);
  const s5 = g[0].byHorizon[5];
  assert.deepEqual([s5.n, s5.pending, s5.missing, s5.days, s5.popN], [2, 1, 1, 1, 4]);
  // Population mean = (10 + 2 − 3 + 3) / 4 = 3%; A +7%p, C −6%p.
  assert.ok(Math.abs(s5.popRet! - 0.03) < 1e-9 && Math.abs(s5.meanExcess! - 0.005) < 1e-9);
  assert.equal(g[0].byHorizon[20].n, 0);
  assert.equal(g[0].byHorizon[20].meanExcess, null);
  ok("strongVsPopulation: same-date population mean, 미도래/결측 counted, versions kept apart");
}

// ------------------------------------------------------------ separate strategies
{
  const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
  const importsOf = (p: string) => Array.from(read(p).matchAll(/^(?:import|export)[^;]*?from "([^"]+)"/gm), (m) => m[1]);
  const strongFiles = readdirSync(new URL("../src/lib/strong", import.meta.url)).map((x) => `src/lib/strong/${x}`);
  for (const p of [...strongFiles, "src/app/strong/page.tsx", "src/components/dashboard/strong-section.tsx"])
    assert.ok(!importsOf(p).some((x) => /(^|\/)(analysis|funnel|ma-position|screener-item|top-picks|signal-badge)$/.test(x)), `${p} reads chart decisions`);
  for (const p of ["src/lib/analysis.ts", "src/lib/funnel.ts", "src/lib/screener-item.ts", "src/lib/decision-log.ts", "src/app/picks/page.tsx", "src/app/screener/page.tsx", "src/components/dashboard/top-picks.tsx", "src/components/dashboard/funnel-card.tsx"]) {
    assert.ok(!importsOf(p).some((x) => /(^|\/)strong(\/|-)/.test(x)), `${p} reads 강한종목`);
    assert.ok(!/강한\s*종목/.test(read(p)), `${p} cites 강한종목`);
  }
  // The strong screens name the decisions only to say they are separate.
  for (const p of ["src/app/strong/page.tsx", "src/components/dashboard/strong-section.tsx"])
    for (const line of read(p).split("\n").filter((l) => /매수 검토|추천|관망|배제/.test(l))) assert.match(line, /따로|별개/, `${p}: ${line.trim()}`);
  ok("추천종목 and 강한종목 do not import, filter by or cite each other");
}

console.log(`\n${n} checks passed`);
