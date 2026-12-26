// Pure checks for the Kiwoom sync rules: numbers, codes, ticks, schedule, stale
// detection, fill deltas, alerts. `npx tsx scripts/check-broker.ts`
// (the DB flow against a fake Kiwoom server: scripts/e2e-broker.ts)

import { brokerAlerts } from "../src/lib/alerts/broker-alerts";
import {
  inSession,
  codeOf,
  dueSync, flowsDue,
  expectedSyncBy,
  fillDeltas,
  knum,
  kprice,
  kstInstant,
  krRoundDown,
  krTick,
  krTicksBelow,
  syncHealth,
} from "../src/lib/broker/rules";
import { DEFAULT_SETTINGS } from "../src/lib/portfolio-types";

let failed = 0;
const eq = (a: unknown, b: unknown, msg: string) => {
  const pass = JSON.stringify(a) === JSON.stringify(b);
  if (!pass) failed++;
  console.log(`${pass ? "✓" : "✗"} ${msg}${pass ? "" : `: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`}`);
};
const at = (ymd: string, hm: string) => {
  const [h, m] = hm.split(":").map(Number);
  return kstInstant(ymd, h * 60 + m);
};

// numbers and codes
eq(knum("000000000005000"), 5000, "knum zero-padded");
eq(knum("-00000000012"), -12, "knum negative");
eq(knum(""), null, "knum empty = null (미확인), not 0");
eq(kprice("-70500"), 70500, "kprice drops the direction sign");
eq(codeOf("A005930"), "005930", "codeOf A prefix");
eq(codeOf("005930_NX"), "005930", "codeOf NXT suffix");

// ticks (KRX 2023)
eq([krTick(1999), krTick(2000), krTick(49_950), krTick(50_000), krTick(199_900), krTick(200_000), krTick(500_000)], [1, 5, 50, 100, 100, 500, 1000], "krTick bands");
eq(krRoundDown(70_049), 70_000, "round down 70,049 → 70,000");
eq(krTicksBelow(50_000, 1), 49_950, "1 tick below 50,000 crosses into the 50원 band");

// schedule: 2026-12-21 is a Monday
const mon = "2026-12-21";
eq(dueSync(at(mon, "08:50"), { lastRunAt: null, lastCloseAt: null }), null, "before the open: nothing");
eq(dueSync(at(mon, "09:00"), { lastRunAt: null, lastCloseAt: null }), "intraday", "09:00: intraday");
eq(dueSync(at(mon, "09:05"), { lastRunAt: at(mon, "09:00"), lastCloseAt: null }, 10), null, "5 min after the last run, interval 10: wait");
eq(dueSync(at(mon, "09:10"), { lastRunAt: at(mon, "09:00"), lastCloseAt: null }, 10), "intraday", "10 min: intraday");
eq(dueSync(at(mon, "15:40"), { lastRunAt: at(mon, "15:25"), lastCloseAt: null }), null, "15:40 between close and the close sync: nothing");
eq(dueSync(at(mon, "15:46"), { lastRunAt: at(mon, "15:25"), lastCloseAt: null }), "close", "15:45: close sync");
eq(dueSync(at(mon, "17:00"), { lastRunAt: at(mon, "15:46"), lastCloseAt: at(mon, "15:46") }), null, "close sync done: nothing until 18:15");
eq(dueSync(at(mon, "18:20"), { lastRunAt: at(mon, "15:46"), lastCloseAt: at(mon, "15:46") }), "close", "18:15: second close sync (시간외 후)");
eq(dueSync(at("2026-12-26", "10:00"), { lastRunAt: null, lastCloseAt: null }), null, "Saturday: nothing");
eq(dueSync(at("2026-12-26", "10:00"), { lastRunAt: at(mon, "18:20"), lastCloseAt: null, requestedAt: at("2026-12-26", "09:59") }), "manual", "requested from the screen: manual, any day");

