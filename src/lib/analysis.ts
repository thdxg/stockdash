// Daily trend analysis: turns price history into scores, sector stances and
// stock picks. Everything here is deterministic and explainable: each score
// comes with the reasons that produced it.

import type { History } from "./market-data";
import { change, macd, rsi, sma, volatility } from "./indicators";

export type Signal = "Strong Buy" | "Buy" | "Hold" | "Reduce" | "Avoid";
export type Stance = "Overweight" | "Neutral" | "Underweight";

export type ScoreParts = {
  trend: number; // /30
  momentum: number; // /25
  rsi: number; // /15
  macd: number; // /15
  highs: number; // /10
  volume: number; // /5
};

export const SCORE_MAX: Record<keyof ScoreParts, number> = {
  trend: 30,
  momentum: 25,
  rsi: 15,
  macd: 15,
  highs: 10,
  volume: 5,
};

export type Metrics = {
  price: number;
  change1d: number | null;
  change1w: number | null;
  change1m: number | null;
  change3m: number | null;
  change6m: number | null;
  changeYtd: number | null;
  sma20: number | null;
  sma50: number | null;
  sma200: number | null;
  rsi: number | null;
  macdHist: number | null;
  macdRising: boolean;
  high52: number;
  low52: number;
  fromHigh: number; // fraction below 52w high (<= 0)
  vol20: number | null; // annualized
  volumeRatio: number | null; // last volume / 20d average
  rs3m: number | null; // 3m return minus benchmark 3m return
  rs1m: number | null;
};

export type StockAnalysis = Metrics & {
  symbol: string;
  name: string;
  currency: string;
  sectorId: string | null;
  sectorName: string | null;
  technicalScore: number; // 0-100, the stock on its own
  score: number; // 0-100, blended with its sector's score
  parts: ScoreParts;
  signal: Signal;
  reasons: string[];
  risks: string[];
  spark: number[];
};

export type SectorAnalysis = Metrics & {
  id: string;
  name: string;
  etf: string;
  score: number;
  stance: Stance;
  rank: number;
  breadth: number | null; // share of constituents above their 50-day average
  avgStockScore: number | null;
  reasons: string[];
  spark: number[];
};

const pct = (x: number) => `${x >= 0 ? "+" : ""}${(x * 100).toFixed(1)}%`;
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const lerp = (x: number, x0: number, x1: number, max: number) =>
  clamp(((x - x0) / (x1 - x0)) * max, 0, max);

function ytdChange(h: History): number | null {
  const year = new Date(h.marketTime * 1000).getUTCFullYear();
  const startIdx = h.bars.findIndex((b) => new Date(b.t * 1000).getUTCFullYear() === year);
  if (startIdx <= 0) return null;
  const base = h.bars[startIdx - 1].c; // last close of the prior year
  return h.bars[h.bars.length - 1].c / base - 1;
}

export function computeMetrics(h: History, bench?: History): Metrics {
  const closes = h.bars.map((b) => b.c);
  const vols = h.bars.map((b) => b.v);
  const last = closes[closes.length - 1];
  const window = h.bars.slice(-252);
  const high52 = Math.max(...window.map((b) => b.h));
  const low52 = Math.min(...window.map((b) => b.l));
  const m = macd(closes);
  const avgVol = sma(vols.slice(0, -1), 20);
  const benchCloses = bench?.bars.map((b) => b.c);
  const c3 = change(closes, 63);
  const c1 = change(closes, 21);
  const b3 = benchCloses ? change(benchCloses, 63) : null;
  const b1 = benchCloses ? change(benchCloses, 21) : null;

  return {
    price: last,
    change1d: change(closes, 1),
    change1w: change(closes, 5),
    change1m: c1,
    change3m: c3,
    change6m: change(closes, 126),
    changeYtd: ytdChange(h),
    sma20: sma(closes, 20),
    sma50: sma(closes, 50),
    sma200: sma(closes, 200),
    rsi: rsi(closes),
    macdHist: m?.histogram ?? null,
    macdRising: m ? m.histogram > m.prevHistogram : false,
    high52,
    low52,
    fromHigh: last / high52 - 1,
    vol20: volatility(closes),
    volumeRatio: avgVol && avgVol > 0 ? vols[vols.length - 1] / avgVol : null,
    rs3m: c3 != null && b3 != null ? c3 - b3 : null,
    rs1m: c1 != null && b1 != null ? c1 - b1 : null,
  };
}

