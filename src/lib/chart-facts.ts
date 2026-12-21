// Chart facts for the stock page (docs/chart-lessons, stage 10).
//
// Everything here is an observation on confirmed daily bars, shown next to the
// decision but never changing it unless `decide()` says so explicitly. Every
// number is a 가정값 (the author's teaching example or our placeholder).
//
// - Candle size relative to recent candles, the two kinds of gap, candle
//   "patterns" only as questions (ch04, ch23)
// - KRX price limits and data anomalies, no-trade days (ch09, ch19)
// - Box / breakout state with three prices and the risk/reward between them (ch05, ch08, ch20)
// - High-volume days and what price did after them (ch07, ch17)
// - Leadership: 지속 주도 vs 단기 이벤트성 (ch12, ch14, ch22)
// - Conflicting evidence next to the supporting facts (ch26, ch30)
// - ADX/DI and Bollinger as descriptions of trend strength / volatility (ch15, ch16)

import type { Bar } from "./market-data";
import { mean, median } from "./indicators";

export const CHART_ASSUMED = {
  /** 장대봉: body ≥ this × the mean body of the prior 20 candles (ch04, the author gives no k). */
  largeBodyMultiple: 2,
  bodyLookback: 20,
  /** KRX daily limit ±30%; a move this close to it reads as 상한가/하한가 (ch19). */
  krxLimitNear: 0.295,
  /** Moves beyond this are checked as data problems (분할·병합·오류) before any reading (ch09). */
  anomalyMove: { KRW: 0.3, USD: 0.5 } as Record<string, number>,
  /** Box: the longest window of these lengths whose high–low range stays within `boxMaxWidth` (ch08). */
  boxMinDays: 20,
  boxMaxDays: 60,
  boxMaxWidth: 0.15,
  /** Breakouts younger than this many sessions are still being "confirmed" (ch20). */
  breakoutConfirmDays: 5,
  /** High-volume day: volume ≥ this × the median of the prior 20 sessions (ch07). */
  bigVolumeMultiple: 2.5,
  bigVolumeLookback: 120,
  /** Leadership (ch22): one-day share of the 20-session gain that marks it as event-driven. */
  eventShare: 0.6,
  /** Stop farther than this from the close → "손절 거리 과대" (ch03, ch32; the author gives no number). */
  maxStopDistance: 0.12,
} as const;

const pctS = (x: number, digits = 1) => `${x >= 0 ? "+" : ""}${(x * 100).toFixed(digits)}%`;

// ---------------------------------------------------------------- candles, gaps, limits

export type CandlePattern = "hammer" | "shootingStar" | "bullEngulfing" | "bearEngulfing";

export const PATTERN_KO: Record<CandlePattern, string> = {
  hammer: "망치형 후보",
  shootingStar: "유성형 후보",
  bullEngulfing: "상승 장악형 후보",
  bearEngulfing: "하락 장악형 후보",
};

export type CandleFacts = {
  date: number; // unix seconds of the bar these facts describe
  change: number | null; // close vs previous close
  /** 시초가 갭: open / previous close − 1 (ch04). */
  openGap: number | null;
  /** 완전 갭: the whole range is above the previous high (up) or below the previous low (down). */
  fullGap: "up" | "down" | null;
  bodyPct: number; // |c − o| / o
  bodyMultiple: number | null; // body ÷ mean body of the prior 20 candles
  large: "up" | "down" | null; // 장대양봉 / 장대음봉
  closeLocation: number | null; // (c − l) / (h − l)
  pattern: CandlePattern | null;
  /** The four questions the author asks instead of naming a pattern a signal (ch04). */
  questions: string[];
  limit: "up" | "down" | null; // KRX 상한가 / 하한가 (KR only)
  anomaly: string | null; // a move to check against corporate actions before reading it
  noTradeDays: number; // trailing sessions with zero volume (거래정지·체결 없음 추정)
};

