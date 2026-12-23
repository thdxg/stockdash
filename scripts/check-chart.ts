// Checks for the stage-10 chart facts (src/lib/chart-facts.ts) and the v6 decision flags.
// Run: npx tsx scripts/check-chart.ts
import assert from "node:assert/strict";
import type { Bar, History } from "../src/lib/market-data";
import {
  adx,
  bigVolumeDays,
  bollinger,
  breakoutState,
  candleFacts,
  conflicts,
  findBox,
  leadership,
  rangePosition,
} from "../src/lib/chart-facts";
import { ASSUMED, ASSUMPTIONS_VERSION, computeMetrics, decide, WAIT_FLAG_KO } from "../src/lib/analysis";
import { maTypeHistory, durationLabel } from "../src/lib/ma-position";

let passed = 0;
const ok = (name: string, fn: () => void) => {
  fn();
  passed++;
  console.log(`ok - ${name}`);
};

const DAY = 86_400;
const bar = (i: number, o: number, h: number, l: number, c: number, v = 1000): Bar => ({ t: 1_700_000_000 + i * DAY, o, h, l, c, v });
/** Flat-ish series: close oscillating within ±1% of `level`. */
const box = (n: number, level: number, start = 0): Bar[] =>
  Array.from({ length: n }, (_, i) => {
    const c = level * (1 + 0.01 * Math.sin(i));
    return bar(start + i, c * 0.997, c * 1.01, c * 0.99, c);
  });
const hist = (bars: Bar[], currency = "USD"): History => ({
  symbol: "TEST",
  name: "Test",
  currency,
  exchange: "TEST",
  price: bars[bars.length - 1].c,
  marketTime: bars[bars.length - 1].t,
  bars,
  provisional: false,
});

ok("ASSUMPTIONS_VERSION is v7 and the new flag has a label", () => {
  assert.equal(ASSUMPTIONS_VERSION, "가정값 v7");
  assert.equal(WAIT_FLAG_KO.stopDistance, "손절 거리 과대");
});

ok("candleFacts: opening gap vs full gap, large body, KRX limit, no-trade days", () => {
  const base = box(25, 100);
  const p = base[base.length - 1];
  // Full gap up: today's low above yesterday's high; body 4× the average.
  const up = [...base, bar(25, p.h * 1.02, p.h * 1.08, p.h * 1.015, p.h * 1.07)];
  const f = candleFacts(up, "USD")!;
  assert.equal(f.fullGap, "up");
  assert.ok((f.openGap ?? 0) > 0.02);
  assert.equal(f.large, "up");
  assert.equal(f.limit, null); // US has no price limit
  // Opening gap that is not a full gap: opens above the close but trades into yesterday's range.
  const partial = [...base, bar(25, p.c * 1.005, p.h * 1.01, p.l, p.c)];
  assert.equal(candleFacts(partial, "USD")!.fullGap, null);
  // KRX 상한가.
  const lim = [...base, bar(25, p.c, p.c * 1.3, p.c, p.c * 1.299)];
  const lf = candleFacts(lim, "KRW")!;
  assert.equal(lf.limit, "up");
  assert.equal(lf.anomaly, null); // within ±30%
  // Beyond the limit → checked as a data problem.
  const odd = [...base, bar(25, p.c * 0.5, p.c * 0.5, p.c * 0.5, p.c * 0.5)];
  assert.ok(candleFacts(odd, "KRW")!.anomaly);
  // Zero volume and an unchanged close twice → 2 no-trade days.
  const halted = [...base, { ...p, t: p.t + DAY, v: 0, o: p.c, h: p.c, l: p.c }, { ...p, t: p.t + 2 * DAY, v: 0, o: p.c, h: p.c, l: p.c }];
  assert.equal(candleFacts(halted, "KRW")!.noTradeDays, 2);
});

ok("candleFacts: a hammer is a question list, not a score", () => {
  const base = box(25, 100);
  const hammer = [...base, bar(25, 100, 100.5, 94, 100.4)];
  const f = candleFacts(hammer, "USD", 1.5)!;
  assert.equal(f.pattern, "hammer");
  assert.equal(f.questions.length, 4);
  assert.ok(f.questions[3].includes("다음 봉"));
});

