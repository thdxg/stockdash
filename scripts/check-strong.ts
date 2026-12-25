// 강한종목발굴 checks (src/lib/strong). Pure: no network, no database.
//
//   npx tsx scripts/check-strong.ts

import assert from "node:assert/strict";
import type { Bar } from "../src/lib/market-data";
import { STRONG_ASSUMED, strongFacts, strongList, type StrongInput } from "../src/lib/strong/rules";
import { themesOf } from "../src/lib/strong/themes";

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
ok("themesOf: listed themes, else the industry");

console.log(`\n${n} checks passed`);