/** Facts about the last confirmed candle. `bars` are confirmed daily bars, oldest first. */
export function candleFacts(bars: Bar[], currency: string, volumeRatio: number | null = null): CandleFacts | null {
  const n = bars.length;
  if (n < 2) return null;
  const b = bars[n - 1];
  const p = bars[n - 2];
  const change = p.c > 0 ? b.c / p.c - 1 : null;
  const openGap = p.c > 0 && b.o > 0 ? b.o / p.c - 1 : null;
  const fullGap = b.l > p.h ? "up" : b.h < p.l ? "down" : null;
  const body = (x: Bar) => (x.o > 0 ? Math.abs(x.c - x.o) / x.o : 0);
  const bodyPct = body(b);
  const prior = bars.slice(-1 - CHART_ASSUMED.bodyLookback, -1);
  const avgBody = prior.length === CHART_ASSUMED.bodyLookback ? mean(prior.map(body)) : null;
  const bodyMultiple = avgBody ? bodyPct / avgBody : null;
  const large =
    bodyMultiple != null && bodyMultiple >= CHART_ASSUMED.largeBodyMultiple ? (b.c >= b.o ? "up" : "down") : null;
  const range = b.h - b.l;
  const closeLocation = range > 0 ? (b.c - b.l) / range : null;

  // Patterns: shapes only, read as questions (never a score, ch04).
  const bodyAbs = Math.abs(b.c - b.o);
  const upper = b.h - Math.max(b.o, b.c);
  const lower = Math.min(b.o, b.c) - b.l;
  let pattern: CandlePattern | null = null;
  if (range > 0 && bodyAbs > 0) {
    if (lower >= 2 * bodyAbs && upper <= bodyAbs) pattern = "hammer";
    else if (upper >= 2 * bodyAbs && lower <= bodyAbs) pattern = "shootingStar";
    else if (p.c < p.o && b.c > b.o && b.o <= p.c && b.c >= p.o) pattern = "bullEngulfing";
    else if (p.c > p.o && b.c < b.o && b.o >= p.c && b.c <= p.o) pattern = "bearEngulfing";
  }
  const questions = pattern
    ? [
        "이전 흐름: 이 봉 앞의 추세와 A~F 위치는 어디인가 (위치가 먼저, 모양은 그다음)",
        `봉의 위치: 지지·저항 가격대 근처에서 나왔는가 (종가 위치 일중 ${closeLocation != null ? Math.round(closeLocation * 100) : "—"}%)`,
        `거래량: 평균 대비 ${volumeRatio != null ? `${volumeRatio.toFixed(1)}배` : "—"} — 참여가 늘었는가`,
        `다음 봉 확인: ${pattern === "hammer" || pattern === "bullEngulfing" ? "다음 봉 종가가 이 봉 고가 위인가" : "다음 봉 종가가 이 봉 저가 아래인가"} (확인 전에는 후보)`,
      ]
    : [];

  const krx = currency === "KRW";
  const limit =
    krx && change != null
      ? change >= CHART_ASSUMED.krxLimitNear
        ? "up"
        : change <= -CHART_ASSUMED.krxLimitNear
          ? "down"
          : null
      : null;
  const cap = CHART_ASSUMED.anomalyMove[currency] ?? 0.5;
  // Beyond the KRX limit (or an extreme US move) the series itself is suspect: split, merger, bad tick.
  const big = bars
    .slice(-20)
    .map((x, i, arr) => (i === 0 ? null : { t: x.t, ch: arr[i - 1].c > 0 ? x.c / arr[i - 1].c - 1 : 0 }))
    .filter((x): x is { t: number; ch: number } => x != null && Math.abs(x.ch) > cap);
  const anomaly = big.length
    ? `최근 20거래일 중 하루 ${pctS(big[big.length - 1].ch)} 변동(기준 ±${Math.round(cap * 100)}%, 가정값): 분할·병합·권리락·데이터 오류인지 먼저 확인하고 지표를 읽으세요`
    : null;
  let noTradeDays = 0;
  for (let i = n - 1; i > 0 && bars[i].v === 0 && bars[i].c === bars[i - 1].c; i--) noTradeDays++;

  return {
    date: b.t,
    change,
    openGap,
    fullGap,
    bodyPct,
    bodyMultiple,
    large,
    closeLocation,
    pattern,
    questions,
    limit,
    anomaly,
    noTradeDays,
  };
}

// ---------------------------------------------------------------- box and breakout

export type BreakoutStateId = "none" | "inBox" | "intradayOnly" | "watch" | "holding" | "failed" | "breakdown";

