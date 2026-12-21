// Checks for the KRX / NYSE holiday calendar (data/calendar/market-holidays.json,
// src/lib/calendar). Run: npx tsx scripts/check-calendar.ts
import assert from "node:assert/strict";
import {
  CALENDAR_COVERAGE,
  closeInstant,
  holidayOf,
  isCovered,
  isMarketOpen,
  isTradingDay,
  lastClosedSession,
  nextTradingDay,
  prevTradingDay,
  sessionHours,
  sessionStatus,
  specialLabel,
  tradingDaysBetween,
} from "../src/lib/calendar";
import { krxRuleHolidays, lunarToSolar, nyseRuleHolidays, ruleCalendar } from "../src/lib/calendar/rules";
import { expectedSessionDate } from "../src/lib/prices/ingest";
import { upcomingExpiries } from "../src/lib/derivatives";
import { weekdaysBetween } from "../src/lib/events/classify";
import { isProvisional } from "../src/lib/market-data";
import file from "../data/calendar/market-holidays.json";

let n = 0;
const ok = (msg: string) => {
  n++;
  console.log(`✓ ${msg}`);
};
const kst = (d: string, hm: string) => new Date(`${d}T${hm}:00+09:00`);
const et = (d: string, hm: string, off = "-05:00") => new Date(`${d}T${hm}:00${off}`);

// --- file shape and coverage
assert.ok(CALENDAR_COVERAGE.from <= 2025 && CALENDAR_COVERAGE.to >= 2027, "covers 2025–2027");
for (const m of ["kr", "us"] as const) {
  const f = (file as unknown as Record<string, { holidays: { date: string; source: string }[] }>)[m];
  const dates = f.holidays.map((h) => h.date);
  assert.equal(new Set(dates).size, dates.length, `${m}: no duplicate dates`);
  assert.deepEqual([...dates].sort(), dates, `${m}: sorted`);
  for (const h of f.holidays) {
    const wd = new Date(`${h.date}T00:00:00Z`).getUTCDay();
    assert.ok(wd !== 0 && wd !== 6, `${m}: ${h.date} is a weekday`);
  }
}
ok("file: sorted, unique, weekdays only, coverage 2025–2027+");

// --- rules: cross-checked against the python `holidays` (XKRX/NYSE) and exchange_calendars packages
assert.equal(lunarToSolar(2026, 1, 1), "2026-02-17");
assert.equal(lunarToSolar(2026, 8, 15), "2026-09-25");
assert.equal(lunarToSolar(2027, 4, 8), "2027-05-13");
ok("lunar conversion (dangi calendar): 설날 2026-02-17, 추석 2026-09-25, 부처님오신날 2027-05-13");
const kr = (y: number) => krxRuleHolidays(y).map((h) => h.date);
assert.deepEqual(kr(2026), [
  "2026-01-01", "2026-02-16", "2026-02-17", "2026-02-18", "2026-03-02", "2026-05-01", "2026-05-05", "2026-05-25",
  "2026-07-17", "2026-08-17", "2026-09-24", "2026-09-25", "2026-10-05", "2026-10-09", "2026-12-25", "2026-12-31",
]);
ok("KRX 2026 rules: 대체공휴일 3/2·5/25·8/17·10/5, 제헌절 7/17, 연말 휴장 12/31");
assert.ok(kr(2025).includes("2025-05-06") && !kr(2025).includes("2025-05-07"), "어린이날+부처님오신날 겹침: 대체 1일");
assert.ok(kr(2025).includes("2025-10-08"), "2025 추석 대체공휴일");
ok("KRX 2025: overlapping holidays give one substitute (5/6), 추석 대체 10/8");
assert.deepEqual(kr(2027).filter((d) => ["02-09", "05-03", "07-19", "12-27", "12-31"].includes(d.slice(5))), [
  "2027-02-09", "2027-05-03", "2027-07-19", "2027-12-27", "2027-12-31",
]);
assert.ok(kr(2028).includes("2028-10-05") && kr(2028).includes("2028-12-29") && !kr(2028).includes("2028-12-31"));
ok("KRX 2027/2028: 설날·노동절·제헌절·성탄절 대체, 추석+개천절 겹침 → 10/5, 12/31 일요일 → 연말 휴장 12/29");
const us = (y: number) => nyseRuleHolidays(y).map((h) => h.date);
assert.deepEqual(us(2026), [
  "2026-01-01", "2026-01-19", "2026-02-16", "2026-04-03", "2026-05-25", "2026-06-19", "2026-07-03", "2026-09-07", "2026-11-26", "2026-12-25",
]);
assert.ok(us(2027).includes("2027-12-24") && us(2027).includes("2027-06-18") && us(2027).includes("2027-07-05"));
assert.ok(!us(2027).some((d) => d === "2027-12-31"), "New Year 2028 on Saturday: not observed on Dec 31");
assert.deepEqual(ruleCalendar("us", 2026).sessions.map((s) => s.date), ["2026-11-27", "2026-12-24"]);
assert.deepEqual(ruleCalendar("us", 2028).sessions.map((s) => s.date), ["2028-07-03", "2028-11-24"]);
ok("NYSE rules: observed days, Good Friday, early closes (day after Thanksgiving, Dec 24, Jul 3)");

// --- file content: manual one-offs
assert.equal(holidayOf("kr", "2026-06-03")?.name, "지방선거일");
assert.equal(holidayOf("kr", "2025-01-27")?.source, "manual");
assert.equal(holidayOf("us", "2025-01-09")?.source, "manual");
assert.equal(holidayOf("kr", "2026-12-31")?.name, "연말 휴장일");
ok("manual entries kept: 지방선거일, 임시공휴일, NYSE day of mourning; 12/31 연말 휴장");

