// Yearly refresh of the KRX / NYSE holiday calendar (data/calendar/market-holidays.json).
//
//   npx tsx scripts/update-holidays.ts            # years: (this year − 2) … (this year + 1)
//   npx tsx scripts/update-holidays.ts 2028       # … up to 2028
//   npx tsx scripts/update-holidays.ts 2024 2028  # explicit range
//   npx tsx scripts/update-holidays.ts --check    # compare the file with the rules, write nothing
//
// Rule entries (source "rule") are regenerated from src/lib/calendar/rules.ts.
// Manual entries (source "manual": 임시공휴일, 선거일, 임시 휴장, 수능일 시간 변경…)
// are kept as they are, and a date listed in `exclude` removes a rule holiday that
// the exchange did not observe. Run it every December after KRX/NYSE publish the
// next year's calendar, then add that year's one-off closures by hand (see the
// checklist printed at the end) and commit the file.

import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { ruleCalendar, type CalMarket, type HolidayEntry, type SessionEntry } from "../src/lib/calendar/rules";

const FILE = path.join(process.cwd(), process.env.MARKET_CALENDAR_FILE ?? "data/calendar/market-holidays.json");

type MarketFile = { tz: string; regular: { open: string; close: string }; holidays: HolidayEntry[]; sessions: SessionEntry[]; exclude: string[] };
type CalendarFile = { note: string; updatedAt: string; coverage: { from: number; to: number }; kr: MarketFile; us: MarketFile };

const args = process.argv.slice(2);
const check = args.includes("--check");
const years = args.filter((a) => /^\d{4}$/.test(a)).map(Number);

let existing: CalendarFile | null = null;
try {
  existing = JSON.parse(readFileSync(FILE, "utf8")) as CalendarFile;
} catch {
  existing = null;
}
const thisYear = new Date().getFullYear();
const from = years.length === 2 ? years[0] : (existing?.coverage.from ?? thisYear - 2);
const to = years.length === 2 ? years[1] : years.length === 1 ? years[0] : Math.max(existing?.coverage.to ?? 0, thisYear + 1);

const DEFAULTS: Record<CalMarket, Pick<MarketFile, "tz" | "regular">> = {
  kr: { tz: "Asia/Seoul", regular: { open: "09:00", close: "15:30" } },
  us: { tz: "America/New_York", regular: { open: "09:30", close: "16:00" } },
};

function build(m: CalMarket): MarketFile {
  const prev = existing?.[m];
  const manualH = (prev?.holidays ?? []).filter((h) => h.source === "manual");
  const manualS = (prev?.sessions ?? []).filter((s) => s.source === "manual");
  const exclude = prev?.exclude ?? [];
  const holidays = new Map<string, HolidayEntry>();
  const sessions = new Map<string, SessionEntry>();
  for (let y = from; y <= to; y++) {
    // Manual closures first so rule sessions (KRX first trading day) skip them.
    const rc = ruleCalendar(m, y);
    for (const h of rc.holidays) if (!exclude.includes(h.date)) holidays.set(h.date, h);
    for (const h of manualH) if (h.date.startsWith(String(y))) holidays.set(h.date, h);
    const closed = new Set(holidays.keys());
    const rs = ruleCalendar(m, y).sessions.filter((s) => !closed.has(s.date));
    // Recompute the KRX first trading day with manual closures applied.
    if (m === "kr") {
      let d = `${y}-01-01`;
      const wd = (x: string) => new Date(`${x}T00:00:00Z`).getUTCDay();
      while (wd(d) === 0 || wd(d) === 6 || closed.has(d)) d = new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
      rs.splice(0, rs.length, { ...rc.sessions[0], date: d });
    }
    for (const s of rs) sessions.set(s.date, s);
    for (const s of manualS) if (s.date.startsWith(String(y))) sessions.set(s.date, s);
  }
  // Manual entries outside the range are kept too.
  for (const h of manualH) if (!holidays.has(h.date)) holidays.set(h.date, h);
  for (const s of manualS) if (!sessions.has(s.date)) sessions.set(s.date, s);
  const sort = <T extends { date: string }>(xs: Iterable<T>) => [...xs].sort((a, b) => a.date.localeCompare(b.date));
  return { ...DEFAULTS[m], ...(prev ? { tz: prev.tz, regular: prev.regular } : {}), holidays: sort(holidays.values()), sessions: sort(sessions.values()), exclude };
}

const next: CalendarFile = {
  note:
    "KRX·NYSE 휴장일과 비정규 시간 거래일. source 'rule' = scripts/update-holidays.ts가 규칙으로 생성(재실행 시 덮어씀), 'manual' = 손으로 추가한 임시공휴일·선거일·임시 휴장·수능일 시간 변경(재실행해도 유지). exclude = 규칙이 만든 날 중 실제로 열린 날. 범위(coverage) 밖 연도는 주말만 휴장으로 추정한다. 매년 12월 거래소 공지와 대조할 것.",
  updatedAt: new Date().toISOString().slice(0, 10),
  coverage: { from, to },
  kr: build("kr"),
  us: build("us"),
};

const key = (h: { date: string }) => h.date;
let diffs = 0;
for (const m of ["kr", "us"] as const) {
  const before = new Set((existing?.[m].holidays ?? []).map(key));
  const after = new Set(next[m].holidays.map(key));
  const added = [...after].filter((d) => !before.has(d));
  const removed = [...before].filter((d) => !after.has(d));
  diffs += added.length + removed.length;
  console.log(`${m.toUpperCase()}: ${next[m].holidays.length} holidays, ${next[m].sessions.length} special sessions (${from}–${to})`);
  if (added.length) console.log(`  + ${added.join(", ")}`);
  if (removed.length) console.log(`  − ${removed.join(", ")}`);
}

if (check) {
  console.log(diffs ? `차이 ${diffs}건 (쓰지 않음)` : "파일과 규칙이 일치합니다.");
  process.exit(diffs && existing ? 1 : 0);
}
writeFileSync(FILE, JSON.stringify(next, null, 2) + "\n");
console.log(`wrote ${path.relative(process.cwd(), FILE)}`);
console.log(`
확인할 것 (규칙으로 알 수 없는 날, source "manual"로 직접 추가):
  KRX  · 임시공휴일·선거일(대선·총선·지방선거) · 임시 휴장 · 수능일(개장 10:00, 마감 16:30)
       · 공지: KRX 정보데이터시스템/KIND '휴장일' 공지 (open.krx.co.kr 휴장일 조회)
  NYSE · 국가 애도일 등 임시 휴장 (예: 2025-01-09) · 조기 폐장 변경
       · 공지: nyse.com/markets/hours-calendars
  그다음 npx tsx scripts/check-calendar.ts 를 실행하고 파일을 커밋하세요.`);