ok("findBox / breakoutState: in box → intraday only → watch → holding → failed", () => {
  const b = box(40, 100);
  const bx = findBox(b, b.length - 1)!;
  assert.ok(bx && bx.days >= 20 && bx.width <= 0.15);
  assert.equal(breakoutState(b).state, "inBox");
  const top = bx.top;
  const poke = [...b, bar(40, 100, top * 1.03, 99, top * 0.999)];
  assert.equal(breakoutState(poke).state, "intradayOnly");
  const brk = [...b, bar(40, 100, top * 1.05, 99.5, top * 1.04, 3000)];
  const w = breakoutState(brk, [{ price: top * 1.3, label: "52주 종가 고점" }]);
  assert.equal(w.state, "watch");
  assert.equal(w.daysSince, 0);
  assert.ok(w.confirm != null && w.invalidation != null && w.confirm > w.invalidation);
  assert.ok((w.breakoutVolumeRatio ?? 0) > 2);
  assert.ok(w.rewardRisk != null && w.rewardRisk > 0);
  const hold = [...brk, bar(41, top * 1.04, top * 1.06, top * 1.03, top * 1.05)];
  const h = breakoutState(hold);
  assert.equal(h.state, "holding");
  assert.equal(h.daysSince, 1);
  const fail = [...hold, bar(42, top * 1.0, top * 1.01, top * 0.97, top * 0.98)];
  assert.equal(breakoutState(fail).state, "failed");
  const down = [...b, bar(40, 99, 99, 80, 81)];
  assert.equal(breakoutState(down).state, "breakdown");
  // A trending series has no box.
  const trend = Array.from({ length: 80 }, (_, i) => bar(i, 100 * 1.01 ** i, 100 * 1.01 ** i * 1.01, 100 * 1.01 ** i * 0.99, 100 * 1.01 ** i));
  assert.equal(breakoutState(trend).state, "none");
});

ok("bigVolumeDays: volume ≥ k × prior median, newest first, follow-up vs that day's range", () => {
  const b = box(60, 100);
  b[45] = { ...b[45], v: 5000, h: 102, l: 98 };
  b[59] = { ...b[59], c: 103, h: 103.5 };
  const days = bigVolumeDays(b);
  assert.equal(days.length, 1);
  assert.equal(days[0].t, b[45].t);
  assert.ok(Math.abs(days[0].ratio - 5) < 1e-9);
  assert.equal(days[0].after, "above");
});

ok("leadership: sustained vs event-driven vs unknown", () => {
  const rs = (e: Record<number, number | null>) =>
    ({ 5: { excess: e[5] }, 20: { excess: e[20] }, 60: { excess: e[60] }, 120: { excess: e[120] }, 252: { excess: e[252] } }) as never;
  const smooth = Array.from({ length: 40 }, (_, i) => bar(i, 100 + i, 101 + i, 99 + i, 100 + i));
  assert.equal(leadership(rs({ 5: 0.01, 20: 0.02, 60: 0.05, 120: 0.1, 252: 0.2 }), "A", smooth).id, "sustained");
  assert.equal(leadership(rs({ 5: 0.05, 20: 0.08, 60: -0.02, 120: -0.05, 252: null }), "E", smooth).id, "eventDriven");
  const spike = box(40, 100);
  spike[39] = bar(39, 100, 125, 100, 124);
  assert.equal(leadership(rs({ 5: 0.2, 20: 0.2, 60: 0.1, 120: 0.1, 252: 0.1 }), "A", spike).id, "eventDriven");
  assert.equal(leadership(rs({ 5: 0.01, 20: 0.01, 60: null, 120: null, 252: null }), "na", smooth).id, "unknown");
  assert.equal(leadership(rs({ 5: -0.01, 20: -0.02, 60: -0.03, 120: -0.04, 252: -0.1 }), "F", smooth).id, "none");
});

ok("conflicts: RS positive with a negative absolute return is listed apart", () => {
  const c = conflicts({
    code: "A",
    close: 100,
    sma20: 95,
    slope60: -0.01,
    slope200: 0.01,
    change: { 20: -0.05, 60: 0.02 },
    rs: { 5: { excess: 0.01 }, 20: { excess: 0.03 }, 60: { excess: 0.01 }, 120: { excess: null }, 252: { excess: null } },
    volumeRatio: 1,
    change1d: 0.01,
    closeLocation: 0.5,
    isNewHigh: false,
    structure: "up",
    stage: "hold",
    sectorStance: null,
    tradingValueTrend: 1,
  });
  assert.ok(c.some((x) => x.includes("60일선") && x.includes("하락")));
  assert.ok(c.some((x) => x.includes("20거래일 RS") && x.includes("절대 수익률")));
  assert.ok(c.some((x) => x.includes("신규 매수 보류")));
});