// --- queries
assert.equal(isTradingDay("kr", "2026-12-31"), false);
assert.equal(isTradingDay("us", "2026-12-31"), true);
assert.equal(prevTradingDay("kr", "2027-01-04"), "2026-12-30");
assert.equal(nextTradingDay("kr", "2026-09-23"), "2026-09-28");
assert.equal(tradingDaysBetween("kr", "2026-09-23", "2026-09-30"), 3); // 28, 29, 30
assert.equal(weekdaysBetween("2026-09-23", "2026-09-30", "kr"), 3);
assert.equal(weekdaysBetween("2026-09-23", "2026-09-30"), 5, "no market: weekdays");
ok("prev/next trading day, trading days between (추석 연휴 2026)");

assert.deepEqual(sessionHours("kr", "2026-11-19"), { open: 600, close: 990, special: sessionHours("kr", "2026-11-19")!.special });
assert.equal(specialLabel("kr", "2026-11-19"), "개장 10:00 · 마감 16:30");
assert.equal(specialLabel("kr", "2027-01-04"), "개장 10:00");
assert.equal(specialLabel("us", "2026-11-27"), "조기 폐장 13:00");
ok("special hours: 수능일, 새해 첫 거래일, NYSE early close");

// --- session state
assert.equal(sessionStatus("kr", kst("2026-12-31", "10:00")).state, "holiday");
assert.equal(sessionStatus("kr", kst("2026-12-31", "10:00")).holiday, "연말 휴장일");
assert.equal(sessionStatus("kr", kst("2027-01-04", "09:30")).state, "pre", "first trading day opens 10:00");
assert.equal(isMarketOpen("kr", kst("2027-01-04", "10:30")), true);
assert.equal(isMarketOpen("us", et("2026-11-27", "13:30")), false, "after the early close");
assert.equal(isMarketOpen("us", et("2026-11-27", "12:30")), true);
assert.equal(isMarketOpen("kr", kst("2026-11-19", "16:00")), true, "수능일 16:00 still open");
assert.equal(isMarketOpen("kr", kst("2026-09-25", "10:00")), false, "추석");
ok("session status: holiday names, late opens, early closes");

// --- price cron: expected bar
assert.equal(expectedSessionDate("kr", kst("2026-12-31", "17:00")), "2026-12-30", "연말 휴장: the 30th is the last bar");
assert.equal(expectedSessionDate("kr", kst("2027-01-04", "09:00")), "2026-12-30");
assert.equal(expectedSessionDate("kr", kst("2026-09-28", "08:00")), "2026-09-23", "추석 연휴 뒤 첫 거래일 개장 전");
assert.equal(expectedSessionDate("kr", kst("2026-11-19", "15:45")), "2026-11-18", "수능일: close 16:30 + buffer not reached");
assert.equal(expectedSessionDate("kr", kst("2026-11-19", "16:45")), "2026-11-19");
assert.equal(expectedSessionDate("us", et("2026-11-27", "13:15")), "2026-11-27", "early close 13:00 + 10 min");
assert.equal(expectedSessionDate("us", et("2026-11-26", "18:00")), "2026-11-25", "Thanksgiving: no bar");
assert.equal(lastClosedSession("us", et("2025-01-09", "18:00")), "2025-01-08", "day of mourning (manual)");
ok("expected session for the price cron: holidays, 수능 hours, early closes");

// --- provisional bar
const bar = (d: string) => ({ t: Date.parse(`${d}T00:00:00Z`) / 1000 + 6 * 3600, o: 1, h: 1, l: 1, c: 1, v: 1 });
assert.equal(isProvisional("AAPL", [bar("2026-11-27")], et("2026-11-27", "14:00")), false, "after the early close the bar is final");
assert.equal(isProvisional("AAPL", [bar("2026-11-27")], et("2026-11-27", "11:00")), true);
assert.equal(isProvisional("005930.KS", [{ ...bar("2026-11-19"), t: Date.parse("2026-11-19T06:00:00Z") / 1000 }], kst("2026-11-19", "16:00")), true, "수능일 16:00: still 장중 잠정");
ok("장중 잠정: early close ends it, 수능일 extends it");

// --- expiries: lunar holidays applied
const ex = upcomingExpiries("2026-09-20", 14);
assert.ok(!ex.some((e) => e.date === "2026-09-24" || e.date === "2026-09-25"), "no expiry on 추석");
assert.ok(ex.some((e) => e.date === "2026-09-23" && e.kind === "weeklyThu"), "Thursday weekly moved to Wed 9/23");
const dec = upcomingExpiries("2026-12-28", 5);
assert.ok(!dec.some((e) => e.date === "2026-12-31"), "no expiry on 연말 휴장");
ok("expiry calendar: 추석·연말 휴장 move to the previous trading day");

// --- coverage fallback
assert.equal(isCovered("2030-01-02"), false);
assert.equal(isTradingDay("kr", "2030-01-02"), true, "outside coverage: weekdays");
ok("outside coverage: weekends only");

// closeInstant sanity (DST)
assert.equal(closeInstant("us", "2026-07-02")?.toISOString(), "2026-07-02T20:00:00.000Z");
assert.equal(closeInstant("us", "2026-12-24")?.toISOString(), "2026-12-24T18:00:00.000Z");
assert.equal(closeInstant("kr", "2026-12-30")?.toISOString(), "2026-12-30T06:30:00.000Z");
ok("close instants (DST-aware)");

console.log(`\nall passed (${n})`);
