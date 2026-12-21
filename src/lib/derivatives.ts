// KOSPI200 futures/options context and foreign-investor flow analysis.
// Follows docs/chart-lessons/ch17-investor-flows.md and ch18-futures-options-index.md:
// - flows are supporting evidence, never a score input or a buy/sell signal;
// - fixed windows (5 and 20 trading days, always both) to avoid window shopping;
// - streak (days), cumulative size and concentration (largest day) reported together;
// - flow (net buying) is never turned into a holding/position estimate;
// - investor-type and program numbers are never added together;
// - spot index first (KOSPI200 vs SMA 20/60/200), derivatives after;
// - no same-time basis is available, so the daily close difference is labeled as such;
// - what we do not know (OI, option OI, IV, theoretical price) is listed, not guessed.

import { isCovered, isTradingDay } from "./calendar";
import { cacheLife, cacheTag } from "next/cache";
import { classifyMaPosition, type MaPosition } from "./ma-position";
import {
  fetchDailyBars,
  fetchFuturesQuote,
  fetchInvestorDay,
  fetchKospiExtras,
  type DailyBar,
  type FuturesQuote,
  type InvestorDay,
  type KospiExtras,
} from "./naver";

/** KOSPI200 futures multiplier: KRW per index point per contract. */
export const KOSPI200_FUTURES_MULTIPLIER = 250_000;
/** Fixed observation windows (trading days). Shown together, never chosen after the fact. */
export const FLOW_WINDOWS = [5, 20] as const;
/** How many trading days of daily flows to load. */
const HISTORY_DAYS = 60;

// ---------------------------------------------------------------- dates

/** Today's date in Korea, YYYY-MM-DD. */
export function kstToday(now = new Date()) {
  return now.toLocaleDateString("en-CA", { timeZone: "Asia/Seoul" });
}