ok("adx / bollinger / rangePosition stay in range", () => {
  const trend = Array.from({ length: 200 }, (_, i) => bar(i, 100 + i, 101 + i, 99 + i, 100.5 + i));
  const a = adx(trend)!;
  assert.ok(a.adx > 50 && a.plusDI > a.minusDI);
  const bb = bollinger(trend.map((b) => b.c))!;
  assert.ok(bb.upper > bb.mid && bb.mid > bb.lower && bb.percentB > 0.5);
  assert.equal(rangePosition(150, 100, 200), 0.5);
  assert.equal(rangePosition(100, 100, 100), null);
});

ok("decide v6: no structural stop below the close → 손절 거리 과대; far stop flagged too", () => {
  // Straight up for 260 sessions: no confirmed swing low (no pullback) → no stop candidate.
  const up = Array.from({ length: 260 }, (_, i) => {
    const c = 100 * 1.003 ** i;
    return bar(i, c, c * 1.002, c * 0.998, c, 1e7);
  });
  const m = computeMetrics(hist(up));
  assert.equal(m.position.code, "A");
  const ctx = { stage: null, stageLabel: "TEST", sectorStance: null, sectorName: null, currency: "USD" };
  const d = decide(m, ctx);
  assert.ok(d.flags.some((f) => f.id === "stopDistance"), JSON.stringify(d.flags.map((f) => f.id)));
  assert.notEqual(d.decision, "review");
  // A far stop: same metrics with a stop 30% below.
  const far = decide({ ...m, stop: m.close * 0.7, stopDistance: 1 / 0.7 - 1 }, ctx);
  const f = far.flags.find((x) => x.id === "stopDistance");
  assert.ok(f && f.detail.includes("참고 기준"));
  assert.ok(ASSUMED.maxStopDistance > 0 && ASSUMED.maxStopDistance < 1);
  // A near stop: no stopDistance flag.
  const near = decide({ ...m, stop: m.close * 0.95, stopDistance: 1 / 0.95 - 1 }, ctx);
  assert.ok(!near.flags.some((x) => x.id === "stopDistance"));
});

ok("decide v7: a thin median trading value changes neither the flags nor the decision", () => {
  const m = computeMetrics(hist(Array.from({ length: 260 }, (_, i) => bar(i, 100 + i * 0.1, 101 + i * 0.1, 99 + i * 0.1, 100 + i * 0.1, 1e7))));
  const ctx = { stage: null, stageLabel: "T", sectorStance: null, sectorName: null, currency: "KRW" };
  assert.deepEqual(decide({ ...m, tradingValue20: 1 }, ctx), decide({ ...m, tradingValue20: 1e13 }, ctx));
});

ok("decide v6: zero-volume unchanged closes → 거래 위험 (체결 없음 추정)", () => {
  const b = Array.from({ length: 260 }, (_, i) => {
    const c = 100 * (1 + 0.05 * Math.sin(i / 8)) * 1.001 ** i;
    return bar(i, c, c * 1.01, c * 0.99, c, 1e7);
  });
  const last = b[b.length - 1];
  b.push({ ...last, t: last.t + DAY, v: 0, o: last.c, h: last.c, l: last.c });
  const m = computeMetrics(hist(b));
  assert.equal(m.noTradeDays, 1);
  const d = decide(m, { stage: null, stageLabel: "T", sectorStance: null, sectorName: null, currency: "USD" });
  assert.ok(d.flags.some((f) => f.id === "tradingRisk" && f.detail.includes("체결 없음")));
});

ok("maTypeHistory / durationLabel on a type change", () => {
  const closes = [...Array.from({ length: 230 }, (_, i) => 100 + i * 0.1), 50];
  const h = maTypeHistory(closes, closes.map(() => ""));
  assert.equal(h.days, 1);
  assert.ok(h.prev != null);
  assert.ok(durationLabel(h).includes("전환 첫날"));
});

console.log(`chart checks passed (${passed})`);