function scoreStock(m: Metrics, bench: string) {
  const reasons: string[] = [];
  const risks: string[] = [];

  // Trend (30): where price sits relative to its moving averages.
  let trend = 0;
  if (m.sma50 != null) {
    if (m.price > m.sma50) {
      trend += 10;
      reasons.push("주가가 50일 이동평균 위");
    } else risks.push("주가가 50일 이동평균 아래");
  }
  if (m.sma200 != null) {
    if (m.price > m.sma200) {
      trend += 10;
      reasons.push("장기 상승 추세 (200일 이동평균 위)");
    } else risks.push("장기 하락 추세 (200일 이동평균 아래)");
  }
  if (m.sma50 != null && m.sma200 != null) {
    if (m.sma50 > m.sma200) {
      trend += 10;
      reasons.push("50일선이 200일선 위 (골든크로스 국면)");
    } else risks.push("50일선이 200일선 아래 (데드크로스 국면)");
  }

  // Momentum (25): 3-month return relative to the market benchmark.
  let momentum = 12.5;
  if (m.rs3m != null) {
    momentum = lerp(m.rs3m, -0.15, 0.15, 25);
    if (m.rs3m > 0.05) reasons.push(`3개월간 ${bench} 대비 ${pct(m.rs3m)} 초과 수익`);
    else if (m.rs3m < -0.05) risks.push(`3개월간 ${bench} 대비 ${pct(-m.rs3m).slice(1)} 부진`);
  }

  // RSI (15): rewards healthy momentum, penalizes stretched readings.
  let rsiPts = 7;
  if (m.rsi != null) {
    const r = m.rsi;
    if (r >= 45 && r <= 65) rsiPts = 15;
    else if (r > 65 && r <= 72) rsiPts = 10;
    else if (r >= 35 && r < 45) rsiPts = 9;
    else if (r > 72 && r <= 80) rsiPts = 4;
    else if (r >= 30 && r < 35) rsiPts = 6;
    else if (r < 30) rsiPts = 8;
    else rsiPts = 0;
    if (r > 72) risks.push(`과매수 (RSI ${r.toFixed(0)})`);
    if (r < 30) reasons.push(`과매도 (RSI ${r.toFixed(0)}): 반등 후보`);
  }

  // MACD (15): direction and acceleration of short-term momentum.
  let macdPts = 7;
  if (m.macdHist != null) {
    macdPts = (m.macdHist > 0 ? 9 : 0) + (m.macdRising ? 6 : 0);
    if (m.macdHist > 0 && m.macdRising) reasons.push("MACD 상승 신호, 모멘텀 가속");
    else if (m.macdHist < 0 && !m.macdRising) risks.push("MACD 하락 신호, 모멘텀 약화");
  }

  // Proximity to 52-week high (10): leaders tend to make new highs.
  let highs = 0;
  if (m.fromHigh >= -0.05) {
    highs = 10;
    reasons.push("52주 신고가 대비 5% 이내");
  } else if (m.fromHigh >= -0.1) highs = 7;
  else if (m.fromHigh >= -0.2) highs = 4;
  else risks.push(`52주 고점 대비 ${pct(-m.fromHigh).slice(1)} 하락`);

  // Volume (5): accumulation vs distribution on the latest session.
  let volume = 2;
  if (m.volumeRatio != null && m.change1d != null && m.volumeRatio > 1.2) {
    if (m.change1d > 0) {
      volume = 5;
      reasons.push(`평균 대비 ${m.volumeRatio.toFixed(1)}배 거래량 동반 상승`);
    } else {
      volume = 0;
      risks.push(`평균 대비 ${m.volumeRatio.toFixed(1)}배 거래량 동반 하락`);
    }
  }

  if (m.vol20 != null && m.vol20 > 0.6) risks.push(`높은 변동성 (연환산 ${(m.vol20 * 100).toFixed(0)}%)`);

  const parts: ScoreParts = { trend, momentum, rsi: rsiPts, macd: macdPts, highs, volume };
  const total = Object.values(parts).reduce((a, b) => a + b, 0);
  return { parts, total: Math.round(total), reasons, risks };
}

