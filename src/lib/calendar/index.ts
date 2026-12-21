// Exchange calendar (KRX / NYSE) read from data/calendar/market-holidays.json.
// Pure module, safe in client components. The file is edited by hand or by
// `scripts/update-holidays.ts` (yearly); years outside its coverage fall back to
// "weekends only" and say so (`covered: false`).
//
// Used by: the header's session status, 장중 잠정 (provisional bar), the price
// cron's expected session, the decision-record / price-delay alerts, the
// derivatives expiry calendar, event windows (trading days) and the broker sync.

import file from "../../../data/calendar/market-holidays.json";
import type { CalMarket, HolidayEntry, SessionEntry } from "./rules";

export type { CalMarket } from "./rules";

type MarketFile = { tz: string; regular: { open: string; close: string }; holidays: HolidayEntry[]; sessions: SessionEntry[] };
const DATA = file as unknown as { updatedAt: string; coverage: { from: number; to: number }; kr: MarketFile; us: MarketFile };

const toMin = (hm: string) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));
const holidayMaps = {
  kr: new Map(DATA.kr.holidays.map((h) => [h.date, h])),
  us: new Map(DATA.us.holidays.map((h) => [h.date, h])),
};
const sessionMaps = {
  kr: new Map(DATA.kr.sessions.map((s) => [s.date, s])),
  us: new Map(DATA.us.sessions.map((s) => [s.date, s])),
};

export const CALENDAR_UPDATED_AT = DATA.updatedAt;
export const CALENDAR_COVERAGE = DATA.coverage;
export const MARKET_TZ: Record<CalMarket, string> = { kr: DATA.kr.tz, us: DATA.us.tz };

export const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const weekday = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay();
export const isWeekendDate = (d: string) => weekday(d) === 0 || weekday(d) === 6;

/** Is this date's year in the calendar file? (Otherwise only weekends are known.) */
export function isCovered(d: string): boolean {
  const y = Number(d.slice(0, 4));
  return y >= DATA.coverage.from && y <= DATA.coverage.to;
}

/** The holiday on this date, if any (weekends are not listed). */
export function holidayOf(m: CalMarket, d: string): HolidayEntry | null {
  return holidayMaps[m].get(d) ?? null;
}

export function isTradingDay(m: CalMarket, d: string): boolean {
  return !isWeekendDate(d) && !holidayMaps[m].has(d);
}

export type SessionHours = { open: number; close: number; special: SessionEntry | null };

/** Regular or special hours (minutes after local midnight) of a trading day; null when closed. */
export function sessionHours(m: CalMarket, d: string): SessionHours | null {
  if (!isTradingDay(m, d)) return null;
  const sp = sessionMaps[m].get(d) ?? null;
  const r = DATA[m].regular;
  return { open: toMin(sp?.open ?? r.open), close: toMin(sp?.close ?? r.close), special: sp };
}

export function prevTradingDay(m: CalMarket, d: string): string {
  let x = addDays(d, -1);
  while (!isTradingDay(m, x)) x = addDays(x, -1);
  return x;
}

export function nextTradingDay(m: CalMarket, d: string): string {
  let x = addDays(d, 1);
  while (!isTradingDay(m, x)) x = addDays(x, 1);
  return x;
}

/** On or before d. */
export function tradingDayOnOrBefore(m: CalMarket, d: string): string {
  return isTradingDay(m, d) ? d : prevTradingDay(m, d);
}

/** Trading days in (from, to]. */
export function tradingDaysBetween(m: CalMarket, from: string, to: string): number {
  let n = 0;
  for (let d = addDays(from, 1); d <= to; d = addDays(d, 1)) if (isTradingDay(m, d)) n++;
  return n;
}

/** Holidays (not weekends) from `from` for `days` calendar days. */
export function upcomingHolidays(m: CalMarket, from: string, days: number): HolidayEntry[] {
  const to = addDays(from, days);
  return DATA[m].holidays.filter((h) => h.date >= from && h.date <= to);
}

/** Special-hours sessions from `from` for `days` calendar days. */
export function upcomingSessions(m: CalMarket, from: string, days: number): SessionEntry[] {
  const to = addDays(from, days);
  return DATA[m].sessions.filter((s) => s.date >= from && s.date <= to);
}

// ------------------------------------------------------------------ clock

export function localParts(date: Date, tz: string) {
  const p = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? "";
  return { day: `${g("year")}-${g("month")}-${g("day")}`, minutes: Number(g("hour")) * 60 + Number(g("minute")) };
}

export type SessionState = "pre" | "open" | "closed" | "holiday";

export type SessionStatus = {
  market: CalMarket;
  day: string; // exchange-local date
  minutes: number; // exchange-local minutes after midnight
  state: SessionState;
  hours: SessionHours | null;
  /** Holiday name, or "주말". */
  holiday: string | null;
  covered: boolean;
};

export function sessionStatus(m: CalMarket, now = new Date()): SessionStatus {
  const { day, minutes } = localParts(now, MARKET_TZ[m]);
  const hours = sessionHours(m, day);
  const h = holidayOf(m, day);
  const state: SessionState = !hours ? "holiday" : minutes < hours.open ? "pre" : minutes < hours.close ? "open" : "closed";
  return { market: m, day, minutes, state, hours, holiday: hours ? null : (h?.name ?? "주말"), covered: isCovered(day) };
}

/** Is the regular session open at `now` (holidays, special hours and early closes applied)? */
export function isMarketOpen(m: CalMarket, now = new Date()): boolean {
  return sessionStatus(m, now).state === "open";
}

/**
 * The latest trading date whose close is final by `now`, counting the close as final
 * `bufferMin` minutes after that day's (possibly early) close.
 */
export function lastClosedSession(m: CalMarket, now = new Date(), bufferMin = 0): string {
  const s = sessionStatus(m, now);
  if (s.hours && s.minutes >= s.hours.close + bufferMin) return s.day;
  return prevTradingDay(m, s.day);
}

/** Exchange-local close instant (UTC Date) of a trading day; null when closed. */
export function closeInstant(m: CalMarket, d: string): Date | null {
  const h = sessionHours(m, d);
  if (!h) return null;
  // Find the UTC offset at that local time by probing (DST-safe for whole-hour offsets).
  const guess = new Date(Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)), 0, h.close));
  const lp = localParts(guess, MARKET_TZ[m]);
  const diff = (Date.parse(`${lp.day}T00:00:00Z`) - Date.parse(`${d}T00:00:00Z`)) / 60_000 + lp.minutes - h.close;
  return new Date(guess.getTime() - diff * 60_000);
}

/** Short Korean label for a day's special hours, e.g. "조기 폐장 13:00". */
export function specialLabel(m: CalMarket, d: string): string | null {
  const h = sessionHours(m, d);
  if (!h?.special) return null;
  const hm = (x: number) => `${String(Math.floor(x / 60)).padStart(2, "0")}:${String(x % 60).padStart(2, "0")}`;
  const r = DATA[m].regular;
  const parts: string[] = [];
  if (h.open !== toMin(r.open)) parts.push(`개장 ${hm(h.open)}`);
  if (h.close !== toMin(r.close)) parts.push(h.close < toMin(r.close) ? `조기 폐장 ${hm(h.close)}` : `마감 ${hm(h.close)}`);
  return parts.join(" · ") || null;
}