const iso = (y: number, m: number, d: number) =>
  `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

/** Second Thursday of a month (m = 1..12), the KOSPI200 monthly/quarterly expiry day before holiday adjustments. */
export function secondThursday(y: number, m: number) {
  const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay(); // 0 = Sun
  const firstThu = 1 + ((4 - first + 7) % 7);
  return iso(y, m, firstThu + 7);
}

/** Front-month KOSPI200 futures contract trading on `date` (quarterly: Mar/Jun/Sep/Dec, expiring the 2nd Thursday). */
export function frontContract(date: string) {
  let y = Number(date.slice(0, 4));
  let m = Number(date.slice(5, 7));
  m = Math.ceil(m / 3) * 3;
  for (;;) {
    const expiry = adjustExpiry(secondThursday(y, m));
    if (date <= expiry) return { month: `${y}-${String(m).padStart(2, "0")}`, expiry };
    m += 3;
    if (m > 12) {
      m -= 12;
      y += 1;
    }
  }
}

export type ExpiryKind = "quarterly" | "monthly" | "weeklyThu" | "weeklyMon";
export type ExpiryEvent = { date: string; kind: ExpiryKind; label: string };

const EXPIRY_LABEL: Record<ExpiryKind, string> = {
  quarterly: "선물·옵션 동시만기 (분기물)",
  monthly: "코스피200 월물 옵션 만기",
  weeklyThu: "코스피200 위클리 옵션 만기 (목)",
  weeklyMon: "코스피200 위클리 옵션 만기 (월)",
};

/** Fallback for years outside the holiday calendar: KRX closures on fixed solar dates only. */
const FIXED_CLOSURES = ["01-01", "03-01", "05-01", "05-05", "06-06", "08-15", "10-03", "10-09", "12-25", "12-31"];
/** KRX closed on this date? The holiday calendar (lunar holidays, 대체공휴일, 임시 휴장, 연말 휴장) where it covers the year. */
const isClosed = (date: string) => {
  if (isCovered(date)) return !isTradingDay("kr", date);
  const dow = new Date(`${date}T00:00:00Z`).getUTCDay();
  return dow === 0 || dow === 6 || FIXED_CLOSURES.includes(date.slice(5));
};
/** An expiry that falls on a closure moves to the previous trading day. */
function adjustExpiry(date: string) {
  let t = Date.parse(`${date}T00:00:00Z`);
  let d = date;
  while (isClosed(d)) {
    t -= 86_400_000;
    d = new Date(t).toISOString().slice(0, 10);
  }
  return d;
}

/**
 * Scheduled expiries from `from` for `days` calendar days. An expiry on a KRX closure (holiday
 * calendar: lunar holidays and one-off closures included) moves to the previous trading day.
 */
export function upcomingExpiries(from: string, days = 31): ExpiryEvent[] {
  const raw = scheduledExpiries(from, days);
  const seen = new Set<string>();
  return raw
    .map((e) => ({ ...e, date: adjustExpiry(e.date) }))
    .filter((e) => e.date >= from && !seen.has(`${e.date}-${e.kind}`) && seen.add(`${e.date}-${e.kind}`))
    .sort((a, b) => a.date.localeCompare(b.date));
}

function scheduledExpiries(from: string, days: number): ExpiryEvent[] {
  const out: ExpiryEvent[] = [];
  const start = new Date(`${from}T00:00:00Z`);
  for (let i = 0; i <= days; i++) {
    const d = new Date(start.getTime() + i * 86_400_000);
    const y = d.getUTCFullYear();
    const m = d.getUTCMonth() + 1;
    const date = iso(y, m, d.getUTCDate());
    const dow = d.getUTCDay();
    let kind: ExpiryKind | null = null;
    if (dow === 4) {
      if (date === secondThursday(y, m)) kind = m % 3 === 0 ? "quarterly" : "monthly";
      else kind = "weeklyThu";
    } else if (dow === 1) kind = "weeklyMon";
    if (kind) out.push({ date, kind, label: EXPIRY_LABEL[kind] });
  }
  return out;
}

export function daysBetween(a: string, b: string) {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

// ---------------------------------------------------------------- flow statistics

export type FlowStats = {
  window: number;
  observed: number; // days with data in the window (missing days are not zero)
  sum: number | null;
  buyDays: number;
  sellDays: number;
  /** The single day with the largest absolute net, and its share of the window total. */
  maxDay: { date: string; value: number } | null;
  maxShare: number | null;
};

export type Streak = { sign: 1 | -1 | 0; days: number };

/** How today's net compares with the previous day: a sign change is not the same as a smaller number. */
export type DayChange =
  | "flip-to-buy"
  | "flip-to-sell"
  | "buy-larger"
  | "buy-smaller"
  | "sell-larger"
  | "sell-smaller"
  | "unchanged";

export type FlowSeries = { date: string; value: number | null }[];

export function flowStats(series: FlowSeries, window: number): FlowStats {
  const slice = series.slice(-window);
  const vals = slice.filter((d): d is { date: string; value: number } => d.value != null);
  if (vals.length === 0) {
    return { window, observed: 0, sum: null, buyDays: 0, sellDays: 0, maxDay: null, maxShare: null };
  }
  const sum = vals.reduce((a, d) => a + d.value, 0);
  const maxDay = vals.reduce((a, d) => (Math.abs(d.value) > Math.abs(a.value) ? d : a));
  return {
    window,
    observed: vals.length,
    sum,
    buyDays: vals.filter((d) => d.value > 0).length,
    sellDays: vals.filter((d) => d.value < 0).length,
    maxDay,
    maxShare: sum !== 0 ? maxDay.value / sum : null,
  };
}

/** Consecutive days with the same sign, counted back from the latest day. A missing day ends the streak. */
export function streak(series: FlowSeries): Streak {
  const last = series.at(-1)?.value;
  if (last == null || last === 0) return { sign: 0, days: 0 };
  const sign = last > 0 ? 1 : -1;
  let days = 0;
  for (let i = series.length - 1; i >= 0; i--) {
    const v = series[i].value;
    if (v == null || Math.sign(v) !== sign) break;
    days++;
  }
  return { sign, days };
}

export function dayChange(series: FlowSeries): DayChange | null {
  const a = series.at(-2)?.value;
  const b = series.at(-1)?.value;
  if (a == null || b == null) return null;
  if (a <= 0 && b > 0) return "flip-to-buy";
  if (a >= 0 && b < 0) return "flip-to-sell";
  if (b === a) return "unchanged";
  if (b > 0) return b > a ? "buy-larger" : "buy-smaller";
  return b < a ? "sell-larger" : "sell-smaller";
}

export const DAY_CHANGE_KO: Record<DayChange, string> = {
  "flip-to-buy": "순매도 → 순매수 부호 전환",
  "flip-to-sell": "순매수 → 순매도 부호 전환",
  "buy-larger": "순매수 규모 확대",
  "buy-smaller": "순매수 유지, 규모 축소 (속도 둔화이지 매도 증거 아님)",
  "sell-larger": "순매도 규모 확대",
  "sell-smaller": "순매도 유지, 규모 축소 (속도 둔화이지 매수 증거 아님)",
  unchanged: "전일과 같은 규모",
};

export type InvestorFlow = {
  key: "foreign" | "institution" | "individual";
  label: string;
  latest: number | null;
  stats: FlowStats[];
  streak: Streak;
  change: DayChange | null;
};

const INVESTORS = [
  { key: "foreign", label: "외국인" },
  { key: "institution", label: "기관계" },
  { key: "individual", label: "개인" },
] as const;

function investorFlows(days: InvestorDay[]): InvestorFlow[] {
  return INVESTORS.map(({ key, label }) => {
    const series = days.map((d) => ({ date: d.date, value: d[key] }));
    return {
      key,
      label,
      latest: series.at(-1)?.value ?? null,
      stats: FLOW_WINDOWS.map((w) => flowStats(series, w)),
      streak: streak(series),
      change: dayChange(series),
    };
  });
}

// ---------------------------------------------------------------- snapshot

export type FlowRow = {
  date: string;
  k200: number | null;
  k200Chg: number | null; // fraction vs previous row
  kospi: number | null;
  fut: number | null;
  /** Futures close − KOSPI200 close. Not a same-time basis (spot closes 15:30, futures 15:45). */
  closeDiff: number | null;
  contract: string; // front contract month, YYYY-MM
  roll: boolean; // first day on a new front contract: closeDiff change is not comparable
  spotForeign: number | null; // KOSPI market, 억원
  spotInstitution: number | null;
  spotIndividual: number | null;
  futForeign: number | null; // KOSPI200 futures, contracts
  futInstitution: number | null;
  futIndividual: number | null;
};

export type Reading = {
  /** Verifiable statements about what happened. */
  observations: string[];
  /** Possible explanations, explicitly unproven. */
  hypotheses: string[];
  /** What the data here cannot tell. */
  unknowns: string[];
};

export type DerivativesSnapshot = {
  generatedAt: number;
  today: string; // KST date when this snapshot was built
  asOfDate: string | null; // latest trading day in the flow data
  provisional: boolean; // latest day still in session
  futures: (FuturesQuote & { contract: string; expiry: string; daysToExpiry: number }) | null;
  k200: {
    close: number;
    change1d: number | null;
    position: MaPosition;
    bars: number;
  } | null;
  closeDiff: { today: number; prev: number | null; change: number | null; roll: boolean } | null;
  spotFlows: InvestorFlow[];
  futFlows: InvestorFlow[];
  rows: FlowRow[];
  extras: KospiExtras;
  expiries: ExpiryEvent[];
  reading: Reading;
  errors: string[];
};

async function settle<T>(p: Promise<T>, errors: string[], label: string): Promise<T | null> {
  try {
    return await p;
  } catch (e) {
    errors.push(`${label}: ${e instanceof Error ? e.message : "failed"}`);
    return null;
  }
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

export async function getDerivatives(): Promise<DerivativesSnapshot> {
  "use cache";
  cacheLife("minutes");
  cacheTag("market", "derivatives");

  const errors: string[] = [];
  const [k200Bars, futBars, kospiBars, quote, extras] = await Promise.all([
    settle(fetchDailyBars("KPI200", 260), errors, "코스피200"),
    settle(fetchDailyBars("FUT", HISTORY_DAYS + 1), errors, "코스피200 선물"),
    settle(fetchDailyBars("KOSPI", HISTORY_DAYS + 1), errors, "코스피"),
    settle(fetchFuturesQuote(), errors, "선물 시세"),
    settle(fetchKospiExtras(), errors, "프로그램·등락 종목"),
  ]);

  const today = kstToday();
  const inSession = quote ? quote.marketStatus !== "CLOSE" : false;
  // Trading days come from the price history (never query weekends/holidays as zero-flow days).
  const dates = (futBars ?? k200Bars ?? []).slice(-HISTORY_DAYS).map((b) => b.date);
  const settledDay = (d: string) => d < today || (d === today && !inSession);

  const fetchDays = (code: "KOSPI" | "FUT") =>
    mapLimit(dates, 8, (d) =>
      fetchInvestorDay(code, d, settledDay(d)).catch((e: unknown) => {
        errors.push(`${code} ${d} 수급: ${e instanceof Error ? e.message : "failed"}`);
        return { date: d, individual: null, foreign: null, institution: null } satisfies InvestorDay;
      }),
    );
  const [spotDays, futDays] = await Promise.all([fetchDays("KOSPI"), fetchDays("FUT")]);

  const idx = <T extends { date: string }>(xs: T[] | null) => new Map((xs ?? []).map((x) => [x.date, x]));
  const k200By = idx(k200Bars);
  const futBy = idx(futBars);
  const kospiBy = idx(kospiBars);
  const spotBy = idx(spotDays);
  const futFlowBy = idx(futDays);

  const rows: FlowRow[] = [];
  dates.forEach((date, i) => {
    const k = k200By.get(date)?.c ?? null;
    const prevK = i > 0 ? (k200By.get(dates[i - 1])?.c ?? null) : null;
    const f = futBy.get(date)?.c ?? null;
    const contract = frontContract(date).month;
    const prevContract = i > 0 ? frontContract(dates[i - 1]).month : contract;
    const s = spotBy.get(date);
    const ff = futFlowBy.get(date);
    rows.push({
      date,
      k200: k,
      k200Chg: k != null && prevK != null ? k / prevK - 1 : null,
      kospi: kospiBy.get(date)?.c ?? null,
      fut: f,
      closeDiff: k != null && f != null ? f - k : null,
      contract,
      roll: contract !== prevContract,
      spotForeign: s?.foreign ?? null,
      spotInstitution: s?.institution ?? null,
      spotIndividual: s?.individual ?? null,
      futForeign: ff?.foreign ?? null,
      futInstitution: ff?.institution ?? null,
      futIndividual: ff?.individual ?? null,
    });
  });

  const asOfDate = rows.at(-1)?.date ?? null;
  const provisional = asOfDate === today && inSession;

  const front = frontContract(asOfDate ?? today);
  const futures = quote
    ? { ...quote, contract: front.month, expiry: front.expiry, daysToExpiry: daysBetween(today, front.expiry) }
    : null;

  const closes = (k200Bars ?? []).map((b: DailyBar) => b.c);
  const k200 = k200Bars?.length
    ? {
        close: closes.at(-1)!,
        change1d: closes.length > 1 ? closes.at(-1)! / closes.at(-2)! - 1 : null,
        position: classifyMaPosition(closes),
        bars: closes.length,
      }
    : null;

  const lastRow = rows.at(-1);
  const prevRow = rows.at(-2);
  const closeDiff =
    lastRow?.closeDiff != null
      ? {
          today: lastRow.closeDiff,
          prev: prevRow?.closeDiff ?? null,
          change: !lastRow.roll && prevRow?.closeDiff != null ? lastRow.closeDiff - prevRow.closeDiff : null,
          roll: lastRow.roll,
        }
      : null;

  const spotFlows = investorFlows(spotDays);
  const futFlows = investorFlows(futDays);

  return {
    generatedAt: Date.now(),
    today,
    asOfDate,
    provisional,
    futures,
    k200,
    closeDiff,
    spotFlows,
    futFlows,
    rows,
    extras: extras ?? { program: null, breadth: null },
    expiries: upcomingExpiries(today, 31),
    reading: buildReading({ rows, k200, closeDiff, spotFlows, futFlows, futures, extras }),
    errors,
  };
}

// ---------------------------------------------------------------- reading

const fmtInt = (n: number) => `${n > 0 ? "+" : ""}${Math.round(n).toLocaleString("ko-KR")}`;
const jo = (krw: number) => {
  const eok = krw / 1e8;
  return Math.abs(eok) >= 10_000 ? `${(eok / 10_000).toFixed(1)}조원` : `${Math.round(eok).toLocaleString("ko-KR")}억원`;
};

function buildReading(x: {
  rows: FlowRow[];
  k200: DerivativesSnapshot["k200"];
  closeDiff: DerivativesSnapshot["closeDiff"];
  spotFlows: InvestorFlow[];
  futFlows: InvestorFlow[];
  futures: DerivativesSnapshot["futures"];
  extras: KospiExtras | null;
}): Reading {
  const observations: string[] = [];
  const hypotheses: string[] = [];
  const last = x.rows.at(-1);
  const fSpot = x.spotFlows.find((f) => f.key === "foreign");
  const fFut = x.futFlows.find((f) => f.key === "foreign");

  // 1. Spot index first.
  if (x.k200) {
    observations.push(
      `코스피200 종가 ${x.k200.close.toFixed(2)}${
        x.k200.change1d != null ? ` (${x.k200.change1d >= 0 ? "+" : ""}${(x.k200.change1d * 100).toFixed(2)}%)` : ""
      }: ${x.k200.position.label}.`,
    );
  }

  // 2. Foreign futures flow.
  if (last?.futForeign != null && fFut) {
    const notional = x.futures ? last.futForeign * x.futures.price * KOSPI200_FUTURES_MULTIPLIER : null;
    observations.push(
      `외국인 코스피200 선물 ${fmtInt(last.futForeign)}계약 ${last.futForeign >= 0 ? "순매수" : "순매도"}가 관찰됐다${
        notional != null ? ` (명목 약 ${jo(Math.abs(notional))}, 지수×25만원×계약 수로 추정)` : ""
      }.`,
    );
    const [w5, w20] = fFut.stats;
    if (w5.sum != null && w20.sum != null) {
      observations.push(
        `외국인 선물 5일 누적 ${fmtInt(w5.sum)}계약(순매수 ${w5.buyDays}/${w5.observed}일), 20일 누적 ${fmtInt(w20.sum)}계약(순매수 ${w20.buyDays}/${w20.observed}일).`,
      );
    }
  }

  // 3. Foreign spot flow.
  if (last?.spotForeign != null && fSpot) {
    observations.push(
      `같은 날 외국인 코스피 현물 ${fmtInt(last.spotForeign)}억원 ${last.spotForeign >= 0 ? "순매수" : "순매도"}.`,
    );
  }

  // 4. Close difference (not a same-time basis).
  if (x.closeDiff) {
    observations.push(
      `선물−현물 종가 차이 ${x.closeDiff.today >= 0 ? "+" : ""}${x.closeDiff.today.toFixed(2)}p${
        x.closeDiff.roll
          ? " (근월물 교체일: 전일과 다른 월물이라 비교하지 않음)"
          : x.closeDiff.change != null
            ? `, 전일 대비 ${x.closeDiff.change >= 0 ? "+" : ""}${x.closeDiff.change.toFixed(2)}p`
            : ""
      }. 동시각 베이시스가 아니다(현물 15:30, 선물 15:45 마감).`,
    );
  }

  // Hypotheses: only alternatives, never a conclusion (ch18 외국인 선물 순매매).
  const chg = last?.k200Chg;
  if (last?.futForeign != null && chg != null) {
    if (last.futForeign > 0 && chg < 0) {
      hypotheses.push(
        "외국인 선물 순매수인데 지수는 하락: 기존 매도 포지션 청산(숏커버), 현물 매도분을 선물로 대체한 노출 조정, 옵션 델타 헤지, 다른 투자자의 대형주 매도 등 여러 설명이 가능하다. 모순이 아니다.",
      );
    } else if (last.futForeign < 0 && chg > 0) {
      hypotheses.push(
        "외국인 선물 순매도인데 지수는 상승: 현물 보유분에 대한 헤지, 기존 매수 포지션 청산, 차익거래 포지션 조정 등 가능. 외국인 선물 매도 하나로 상승을 부정할 수 없다.",
      );
    }
  }
  if (last?.futForeign != null && last.spotForeign != null && last.futForeign !== 0 && last.spotForeign !== 0) {
    if (Math.sign(last.futForeign) !== Math.sign(last.spotForeign)) {
      hypotheses.push(
        "외국인 현물과 선물이 반대 방향: 현물 포지션의 헤지, 현물↔선물 노출 대체, 차익거래 등일 수 있다. 미결제약정과 차익 프로그램 시간대별 자료 없이는 구분할 수 없다.",
      );
    } else {
      hypotheses.push(
        "외국인 현물과 선물이 같은 방향: 방향성 노출 확대일 수도 있지만 상승·하락이 확정되지는 않는다. 지수의 20·60·200일선 위치와 시장 폭이 함께 맞는지 먼저 본다.",
      );
    }
  }
  if (fFut && fFut.stats[1].maxShare != null && Math.abs(fFut.stats[1].maxShare) >= 1) {
    hypotheses.push(
      `외국인 선물 20일 누적은 하루(${fFut.stats[1].maxDay?.date}) 거래가 누적의 ${Math.round(
        fFut.stats[1].maxShare * 100,
      )}%를 차지한다: 꾸준한 방향이라기보다 한 번의 큰 거래가 누적을 만든 구조일 수 있다.`,
    );
  }
  if (x.closeDiff && x.futures && x.futures.daysToExpiry <= 10) {
    hypotheses.push(
      "만기가 가까워질수록 선물과 현물 차이는 0으로 수렴한다. 수렴은 방향이 없다(선물 하락, 현물 상승, 동시 이동 모두 가능).",
    );
  }

  const unknowns = [
    "미결제약정(OI): 무료 공개 소스 없음. 순매수가 신규 진입인지 기존 포지션 청산인지 구분할 수 없다.",
    "외국인 선물 보유 잔고: 일별 순매수를 누적해 보유량을 역산하지 않는다(누적선은 흐름의 합일 뿐).",
    "이론가·이론 베이시스: 금리·배당 가정이 필요해 산출하지 않는다. 종가 차이의 부호만으로 고평가·저평가를 판단하지 않는다.",
    "동시각 베이시스: 현물(15:30)과 선물(15:45) 종가 시각이 달라 종가 차이에는 시간 차이가 섞여 있다.",
    "옵션 행사가별 미결제약정·거래량·내재변동성(VKOSPI): 데이터 없음. 콜·풋 OI로 저항·지지를 표시하지 않는다.",
    "프로그램 매매 이력·기관 세부(금융투자·연기금 등): 당일 프로그램 합계만 제공된다.",
    "선물 수급 단위: 원자료에 단위 표기가 없어 계약 수로 해석했다(규모로 판단한 가정).",
  ];

  return { observations, hypotheses, unknowns };
}