// stale detection
eq(expectedSyncBy(at(mon, "10:00"))?.toISOString(), at(mon, "09:30").toISOString(), "10:00 in session: a success after 09:30 expected");
eq(expectedSyncBy(at(mon, "09:10"))?.toISOString(), at("2026-12-18", "18:15").toISOString(), "09:10 Monday: last Friday's 18:15 close sync expected");
eq(expectedSyncBy(at("2026-12-27", "12:00"))?.toISOString(), at("2026-12-24", "18:15").toISOString(), "Sunday after Christmas (KRX holiday): Thursday's close sync");
eq(dueSync(at("2026-12-25", "10:00"), { lastRunAt: null, lastCloseAt: null }), null, "KRX holiday (성탄절): nothing due");
eq(inSession(at("2026-11-19", "16:00")), true, "수능일: session runs to 16:30");
eq(inSession(at("2026-11-19", "09:30")), false, "수능일: opens at 10:00");
eq(syncHealth({ lastOkAt: at(mon, "09:50"), lastRunAt: at(mon, "09:50"), lastRunOk: true, heartbeatAt: at(mon, "09:59") }, at(mon, "10:00")).status, "ok", "recent success: ok");
const stale = syncHealth({ lastOkAt: at(mon, "09:20"), lastRunAt: at(mon, "09:50"), lastRunOk: false, heartbeatAt: at(mon, "09:59") }, at(mon, "10:00"));
eq(stale.status, "stale", "no success for 40 min in session: stale");
eq(syncHealth({ lastOkAt: at(mon, "09:50"), lastRunAt: at(mon, "09:50"), lastRunOk: true, heartbeatAt: at(mon, "09:40") }, at(mon, "10:00")).status, "stale", "heartbeat 20 min old: stale (worker down)");
eq(syncHealth({ lastOkAt: null, lastRunAt: null, lastRunOk: null, heartbeatAt: null }, at(mon, "10:00")).status, "never", "never ran");

// foreign flows for the 강한종목 candidates: once after 18:20 on the trade date, bounded retries
const fd = (hm: string, p = {}) => flowsDue(at(mon, hm), { tradeDate: mon, pending: 5, runs: 0, lastRunAt: null, ...p });
eq([fd("18:19"), fd("18:20"), fd("18:20", { pending: 0 }), fd("18:20", { tradeDate: null })], [false, true, false, false], "flows: after 18:20 with candidates left");
eq([fd("18:40", { runs: 1, lastRunAt: at(mon, "18:20") }), fd("18:50", { runs: 1, lastRunAt: at(mon, "18:20") }), fd("23:00", { runs: 3, lastRunAt: at(mon, "19:20") })], [false, true, false], "flows: retry after 30 min, at most 3 runs");
eq(flowsDue(at("2026-12-22", "08:00"), { tradeDate: mon, pending: 5, runs: 0, lastRunAt: null }), true, "flows: caught up the next morning");

// fill deltas
const costs = DEFAULT_SETTINGS.costs.kr;
const fill = { orderNo: "1", tradeDate: mon, code: "005930", name: "삼성전자", side: "buy" as const, orderQty: 10, orderPrice: 100, filledQty: 10, avgPrice: 101, fee: null, tax: null, time: "09:01:00", status: "체결" };
const d0 = fillDeltas([fill], new Map(), costs);
eq([d0.deltas[0].qty, d0.deltas[0].price, d0.deltas[0].feeBasis], [10, 101, "추정"], "new order: full delta, fee estimated");
const d1 = fillDeltas([fill], new Map([[`${mon}:1`, { appliedQty: 10, appliedValue: 1010, appliedFees: 0.15 }]]), costs);
eq(d1.deltas.length, 0, "fully applied: no delta");
const d2 = fillDeltas([{ ...fill, filledQty: 5 }], new Map([[`${mon}:1`, { appliedQty: 10, appliedValue: 1010, appliedFees: 0 }]]), costs);
eq([d2.deltas.length, d2.anomalies.length], [0, 1], "cumulative quantity went down: reported, not applied");

// alerts
const alerts = brokerAlerts({ health: stale, issues: [{ kind: "noStop", severity: "high", code: "035720", name: "카카오", positionIds: ["p"], text: "..." }], lastFailure: { at: at(mon, "09:50"), error: "x", ok: false }, mode: "mock", date: mon });
eq(alerts.map((a) => a.kind), ["brokerSyncStale", "brokerReconcile", "brokerSyncFailed"], "alert kinds, high first");
eq(alerts[0].key, `brokerSyncStale:${at(mon, "09:30").toISOString()}`, "stale key is stable per expected time");

console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