export const BREAKOUT_KO: Record<BreakoutStateId, string> = {
  none: "박스 없음",
  inBox: "박스 안 (돌파 전)",
  intradayOnly: "장중만 돌파 (종가 미확인)",
  watch: "돌파 관찰 (종가 돌파 첫날)",
  holding: "돌파 유지 확인 중",
  failed: "돌파 실패 (상단 아래 종가 복귀)",
  breakdown: "박스 하단 이탈",
};

export type Box = { top: number; bottom: number; days: number; width: number; endT: number };

export type BreakoutState = {
  state: BreakoutStateId;
  box: Box | null;
  /** Sessions since the first close above the box top (0 = today). */
  daysSince: number | null;
  breakoutVolumeRatio: number | null; // breakout day volume ÷ prior 20-session median
  confirm: number | null; // 확인선: box top, judged on the close
  invalidation: number | null; // 무효화: box bottom (a close back inside the box is already a warning)
  resistance: { price: number; label: string } | null; // first level above the confirm line
  rewardRisk: number | null; // (resistance − confirm) ÷ (confirm − invalidation)
  text: string;
};

/** The box ending at bar `end` (inclusive): the longest window that stays within the width limit. */
export function findBox(bars: Bar[], end: number): Box | null {
  const { boxMinDays, boxMaxDays, boxMaxWidth } = CHART_ASSUMED;
  let best: Box | null = null;
  let hi = -Infinity;
  let lo = Infinity;
  for (let w = 1; w <= boxMaxDays && end - w + 1 >= 0; w++) {
    const b = bars[end - w + 1];
    hi = Math.max(hi, b.h);
    lo = Math.min(lo, b.l);
    const width = lo > 0 ? hi / lo - 1 : Infinity;
    if (width > boxMaxWidth) break;
    if (w >= boxMinDays) best = { top: hi, bottom: lo, days: w, width, endT: bars[end].t };
  }
  return best;
}

/**
 * Box/breakout state on confirmed bars (ch08 필수, ch20). The confirm line is the box top
 * judged on the close; an intraday poke above it is not a breakout. `levels` are candidate
 * resistances above (swing high, 52-week closing high, 200-day line, …).
 */
export function breakoutState(bars: Bar[], levels: { price: number; label: string }[] = []): BreakoutState {
  const n = bars.length;
  const K = CHART_ASSUMED.breakoutConfirmDays;
  const empty: BreakoutState = {
    state: "none",
    box: null,
    daysSince: null,
    breakoutVolumeRatio: null,
    confirm: null,
    invalidation: null,
    resistance: null,
    rewardRisk: null,
    text: `최근 ${CHART_ASSUMED.boxMinDays}~${CHART_ASSUMED.boxMaxDays}거래일에 폭 ${Math.round(CHART_ASSUMED.boxMaxWidth * 100)}% 이내 박스가 없음`,
  };
  if (n < CHART_ASSUMED.boxMinDays + 2) return empty;

  // Latest breakout within K sessions: first close above the box that ended the day before.
  let j = -1;
  let box: Box | null = null;
  for (let i = Math.max(1, n - 1 - K); i < n; i++) {
    const bx = findBox(bars, i - 1);
    if (bx && bars[i].c > bx.top) {
      // the earliest close above the box within the window starts the count
      j = i;
      box = bx;
      break;
    }
  }
  const last = bars[n - 1];
  let state: BreakoutStateId;
  let daysSince: number | null = null;
  let volRatio: number | null = null;
  if (box && j >= 0) {
    daysSince = n - 1 - j;
    const prevVols = bars.slice(Math.max(0, j - 20), j).map((b) => b.v);
    const med = prevVols.length >= 10 ? median(prevVols) : null;
    volRatio = med ? bars[j].v / med : null;
    if (last.c < box.bottom) state = "breakdown";
    else if (last.c <= box.top) state = "failed";
    else state = daysSince === 0 ? "watch" : "holding";
  } else {
    box = findBox(bars, n - 2);
    if (!box) return empty;
    if (last.c < box.bottom) state = "breakdown";
    else if (last.h > box.top && last.c <= box.top) state = "intradayOnly";
    else state = "inBox";
  }

  const confirm = box.top;
  const invalidation = box.bottom;
  const above = levels.filter((l) => l.price > confirm * 1.0001);
  const resistance = above.length ? above.reduce((a, b) => (b.price < a.price ? b : a)) : null;
  const rewardRisk = resistance && confirm > invalidation ? (resistance.price - confirm) / (confirm - invalidation) : null;
  const boxTxt = `${box.days}거래일 박스(폭 ${Math.round(box.width * 100)}%)`;
  const text =
    state === "inBox"
      ? `${boxTxt} 안에서 움직이는 중 — 상단 위 종가가 나오기 전에는 돌파가 아님`
      : state === "intradayOnly"
        ? `${boxTxt} 상단을 장중에 넘었지만 종가는 상단 이하 — 종가 확인 전`
        : state === "watch"
          ? `${boxTxt} 상단 위 종가 첫날${volRatio != null ? ` (거래량 중앙값의 ${volRatio.toFixed(1)}배)` : ""} — 다음 거래일들에 상단 위 유지 확인`
          : state === "holding"
            ? `상단 위 종가 ${daysSince}거래일째 유지 — 상단 아래 종가로 돌아오면 실패 후보`
            : state === "failed"
              ? `${daysSince}거래일 전 상단 위 종가 후 다시 상단 아래 마감 — 돌파 실패 후보 (재진입 서두르지 않기)`
              : `종가가 박스 하단 아래 — 박스 지지 이탈`;
  return {
    state,
    box,
    daysSince,
    breakoutVolumeRatio: volRatio,
    confirm,
    invalidation,
    resistance,
    rewardRisk,
    text,
  };
}

