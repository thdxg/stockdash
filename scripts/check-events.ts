// Checks for the events layer (src/lib/events/classify.ts, zip.ts) and how the
// chart layer reads it (decide(): `event` flag, trading-risk exclusions).
// Run: npx tsx scripts/check-events.ts
import assert from "node:assert/strict";
import { deflateRawSync } from "node:zlib";
import {
  classifyDartTitle,
  classifyNoteTitle,
  isPreferred,
  krxRiskTags,
  nearEvents,
  upcomingEvents,
  weekdaysBetween,
} from "../src/lib/events/classify";
import { parseCorpCodes, unzipFirst } from "../src/lib/events/zip";
import type { StockEvent } from "../src/lib/events/types";
import { decide, percentileOf, type EventContext, type Metrics } from "../src/lib/analysis";
import { classifyMaPosition } from "../src/lib/ma-position";

// ---------------------------------------------------------------- DART titles
const cases: [string, string][] = [
  ["주요사항보고서(유상증자결정)", "rightsOffering"],
  ["[기재정정]주요사항보고서(전환사채권발행결정)", "cbbw"],
  ["주요사항보고서(신주인수권부사채권발행결정)", "cbbw"],
  ["최대주주변경", "controlChange"],
  ["최대주주 변경을 수반하는 주식양수도 계약 체결", "controlChange"],
  ["연결재무제표기준영업(잠정)실적(공정공시)", "earnings"],
  ["매출액또는손익구조30%(대규모법인은15%)이상변동", "earnings"],
  ["주식등의대량보유상황보고서(일반)", "other"],
  ["최대주주등소유주식담보제공", "pledge"],
  ["관리종목지정", "marketAction"],
  ["주권매매거래정지", "marketAction"],
  ["임원ㆍ주요주주특정증권등소유상황보고서", "other"],
  ["분기보고서 (2026.09)", "other"],
];
for (const [t, k] of cases) assert.equal(classifyDartTitle(t), k, t);
assert.equal(classifyNoteTitle("Paychex·KB Home 실적"), "earnings");
assert.equal(classifyNoteTitle("American Tower 배당 기준일"), "other");
assert.equal(classifyNoteTitle("Q4 earnings call"), "earnings");

// ---------------------------------------------------------------- trading-day window
assert.equal(weekdaysBetween("2026-12-18", "2026-12-21"), 1); // Fri → Mon
assert.equal(weekdaysBetween("2026-12-18", "2026-12-23"), 3);
const closes = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18"]; // Mon–Fri
const ev = (date: string, kind: StockEvent["kind"] = "earnings"): StockEvent => ({
  date,
  kind,
  title: kind,
  source: "dart",
  scheduled: false,
});
const near = nearEvents(
  [
    ev("2026-12-18"), // filed on the last close day: no close after it yet → 0
    ev("2026-12-16"), // 2 closes after (17, 18) < 3 → near
    ev("2026-12-15"), // 3 closes after → out
    ev("2026-12-23"), // 3 weekdays ahead → near
    ev("2026-12-24"), // 4 ahead → out
    ev("2026-12-17", "other"), // not major → ignored
  ],
  closes,
  3,
);
assert.deepEqual(
  near.map((e) => [e.date, e.offset]),
  [
    ["2026-12-16", -2],
    ["2026-12-18", 0],
    ["2026-12-23", 3],
  ],
);
assert.deepEqual(upcomingEvents([ev("2026-12-24"), ev("2027-01-20")], "2026-12-18", 10).map((e) => e.offset), [4]);

// ---------------------------------------------------------------- KRX risk groups
assert.equal(isPreferred("005930.KS"), false);
assert.equal(isPreferred("005935.KS"), true);
assert.equal(isPreferred("00088K.KS"), true);
const tags = krxRiskTags("068270.KS", {
  halted: false,
  haltedSource: "t",
  managed: null,
  managedSource: "t",
  alert: null,
  alertSource: "소스 없음",
  confirmedBars: 150,
  minBars: 200,
});
const st = Object.fromEntries(tags.map((t) => [t.id, t.state]));
assert.deepEqual(st, { halted: "no", managed: "unknown", alert: "unknown", preferred: "no", newListing: "yes" });

// ---------------------------------------------------------------- zip + corp codes
const xml =
  '<?xml version="1.0" encoding="UTF-8"?><result>' +
  "<list><corp_code>00413046</corp_code><corp_name>셀트리온</corp_name><stock_code>068270</stock_code><modify_date>20260101</modify_date></list>" +
  "<list><corp_code>00999999</corp_code><corp_name>비상장</corp_name><stock_code> </stock_code><modify_date>20260101</modify_date></list>" +
  "</result>";