/**
 * Maps a score to a signal. In a Risk-Off market the bar for buying is raised
 * by 10 points: even good charts fail more often when the tide is going out.
 */
export function toSignal(score: number, regime?: Regime["label"]): Signal {
  const bump = regime === "Risk-Off" ? 10 : 0;
  if (score >= 75 + bump) return "Strong Buy";
  if (score >= 60 + bump) return "Buy";
  if (score >= 45) return "Hold";
  if (score >= 30) return "Reduce";
  return "Avoid";
}

const SECTOR_WEIGHT = 0.15;

export function analyzeStock(
  h: History,
  bench: History | undefined,
  sector: { id: string; name: string; score: number } | null,
  opts: { benchLabel: string; name?: string },
): StockAnalysis {
  const m = computeMetrics(h, bench);
  const s = scoreStock(m, opts.benchLabel);
  const score = sector
    ? Math.round(s.total * (1 - SECTOR_WEIGHT) + sector.score * SECTOR_WEIGHT)
    : s.total;
  if (sector && sector.score >= 60) s.reasons.push(`주도 섹터 소속 (${sector.name})`);
  if (sector && sector.score < 40) s.risks.push(`부진 섹터 소속 (${sector.name})`);
  return {
    ...m,
    symbol: h.symbol,
    name: opts.name ?? h.name,
    currency: h.currency,
    sectorId: sector?.id ?? null,
    sectorName: sector?.name ?? null,
    technicalScore: s.total,
    score,
    parts: s.parts,
    signal: toSignal(score),
    reasons: s.reasons,
    risks: s.risks,
    spark: h.bars.slice(-30).map((b) => b.c),
  };
}

export function analyzeSector(
  def: { id: string; name: string; etf: string },
  etf: History,
  bench: History | undefined,
  constituents: Metrics[],
  constituentScores: number[],
  benchLabel: string,
): Omit<SectorAnalysis, "rank" | "stance"> {
  const m = computeMetrics(etf, bench);
  const reasons: string[] = [];

  const withSma = constituents.filter((c) => c.sma50 != null);
  const breadth = withSma.length
    ? withSma.filter((c) => c.price > (c.sma50 as number)).length / withSma.length
    : null;
  const avgStockScore = constituentScores.length
    ? constituentScores.reduce((a, b) => a + b, 0) / constituentScores.length
    : null;

  // Relative momentum (40)
  const mom =
    (m.rs1m != null ? lerp(m.rs1m, -0.06, 0.06, 15) : 7.5) +
    (m.rs3m != null ? lerp(m.rs3m, -0.12, 0.12, 25) : 12.5);
  if (m.rs3m != null)
    reasons.push(
      `3개월간 ${benchLabel} 대비 ${pct(Math.abs(m.rs3m)).slice(1)} ${m.rs3m >= 0 ? "초과 수익" : "부진"}`,
    );
  // Trend (25)
  let trend = 0;
  if (m.sma50 != null && m.price > m.sma50) trend += 10;
  if (m.sma200 != null && m.price > m.sma200) trend += 10;
  if (m.sma50 != null && m.sma200 != null && m.sma50 > m.sma200) trend += 5;
  reasons.push(
    trend >= 20 ? "섹터 ETF 상승 추세 확인" : trend <= 5 ? "섹터 ETF 하락 추세" : "혼조세",
  );
  // Breadth (25)
  const breadthPts = breadth != null ? breadth * 25 : 12.5;
  if (breadth != null) reasons.push(`편입 종목의 ${Math.round(breadth * 100)}%가 50일 이동평균 위`);
  // RSI sanity (10)
  let rsiPts = 5;
  if (m.rsi != null) {
    rsiPts = m.rsi >= 45 && m.rsi <= 68 ? 10 : m.rsi > 75 || m.rsi < 30 ? 2 : 6;
    if (m.rsi > 72) reasons.push(`단기 과열 (RSI ${m.rsi.toFixed(0)})`);
  }

  return {
    ...m,
    ...def,
    score: Math.round(mom + trend + breadthPts + rsiPts),
    breadth,
    avgStockScore,
    reasons,
    spark: etf.bars.slice(-30).map((b) => b.c),
  };
}