// ---------------------------------------------------------------- high-volume days

export type VolumeDay = {
  t: number;
  ratio: number; // volume ÷ median of the prior 20 sessions
  change: number; // that day's close vs the previous close
  high: number;
  low: number;
  closeLocation: number | null;
  /** What closes did afterwards relative to that day's range (ch07: the range becomes a reference). */
  after: "above" | "below" | "inside" | "today";
};

export const VOLUME_AFTER_KO: Record<VolumeDay["after"], string> = {
  above: "이후 그날 고가 위 종가",
  below: "이후 그날 저가 아래 종가",
  inside: "그날 범위 안",
  today: "오늘",
};

/** High-volume days in the last `bigVolumeLookback` sessions, newest first. Participation, not 매집. */
export function bigVolumeDays(bars: Bar[], limit = 8): VolumeDay[] {
  const n = bars.length;
  const out: VolumeDay[] = [];
  for (let i = Math.max(21, n - CHART_ASSUMED.bigVolumeLookback); i < n; i++) {
    const med = median(bars.slice(i - 20, i).map((b) => b.v));
    if (!med || bars[i].v < CHART_ASSUMED.bigVolumeMultiple * med) continue;
    const b = bars[i];
    const lastC = bars[n - 1].c;
    const after: VolumeDay["after"] = i === n - 1 ? "today" : lastC > b.h ? "above" : lastC < b.l ? "below" : "inside";
    out.push({
      t: b.t,
      ratio: b.v / med,
      change: bars[i - 1].c > 0 ? b.c / bars[i - 1].c - 1 : 0,
      high: b.h,
      low: b.l,
      closeLocation: b.h > b.l ? (b.c - b.l) / (b.h - b.l) : null,
      after,
    });
  }
  return out.reverse().slice(0, limit);
}

// ---------------------------------------------------------------- leadership (ch12, ch14, ch22)

export type Leadership = "sustained" | "eventDriven" | "none" | "unknown";

export const LEADERSHIP_KO: Record<Leadership, string> = {
  sustained: "지속 주도",
  eventDriven: "단기 이벤트성",
  none: "주도 아님",
  unknown: "판정 보류",
};

type RsLike = Record<5 | 20 | 60 | 120 | 252, { excess: number | null }>;

/**
 * 지속 주도 = excess return positive over 60, 120 (and 252 when available) sessions with the
 * price above the 60- and 200-day lines. 단기 이벤트성 = strong over 5/20 sessions but not over
 * 60/120, or most of the 20-session gain came on one day. A description, not a ranking.
 */
