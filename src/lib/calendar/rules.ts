// Rule-based KRX / NYSE holiday generator, used by `scripts/update-holidays.ts`
// to (re)write `data/calendar/market-holidays.json` once a year. The app never
// calls this at runtime: it reads the file (src/lib/calendar/index.ts), so a
// closure the rules cannot know (임시공휴일, 선거일, 국가 애도일, 수능 시간 변경)
// is added to the file by hand as a "manual" entry and survives regeneration.
//
// KRX rules (as of 2026): 1/1, 설날·추석 (lunar, 3 days), 3/1, 5/1 (노동절; KRX
// closes), 5/5, 부처님오신날 (lunar 4/8), 6/6, 7/17 (제헌절, public holiday again
// from 2026), 8/15, 10/3, 10/9, 12/25, and the year-end closure on the last
// weekday of the year. 대체공휴일: 설날·추석 when a day falls on Sunday or
// overlaps another holiday; 어린이날 on Sat/Sun/overlap; 3/1·8/15·10/3·10/9·
// 부처님오신날·성탄절 (from 2023), 제헌절·노동절 (from 2026) on Sat/Sun/overlap.
// The first trading day of the year opens at 10:00 (개장식).
//
// NYSE rules: New Year (Sun → Mon; Sat → not observed), MLK (3rd Mon Jan),
// Washington's Birthday (3rd Mon Feb), Good Friday, Memorial Day (last Mon May),
// Juneteenth (from 2022), Independence Day, Labor Day (1st Mon Sep), Thanksgiving
// (4th Thu Nov), Christmas; Sat → Fri, Sun → Mon. Early close 13:00 ET on the
// day after Thanksgiving, Dec 24 and Jul 3 when those are regular weekdays.

export type CalMarket = "kr" | "us";
export type CalSource = "rule" | "manual";
export type HolidayEntry = { date: string; name: string; source: CalSource };
/** A trading day with non-regular hours ("HH:MM", exchange local time). */
export type SessionEntry = { date: string; open: string; close: string; name: string; source: CalSource };

const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
export const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export const weekdayOf = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay(); // 0 = Sun
const isWeekend = (d: string) => weekdayOf(d) === 0 || weekdayOf(d) === 6;

/** n-th weekday (0=Sun..6=Sat) of a month; n = -1 for the last. */
function nthWeekday(y: number, m: number, wd: number, n: number): string {
  if (n > 0) {
    const first = weekdayOf(iso(y, m, 1));
    return iso(y, m, 1 + ((wd - first + 7) % 7) + (n - 1) * 7);
  }
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const last = weekdayOf(iso(y, m, lastDay));
  return iso(y, m, lastDay - ((last - wd + 7) % 7));
}

/** Easter Sunday (Anonymous Gregorian algorithm). */
function easter(y: number): string {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return iso(y, month, day);
}

const dangi = new Intl.DateTimeFormat("en-US-u-ca-dangi", { year: "numeric", month: "numeric", day: "numeric", timeZone: "UTC" });
/** Gregorian date of a Korean lunar (dangi) month/day falling in Gregorian year y (non-leap month). */
export function lunarToSolar(y: number, lm: number, ld: number): string {
  for (let d = iso(y, 1, 1); d <= iso(y, 12, 31); d = addDays(d, 1)) {
    const p = dangi.formatToParts(new Date(`${d}T12:00:00Z`));
    const month = p.find((x) => x.type === "month")?.value;
    const day = p.find((x) => x.type === "day")?.value;
    if (month === String(lm) && day === String(ld)) return d;
  }
  throw new Error(`lunar ${lm}/${ld} not found in ${y}`);
}

// ------------------------------------------------------------------ KRX