function zipOf(name: string, data: Buffer): Buffer {
  const comp = deflateRawSync(data);
  const n = Buffer.from(name);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(comp.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(n.length, 26);
  const cd = Buffer.alloc(46);
  cd.writeUInt32LE(0x02014b50, 0);
  cd.writeUInt16LE(8, 10);
  cd.writeUInt32LE(comp.length, 20);
  cd.writeUInt32LE(data.length, 24);
  cd.writeUInt16LE(n.length, 28);
  cd.writeUInt32LE(0, 42);
  const cdOffset = local.length + n.length + comp.length;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(cd.length + n.length, 12);
  end.writeUInt32LE(cdOffset, 16);
  return Buffer.concat([local, n, comp, cd, n, end]);
}
const unzipped = unzipFirst(zipOf("CORPCODE.xml", Buffer.from(xml))).toString("utf8");
assert.equal(unzipped, xml);
assert.deepEqual(parseCorpCodes(unzipped), { "068270": "00413046" });

// ---------------------------------------------------------------- chart layer reads events
const pos = classifyMaPosition(Array.from({ length: 260 }, (_, i) => 50 + i * 0.25));
assert.equal(pos.code, "A");
const empty = { excess: null, ratio: null };
const m = {
  close: 110,
  position: pos,
  swingLow: 100,
  pullback: null,
  stop: 100, // v6: the structural stop decide() uses (10% below the close)
  stopDistance: 0.1,
  noTradeDays: 0,
  high52: 140,
  dist20: 0.05,
  slope20: 0.01,
  slope60: 0.01,
  slope200: 0.01,
  smaCrosses20: 0,
  failedBreakouts: 0,
  fromHigh: -0.2,
  lowerThirdCloses: 0,
  tradingValue20: 1e12,
  rs: { 5: empty, 20: empty, 60: { excess: 0.05, ratio: 0.05 }, 120: empty, 252: empty },
} as unknown as Metrics;
const ctx = { stage: "active" as const, stageLabel: "코스피 200", sectorStance: "Neutral" as const, sectorName: "바이오", currency: "KRW" };
const evc = (x: Partial<EventContext>): EventContext => ({
  coverage: "checked",
  near: [],
  halted: false,
  managed: false,
  alert: null,
  ...x,
});

// No event layer at all → review, eventCheck null.
assert.equal(decide(m, ctx).decision, "review");
assert.equal(decide(m, ctx).eventCheck, null);
// Checked, nothing near → review without the "미확인" note.
const ok = decide(m, { ...ctx, events: evc({}) });
assert.equal(ok.decision, "review");
assert.ok(!ok.summary.includes("미확인"));
// Unknown coverage → still review (no fabricated reason), but never shown as passed.
const unk = decide(m, { ...ctx, events: evc({ coverage: "unknown" }) });
assert.equal(unk.decision, "review");
assert.equal(unk.eventCheck, "unknown");
assert.ok(unk.summary.includes("공시 미확인"));
// Earnings within the window → wait with the `event` flag and its 재검토 조건.
const w = decide(m, { ...ctx, events: evc({ near: [{ ...ev("2026-12-22"), offset: 2 }] }) });
assert.equal(w.decision, "wait");
assert.deepEqual(w.flags.map((f) => f.id), ["event"]);
assert.deepEqual(w.recheck, ["이벤트 이후 종가 확인"]);
// 투자경고 → wait (tradingRisk); 거래정지 / 관리종목 / 투자위험 → exclude.
assert.deepEqual(decide(m, { ...ctx, events: evc({ alert: "warning" }) }).flags.map((f) => f.id), ["tradingRisk"]);
for (const x of [{ halted: true }, { managed: true }, { alert: "risk" as const }]) {
  const d = decide(m, { ...ctx, events: evc(x) });
  assert.equal(d.decision, "exclude", JSON.stringify(x));
}
// Unknown halt/managed status does not exclude (no fabricated reason) — it stays 미확인.
assert.equal(decide(m, { ...ctx, events: evc({ halted: null, managed: null }) }).decision, "review");

// ATR percentile
assert.equal(percentileOf(5, [1, 2, 3, 4, 5]), 100);
assert.equal(percentileOf(1, [1, 2, 3, 4, 5]), 0);
assert.equal(percentileOf(3, [1]), null);

console.log("check-events: ok");