export function assignStances(
  sectors: Omit<SectorAnalysis, "rank" | "stance">[],
): SectorAnalysis[] {
  const sorted = [...sectors].sort((a, b) => b.score - a.score);
  return sorted.map((s, i) => {
    let stance: Stance = "Neutral";
    if (i < 3 && s.score >= 55) stance = "Overweight";
    else if (i >= sorted.length - 3 && s.score < 50) stance = "Underweight";
    return { ...s, rank: i + 1, stance };
  });
}

export type Regime = {
  label: "Risk-On" | "Neutral" | "Risk-Off";
  score: number; // -100..100
  points: { label: string; good: boolean | null }[];
};

export function assessRegime(
  spy: Metrics | undefined,
  vol: { value: number; label: string } | undefined,
  breadth: number | null,
  benchLabel: string,
): Regime {
  const vix = vol?.value;
  const points: Regime["points"] = [];
  let s = 0;
  if (spy?.sma200 != null) {
    const ok = spy.price > spy.sma200;
    s += ok ? 30 : -30;
    points.push({ label: `${benchLabel}: ${ok ? "200일 이동평균 위" : "200일 이동평균 아래"}`, good: ok });
  }
  if (spy?.sma50 != null) {
    const ok = spy.price > spy.sma50;
    s += ok ? 20 : -20;
    points.push({ label: `${benchLabel}: ${ok ? "50일 이동평균 위" : "50일 이동평균 아래"}`, good: ok });
  }
  if (vix != null) {
    const lvl = vix < 15 ? "안정" : vix < 20 ? "보통" : vix < 30 ? "상승" : "공포 구간";
    const good = vix < 20 ? true : vix >= 30 ? false : null;
    s += vix < 15 ? 25 : vix < 20 ? 10 : vix < 30 ? -15 : -35;
    points.push({ label: `${vol?.label} ${vix.toFixed(1)}: 변동성 ${lvl}`, good });
  }
  if (breadth != null) {
    const good = breadth >= 0.6 ? true : breadth < 0.4 ? false : null;
    s += (breadth - 0.5) * 50;
    points.push({ label: `추적 종목의 ${Math.round(breadth * 100)}%가 50일 이동평균 위`, good });
  }
  const score = Math.round(clamp(s, -100, 100));
  return { label: score >= 30 ? "Risk-On" : score <= -30 ? "Risk-Off" : "Neutral", score, points };
}

// Korean display labels. Internal values stay in English.
export const SIGNAL_KO: Record<Signal, string> = {
  "Strong Buy": "적극 매수",
  Buy: "매수",
  Hold: "보유",
  Reduce: "비중 축소",
  Avoid: "회피",
};

export const STANCE_KO: Record<Stance, string> = {
  Overweight: "비중 확대",
  Neutral: "중립",
  Underweight: "비중 축소",
};

export const REGIME_KO: Record<Regime["label"], string> = {
  "Risk-On": "위험 선호",
  Neutral: "중립",
  "Risk-Off": "위험 회피",
};
