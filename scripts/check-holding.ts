// Checks for stage 4: swing points and structure (ch05), structural stops and
// exit criteria (ch03, ch26, ch27), the 보유 판단 카드 (outside the book) and the
// alert events. Run: npx tsx scripts/check-holding.ts
import assert from "node:assert/strict";
import type { Bar } from "../src/lib/market-data";
import { swingPoints, trendStructure } from "../src/lib/swing";
import { DEFAULT_EXIT_PLAN, breakoutZone, evaluateExit, firstResistance, gapStats, normalizeExitPlan, stopCandidates } from "../src/lib/exits/rules";
import { conditionState, holdView, normalizeHoldCard, type HoldFacts } from "../src/lib/hold/rules";
import { holdingAlerts } from "../src/lib/alerts/holding-alerts";
import type { Position } from "../src/lib/portfolio-types";

let passed = 0;
const check = (name: string, fn: () => void) => {
  fn();
  passed++;
  console.log(`ok  ${name}`);
};

const DAY = 86400;
const T0 = Date.UTC(2026, 0, 5) / 1000; // a Monday; weekends ignored (synthetic sessions)
/** Bars from closes: high = c + 1, low = c − 1, open = previous close (no gap) unless given. */
const mk = (closes: number[], opens?: (number | null)[]): Bar[] =>
  closes.map((c, i) => ({ t: T0 + i * DAY, o: opens?.[i] ?? (i ? closes[i - 1] : c), h: c + 1, l: c - 1, c, v: 1000 }));

// ---------------------------------------------------------------- swings

check("swing high/low need N bars on both sides; right-edge points are candidates", () => {
  //           0   1   2   3   4   5   6   7   8   9
  const b = mk([10, 11, 12, 15, 12, 11, 10, 11, 12, 13]);
  const pts = swingPoints(b, 3);
  const hi = pts.find((p) => p.kind === "high");
  assert.equal(hi?.index, 3);
  assert.equal(hi?.price, 16);
  assert.equal(hi?.confirmed, true);
  assert.equal(hi?.confirmedAt, 6);
  const lo = pts.find((p) => p.kind === "low");
  assert.equal(lo?.index, 6);
  assert.equal(lo?.confirmed, true); // bars 7..9 all closed
  // The same series cut one bar earlier: bar 6 has only two right bars → candidate.
  const lo2 = swingPoints(b.slice(0, 9), 3).find((p) => p.kind === "low");
  assert.equal(lo2?.confirmed, false);
  assert.equal(lo2?.confirmedAt, null);
});

const zigzag = (legs: number[], step = 1) => {
  const out: number[] = [legs[0]];
  for (let i = 1; i < legs.length; i++) {
    const a = legs[i - 1];
    const b = legs[i];
    const s = Math.sign(b - a) * step;
    for (let x = a + s; s > 0 ? x <= b : x >= b; x += s) out.push(x);
  }
  return out;
};

check("structure: HH/HL = up, LH/LL = down, break of last higher low = weakening", () => {
  const up = mk(zigzag([100, 110, 104, 116, 109, 122, 118]));
  assert.equal(trendStructure(up, up.at(-1)!.c).state, "up");
  const down = mk(zigzag([130, 120, 126, 114, 121, 108, 112]));
  assert.equal(trendStructure(down, down.at(-1)!.c).state, "down");
  const weak = mk(zigzag([100, 110, 104, 116, 109, 122, 105]));
  const ts = trendStructure(weak, weak.at(-1)!.c);
  assert.equal(ts.state, "weakening");
  assert.match(ts.text, /하락 전환이 아님/);
  const few = mk([1, 2, 3, 4, 5]);
  assert.equal(trendStructure(few, 5).state, null);
});

check("slowing higher lows are flagged (ch05 stage ②)", () => {
  const b = mk(zigzag([100, 110, 100 + 0, 112, 106, 114, 108, 116, 113]));
  // lows: 99 → 105 → 107 (rises +6, +2) — slowing
  const ts = trendStructure(b, b.at(-1)!.c);
  assert.equal(ts.state, "up");
  assert.equal(ts.slowing, true);
});

// ---------------------------------------------------------------- stops

check("stop candidates: swing low first, SMA with buffer, ATR comparison only, all below the price", () => {
  const closes = zigzag([100, 120, 110, 130, 122, 140, 134]);
  while (closes.length < 70) closes.unshift(100);
  const b = mk(closes);
  const c = stopCandidates(b);
  assert.ok(c.length >= 3);
  assert.equal(c[0].id, "swingLow");
  assert.ok(c.every((x) => x.price < b.at(-1)!.c && x.distPct < 0));
  const atrC = c.find((x) => x.id === "atr");
  assert.equal(atrC?.comparisonOnly, true);
  assert.ok(c.filter((x) => x.id !== "atr").every((x) => !x.comparisonOnly));
  const s20 = c.find((x) => x.id === "sma20");
  if (s20) assert.match(s20.label, /완충/);
});