export function krxRuleHolidays(y: number): HolidayEntry[] {
  const out = new Map<string, string[]>();
  const add = (d: string, name: string) => out.set(d, [...(out.get(d) ?? []), name]);
  const seollal = lunarToSolar(y, 1, 1);
  const chuseok = lunarToSolar(y, 8, 15);
  const buddha = lunarToSolar(y, 4, 8);
  const seollalDays = [addDays(seollal, -1), seollal, addDays(seollal, 1)];
  const chuseokDays = [addDays(chuseok, -1), chuseok, addDays(chuseok, 1)];
  add(iso(y, 1, 1), "신정");
  seollalDays.forEach((d, i) => add(d, ["설날 전날", "설날", "설날 다음날"][i]));
  add(iso(y, 3, 1), "삼일절");
  add(iso(y, 5, 1), y >= 2026 ? "노동절" : "근로자의날");
  add(iso(y, 5, 5), "어린이날");
  add(buddha, "부처님오신날");
  add(iso(y, 6, 6), "현충일");
  if (y >= 2026) add(iso(y, 7, 17), "제헌절");
  add(iso(y, 8, 15), "광복절");
  chuseokDays.forEach((d, i) => add(d, ["추석 전날", "추석", "추석 다음날"][i]));
  add(iso(y, 10, 3), "개천절");
  add(iso(y, 10, 9), "한글날");
  add(iso(y, 12, 25), "성탄절");

  // 대체공휴일
  const base = new Map(out);
  const taken = new Set(base.keys());
  const overlaps = (d: string) => (base.get(d)?.length ?? 0) > 1;
  const nextFree = (from: string) => {
    let d = addDays(from, 1);
    while (isWeekend(d) || taken.has(d)) d = addDays(d, 1);
    taken.add(d);
    return d;
  };
  // One substitute per date: two holidays on the same day (e.g. 어린이날 + 부처님오신날) give one.
  const substituted = new Set<string>();
  const block = (days: string[], name: string) => {
    const hit = days.filter((d) => weekdayOf(d) === 0 || overlaps(d));
    if (!hit.length) return;
    add(nextFree(days[2]), `${name} 대체공휴일`);
    hit.forEach((d) => substituted.add(d));
  };
  block(seollalDays, "설날");
  block(chuseokDays, "추석");
  const single = (d: string, name: string, since: number) => {
    if (y < since) return;
    if (substituted.has(d) || !(isWeekend(d) || overlaps(d))) return;
    add(nextFree(d), `${name} 대체공휴일`);
    substituted.add(d);
  };
  single(iso(y, 5, 5), "어린이날", 2014);
  single(iso(y, 3, 1), "삼일절", 2021);
  single(iso(y, 8, 15), "광복절", 2021);
  single(iso(y, 10, 3), "개천절", 2021);
  single(iso(y, 10, 9), "한글날", 2021);
  single(buddha, "부처님오신날", 2023);
  single(iso(y, 12, 25), "성탄절", 2023);
  single(iso(y, 7, 17), "제헌절", 2026);
  single(iso(y, 5, 1), "노동절", 2026);

  // Year-end closure: last weekday of the year (if not already a holiday).
  let ye = iso(y, 12, 31);
  while (isWeekend(ye)) ye = addDays(ye, -1);
  add(ye, "연말 휴장일");

  return Array.from(out, ([date, names]) => ({ date, name: [...new Set(names)].join("·"), source: "rule" as const }))
    .filter((h) => !isWeekend(h.date))
    .sort((a, b) => a.date.localeCompare(b.date));
}

/** First trading day of the year opens at 10:00 (KRX 개장식). */
export function krxRuleSessions(y: number, closed: Set<string>): SessionEntry[] {
  let d = iso(y, 1, 1);
  while (isWeekend(d) || closed.has(d)) d = addDays(d, 1);
  return [{ date: d, open: "10:00", close: "15:30", name: "새해 첫 거래일 (개장 1시간 지연)", source: "rule" }];
}

// ------------------------------------------------------------------ NYSE

export function nyseRuleHolidays(y: number): HolidayEntry[] {
  const out: HolidayEntry[] = [];
  const observed = (d: string) => (weekdayOf(d) === 6 ? addDays(d, -1) : weekdayOf(d) === 0 ? addDays(d, 1) : d);
  const add = (d: string, name: string) => out.push({ date: d, name, source: "rule" });
  const ny = iso(y, 1, 1);
  if (weekdayOf(ny) !== 6) add(observed(ny), "New Year's Day");
  add(nthWeekday(y, 1, 1, 3), "Martin Luther King Jr. Day");
  add(nthWeekday(y, 2, 1, 3), "Washington's Birthday");
  add(addDays(easter(y), -2), "Good Friday");
  add(nthWeekday(y, 5, 1, -1), "Memorial Day");
  if (y >= 2022) add(observed(iso(y, 6, 19)), "Juneteenth");
  add(observed(iso(y, 7, 4)), "Independence Day");
  add(nthWeekday(y, 9, 1, 1), "Labor Day");
  add(nthWeekday(y, 11, 4, 4), "Thanksgiving Day");
  add(observed(iso(y, 12, 25)), "Christmas Day");
  // New Year of y+1 on a Saturday is not observed on Dec 31 (NYSE rule 7.2).
  return out.filter((h) => h.date.startsWith(String(y))).sort((a, b) => a.date.localeCompare(b.date));
}

export function nyseRuleSessions(y: number, closed: Set<string>): SessionEntry[] {
  const out: SessionEntry[] = [];
  const early = (d: string, name: string) => {
    if (!isWeekend(d) && !closed.has(d)) out.push({ date: d, open: "09:30", close: "13:00", name, source: "rule" });
  };
  const jul3 = iso(y, 7, 3);
  if (weekdayOf(jul3) >= 1 && weekdayOf(jul3) <= 4) early(jul3, "Independence Day eve (early close)");
  early(addDays(nthWeekday(y, 11, 4, 4), 1), "Day after Thanksgiving (early close)");
  const dec24 = iso(y, 12, 24);
  if (weekdayOf(dec24) >= 1 && weekdayOf(dec24) <= 4) early(dec24, "Christmas Eve (early close)");
  return out;
}

export function ruleCalendar(market: CalMarket, y: number): { holidays: HolidayEntry[]; sessions: SessionEntry[] } {
  const holidays = market === "kr" ? krxRuleHolidays(y) : nyseRuleHolidays(y);
  const closed = new Set(holidays.map((h) => h.date));
  return { holidays, sessions: market === "kr" ? krxRuleSessions(y, closed) : nyseRuleSessions(y, closed) };
}