export function leadership(
  rs: RsLike,
  code: string,
  bars: Bar[],
): { id: Leadership; detail: string } {
  const r = (w: 5 | 20 | 60 | 120 | 252) => rs[w].excess;
  if (r(60) == null || r(120) == null) return { id: "unknown", detail: "120거래일 RS 자료 부족" };
  const n = bars.length;
  let oneDay = 0;
  for (let i = Math.max(1, n - 20); i < n; i++) oneDay = Math.max(oneDay, bars[i].c / bars[i - 1].c - 1);
  const gain20 = n > 20 ? bars[n - 1].c / bars[n - 21].c - 1 : null;
  const spike = gain20 != null && gain20 > 0 && oneDay / gain20 >= CHART_ASSUMED.eventShare;
  const longOk = (r(60) as number) > 0 && (r(120) as number) > 0 && (r(252) == null || (r(252) as number) > 0);
  const above = code === "A" || code === "B";
  const fmt = (w: 5 | 20 | 60 | 120 | 252) => (r(w) == null ? "—" : `${((r(w) as number) * 100).toFixed(1)}%p`);
  if (longOk && above && !spike)
    return { id: "sustained", detail: `RS 60·120·252 = ${fmt(60)}·${fmt(120)}·${fmt(252)}, A·B 위치` };
  const shortStrong = ((r(5) ?? 0) > 0 || (r(20) ?? 0) > 0) && !longOk;
  if (spike || shortStrong)
    return {
      id: "eventDriven",
      detail: spike
        ? `20거래일 상승(${pctS(gain20 as number)}) 중 하루(${pctS(oneDay)})가 ${Math.round(CHART_ASSUMED.eventShare * 100)}% 이상`
        : `RS 5·20 = ${fmt(5)}·${fmt(20)} 강세, 60·120 = ${fmt(60)}·${fmt(120)} 약세`,
    };
  return { id: "none", detail: `RS 60·120 = ${fmt(60)}·${fmt(120)}` };
}

// ---------------------------------------------------------------- trend strength / volatility descriptions

/** Wilder ADX with +DI/−DI (ch15): strength of a trend, not its direction or a buy signal. */
export function adx(bars: Bar[], period = 14): { adx: number; plusDI: number; minusDI: number } | null {
  const n = bars.length;
  if (n < 2 * period + 1) return null;
  let tr = 0;
  let pdm = 0;
  let mdm = 0;
  const dx: number[] = [];
  let pdi = 0;
  let mdi = 0;
  for (let i = 1; i < n; i++) {
    const b = bars[i];
    const p = bars[i - 1];
    const up = b.h - p.h;
    const down = p.l - b.l;
    const t = Math.max(b.h - b.l, Math.abs(b.h - p.c), Math.abs(b.l - p.c));
    const pd = up > down && up > 0 ? up : 0;
    const md = down > up && down > 0 ? down : 0;
    if (i <= period) {
      tr += t;
      pdm += pd;
      mdm += md;
      if (i < period) continue;
    } else {
      tr = tr - tr / period + t;
      pdm = pdm - pdm / period + pd;
      mdm = mdm - mdm / period + md;
    }
    pdi = tr ? (100 * pdm) / tr : 0;
    mdi = tr ? (100 * mdm) / tr : 0;
    dx.push(pdi + mdi ? (100 * Math.abs(pdi - mdi)) / (pdi + mdi) : 0);
  }
  if (dx.length < period) return null;
  let a = dx.slice(0, period).reduce((s, x) => s + x, 0) / period;
  for (let i = period; i < dx.length; i++) a = (a * (period - 1) + dx[i]) / period;
  return { adx: a, plusDI: pdi, minusDI: mdi };
}

/** Bollinger(20, 2) on closes (ch16): a volatility envelope, not support/resistance or direction. */
export function bollinger(
  closes: number[],
  period = 20,
  k = 2,
): { mid: number; upper: number; lower: number; bandwidth: number; percentB: number; bandwidthRank: number | null } | null {
  const n = closes.length;
  if (n < period) return null;
  const at = (end: number) => {
    const w = closes.slice(end - period, end);
    const m = w.reduce((s, x) => s + x, 0) / period;
    const sd = Math.sqrt(w.reduce((s, x) => s + (x - m) ** 2, 0) / period);
    return { m, sd };
  };
  const { m, sd } = at(n);
  const upper = m + k * sd;
  const lower = m - k * sd;
  const bandwidth = m ? (upper - lower) / m : 0;
  const percentB = upper > lower ? (closes[n - 1] - lower) / (upper - lower) : 0.5;
  // Where today's bandwidth sits among the last 120 sessions (0 = narrowest): 수축 is a description.
  let bandwidthRank: number | null = null;
  if (n >= period + 120) {
    const hist: number[] = [];
    for (let e = n - 120; e <= n; e++) {
      const x = at(e);
      hist.push(x.m ? (2 * k * x.sd) / x.m : 0);
    }
    bandwidthRank = hist.filter((x) => x < bandwidth).length / (hist.length - 1);
  }
  return { mid: m, upper, lower, bandwidth, percentB, bandwidthRank };
}