check("breakout zone: recent close above the prior 60-session closing high, still held", () => {
  const closes = Array.from({ length: 80 }, (_, i) => 100 + (i % 5)); // range 100..104
  closes.push(110, 111, 112);
  const z = breakoutZone(mk(closes));
  assert.ok(z);
  assert.equal(z.low, 104);
  // Back inside the range: no zone.
  assert.equal(breakoutZone(mk([...closes, 103])), null);
});

check("first resistance = nearer of last swing high and 52-week closing high", () => {
  const b = mk(zigzag([100, 130, 110, 120, 112]));
  const r = firstResistance(b, 112);
  assert.equal(r?.label, "직전 스윙 고점");
  assert.equal(r?.price, 121); // high = close + 1
  assert.equal(firstResistance(b, 135), null);
});

// ---------------------------------------------------------------- gaps

check("gap stats: max, upper 5%, worst down gap", () => {
  const closes = Array.from({ length: 100 }, () => 100);
  const opens: (number | null)[] = closes.map(() => 100);
  opens[50] = 90; // −10% gap
  opens[60] = 104; // +4%
  const g = gapStats(mk(closes, opens));
  assert.ok(g);
  assert.equal(g.n, 99);
  assert.ok(Math.abs(g.maxAbs - 0.1) < 1e-9);
  assert.ok(Math.abs(g.maxDown + 0.1) < 1e-9);
  assert.ok(g.pAbs <= g.maxAbs);
});

// ---------------------------------------------------------------- exits

const tz = "UTC";
const dateOf = (i: number) => new Date((T0 + i * DAY) * 1000).toISOString().slice(0, 10);

check("exit: close below the stop = 청산 기준 도달; never a sell signal wording", () => {
  const b = mk([...Array(30).fill(100), 95]);
  const x = evaluateExit(b, { entryDate: dateOf(10), entryPrice: 100, initialStop: 96, stop: 96, targets: [], plan: DEFAULT_EXIT_PLAN, tz, krx: true });
  assert.equal(x?.status, "reached");
  assert.ok(x!.reasons.every((r) => !/매도 신호/.test(r.text)));
  assert.ok(x!.fill == null || x!.fill.atP <= 96);
});

check("exit: intraday touch with close above = 재검토 (close basis), time review counts trading days", () => {
  const b = mk([...Array(30).fill(100)]);
  b[29] = { ...b[29], l: 95 };
  const x = evaluateExit(b, { entryDate: dateOf(9), entryPrice: 100, initialStop: 97, stop: 97, targets: [], plan: { trail: "none", reviewDays: 20, invalidation: "" }, tz, krx: true });
  assert.equal(x?.status, "review");
  assert.equal(x?.tradingDays, 20);
  assert.ok(x!.reasons.some((r) => r.kind === "touch"));
  assert.ok(x!.reasons.some((r) => r.kind === "time"));
});

check("exit: swing trail ratchets up with confirmed lows after entry and never lowers", () => {
  const closes = [...Array(10).fill(100), ...zigzag([100, 110, 105, 118, 112, 125, 121, 124])];
  const b = mk(closes);
  const x = evaluateExit(b, { entryDate: dateOf(9), entryPrice: 100, initialStop: 95, stop: 95, targets: [], plan: { trail: "swing", reviewDays: null, invalidation: "" }, tz, krx: false });
  assert.ok(x);
  const trail = x.series.map((s) => s.trail).filter((v): v is number => v != null);
  assert.ok(trail.length > 0);
  for (let i = 1; i < trail.length; i++) assert.ok(trail[i] >= trail[i - 1], "ratchet never lowers");
  assert.equal(x.exitLine, Math.max(95, trail.at(-1)!));
  assert.equal(x.status === "reached", false);
  // A later drop through the trail closes below it.
  const drop = mk([...closes, 108]);
  const y = evaluateExit(drop, { entryDate: dateOf(9), entryPrice: 100, initialStop: 95, stop: 95, targets: [], plan: { trail: "swing", reviewDays: null, invalidation: "" }, tz, krx: false });
  assert.equal(y?.status, "reached");
  assert.ok(y!.reasons.some((r) => r.kind === "trail"));
});

check("exit: SMA20 trail = close below the 20-day average; target zone is review", () => {
  const up = mk(Array.from({ length: 40 }, (_, i) => 100 + i));
  const x = evaluateExit(up, { entryDate: dateOf(20), entryPrice: 120, initialStop: 110, stop: 110, targets: [130], plan: { trail: "sma20", reviewDays: null, invalidation: "" }, tz, krx: false });
  assert.equal(x?.status, "review");
  assert.ok(x!.reasons.some((r) => r.kind === "target"));
  const fall = mk([...Array.from({ length: 40 }, (_, i) => 100 + i), 120]);
  const y = evaluateExit(fall, { entryDate: dateOf(20), entryPrice: 120, initialStop: 110, stop: 110, targets: [], plan: { trail: "sma20", reviewDays: null, invalidation: "" }, tz, krx: false });
  assert.equal(y?.status, "reached");
});