/** Where the close sits in the 52-week closing range: 0 = at the low, 1 = at the high. */
export function rangePosition(close: number, low: number, high: number): number | null {
  return high > low ? (close - low) / (high - low) : null;
}

// ---------------------------------------------------------------- conflicting evidence (ch26)

export type ConflictInput = {
  code: string;
  close: number;
  sma20: number | null;
  slope60: number | null;
  slope200: number | null;
  change: Record<20 | 60, number | null>;
  rs: RsLike;
  volumeRatio: number | null;
  change1d: number | null;
  closeLocation: number | null;
  isNewHigh: boolean | null;
  structure: string | null;
  stage: string | null;
  sectorStance: string | null;
  tradingValueTrend: number | null; // 5-session ÷ 20-session median trading value
};

/**
 * Evidence that points the other way (ch26 필수 "충돌 요인"): listed apart from the supporting
 * facts so a high score cannot hide it. Observations only.
 */
export function conflicts(x: ConflictInput): string[] {
  const out: string[] = [];
  const above20 = x.sma20 != null && x.close >= x.sma20;
  if (above20 && ((x.slope60 ?? 0) < 0 || (x.slope200 ?? 0) < 0))
    out.push(
      `20일선 위지만 ${[(x.slope60 ?? 0) < 0 ? "60일선" : "", (x.slope200 ?? 0) < 0 ? "200일선" : ""].filter(Boolean).join("·")} 기울기는 하락`,
    );
  for (const w of [20, 60] as const) {
    const ex = x.rs[w].excess;
    const ab = x.change[w];
    if (ex != null && ab != null && ex > 0 && ab < 0)
      out.push(`${w}거래일 RS는 양(+)이지만 절대 수익률은 ${pctS(ab)} — 시장보다 덜 하락했을 뿐 가격은 하락`);
  }
  const r5 = x.rs[5].excess;
  const r60 = x.rs[60].excess;
  if (r5 != null && r60 != null && r5 > 0 && r60 < 0) out.push("단기(5일) RS는 강하지만 60일 RS는 약함 — 단기 반등일 수 있음");
  if (r5 != null && r60 != null && r5 < 0 && r60 > 0) out.push("60일 RS는 강하지만 최근 5일 RS는 약함 — 주도력 약화 여부 확인");
  if ((x.change1d ?? 0) > 0 && x.volumeRatio != null && x.volumeRatio < 0.7)
    out.push(`상승 마감이지만 거래량은 평균의 ${x.volumeRatio.toFixed(1)}배 — 참여가 적은 상승`);
  if (x.volumeRatio != null && x.volumeRatio >= 2 && x.closeLocation != null && x.closeLocation < 1 / 3)
    out.push("거래량은 크지만 종가가 일중 하단 — 매도 물량과 부딪힌 흔적");
  if (x.isNewHigh && (r60 ?? 0) <= 0) out.push("52주 종가 신고가지만 60일 RS는 0 이하 — 신고가 ≠ 주도주");
  if ((x.code === "A" || x.code === "B") && (x.structure === "down" || x.structure === "weakening"))
    out.push("이동평균 위치는 A·B지만 스윙 구조는 하락·약화");
  if ((x.code === "A" || x.code === "B") && x.stage === "hold") out.push("종목 위치는 양호하지만 시장 단계는 '신규 매수 보류'");
  if ((x.code === "A" || x.code === "B") && x.sectorStance === "Underweight") out.push("종목 위치는 양호하지만 업종은 하위권");
  if (x.tradingValueTrend != null && x.tradingValueTrend < 0.7 && above20)
    out.push(`최근 5일 거래대금이 20일 중앙값의 ${Math.round(x.tradingValueTrend * 100)}% — 관심 감소`);
  return out;
}