check("exit plan normalization", () => {
  assert.deepEqual(normalizeExitPlan(null), DEFAULT_EXIT_PLAN);
  assert.deepEqual(normalizeExitPlan({ trail: "swing", reviewDays: "20", invalidation: "x" }), { trail: "swing", reviewDays: 20, invalidation: "x" });
  assert.equal(normalizeExitPlan({ trail: "bogus", reviewDays: 0 }).trail, "none");
  assert.equal(normalizeExitPlan({ reviewDays: 0 }).reviewDays, null);
});

// ---------------------------------------------------------------- hold card

const facts: HoldFacts = {
  close: 180000,
  closeDate: "2026-12-18",
  sma60: 185000,
  sma200: 190000,
  slope60: -0.004,
  flatSlope: 0.001,
  positionCode: "F",
  positionLabel: "F유형: 20·60·200일선 모두 아래",
  swingLow: 175000,
  structure: "down",
};

check("hold conditions read chart facts: observed, not judged", () => {
  assert.equal(conditionState("below200", facts).met, true);
  assert.equal(conditionState("typeF", facts).met, true);
  assert.equal(conditionState("sma60Down", facts).met, true);
  assert.equal(conditionState("swingLowBreak", facts).met, false);
  assert.equal(conditionState("below200", { ...facts, sma200: null }).met, null);
});

check("hold view: next review = last review + cycle; due on/after it; exposure warnings", () => {
  const card = normalizeHoldCard({ reason: "장기 보유", breakIf: "200일선 아래가 이어지면", cycleDays: 30, conditions: ["below200", "typeF", "nope"], lastReviewed: "2026-11-15" })!;
  assert.deepEqual(card.conditions, ["below200", "typeF"]);
  const v = holdView({
    card,
    facts,
    entryDate: "2025-06-01",
    today: "2026-12-20",
    exposure: { value: 30e6, equity: 100e6, weightPct: 30, maxWeightPct: 20, accountInvested: 60e6, accountExposurePct: 60, budgetExposurePct: 50, budgetLabel: "코스피 방어", shareOfBudgetPct: 60 },
  });
  assert.equal(v.nextReview, "2026-12-15");
  assert.equal(v.reviewDue, true);
  assert.equal(v.metCount, 2);
  assert.ok(v.warnings.some((w) => w.includes("단일 종목 비중")));
  assert.ok(v.warnings.some((w) => w.includes("위험 예산 노출 상한")));
  const fresh = holdView({ card: { ...card, lastReviewed: "2026-12-10" }, facts, entryDate: "2025-06-01", today: "2026-12-20", exposure: null });
  assert.equal(fresh.reviewDue, false);
});

// ---------------------------------------------------------------- alerts

check("alerts: one function, stable keys, severity order, no sell wording", () => {
  const pos = (id: string, accountId: Position["accountId"]): Position => ({
    id,
    accountId,
    planId: null,
    symbol: "068270.KS",
    name: "셀트리온",
    market: "kr",
    currency: "KRW",
    strategy: "",
    entryDate: "2025-06-01",
    entryPrice: 170000,
    initialQty: 10,
    qty: 10,
    initialStop: 150000,
    plannedStop: null,
    stop: 150000,
    stopHistory: [],
    targets: [],
    entryFees: 0,
    entryReason: "",
    notes: "",
    status: "open",
    exitPlan: DEFAULT_EXIT_PLAN,
    holdCard: null,
    createdAt: "",
    updatedAt: "",
  });
  const b = mk([...Array(30).fill(160000), 149000]);
  const x1 = evaluateExit(b, { entryDate: dateOf(0), entryPrice: 170000, initialStop: 150000, stop: 150000, targets: [], plan: DEFAULT_EXIT_PLAN, tz, krx: true });
  const card = normalizeHoldCard({ reason: "r", breakIf: "b", cycleDays: 30, conditions: ["below200"], lastReviewed: "2026-11-01" })!;
  const hv = holdView({ card, facts, entryDate: "2025-06-01", today: "2026-12-20", exposure: null });
  const alerts = holdingAlerts(
    [
      { position: pos("a", "general-system"), exit: x1, hold: null },
      { position: pos("b", "general-long"), exit: null, hold: hv },
    ],
    "2026-12-20",
  );
  assert.deepEqual(
    alerts.map((a) => a.kind),
    ["exitReached", "holdConditionMet", "holdReviewDue"],
  );
  assert.equal(alerts[0].key, `exitReached:a:${x1!.closeDate}`);
  assert.ok(alerts.every((a) => !/매도 신호/.test(a.title + a.details.join(" "))));
  assert.ok(alerts[1].details.some((d) => d.startsWith("내 기준:")));
});

console.log(`\n${passed} checks passed`);
