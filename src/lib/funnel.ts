// Selection funnel (스크리너), chart judgement layer: ch12 선정 흐름 (market → sector
// → stock), ch14 기본 필터 (common stock, tradable, enough history, liquidity),
// ch13 A–F position, ch25 wait flags (events, trading risk), ch16 volatility and
// ch03 stop distance. Pure: the snapshot supplies one row per universe stock.
//
// Every cutoff is a 가정값 (the book's numbers are illustrative): each one can be
// overridden from /screener's query string, and every stage reports how many
// stocks are left and why the others were removed.

import type { StockAnalysis } from "./analysis";
import type { MaPositionCode } from "./ma-position";
import type { MarketId } from "./universe";

export const FUNNEL_ASSUMED = {
  /** ch13/ch14: SMA200 needs 200 confirmed bars (신규상장 제외). */
  minBars: 200,
  /** ch12: RS window (trading days) and minimum percentile within the market universe. */
  rsWindow: 60,
  minMarketRsPct: 70,
  /** ch14/ch07: liquidity. 20-day median daily trading value (close × volume) at least… */
  minTradingValue: { kr: 3_000_000_000, us: 10_000_000 } as Record<MarketId, number>,
  /** …and the last 5 days' mean ÷ the 20-day median at least this (interest not drying up). */
  minValueRatio: 0.7,
  /** ch12: RS percentile within the stock's sector (or industry) peer group. */
  minSectorRsPct: 50,
  /** Peer groups smaller than this are not ranked (the stage is passed, with a note). */
  minPeerGroup: 3,
  /** ch13: position types kept for new buys. */
  allowedTypes: ["A", "B"] as MaPositionCode[],
  /** ch16: ATR(14) as % of the close, at most. */
  maxAtrPct: 5,
  /** ch03: distance from the close to the first structural stop candidate, at most (%). */
  maxStopPct: 10,
};

export type FunnelParams = {
  minBars: number;
  minMarketRsPct: number;
  minTradingValue: number;
  minValueRatio: number;
  minSectorRsPct: number;
  allowedTypes: MaPositionCode[];
  maxAtrPct: number;
  maxStopPct: number;
};

export function defaultFunnelParams(market: MarketId): FunnelParams {
  const a = FUNNEL_ASSUMED;
  return {
    minBars: a.minBars,
    minMarketRsPct: a.minMarketRsPct,
    minTradingValue: a.minTradingValue[market],
    minValueRatio: a.minValueRatio,
    minSectorRsPct: a.minSectorRsPct,
    allowedTypes: [...a.allowedTypes],
    maxAtrPct: a.maxAtrPct,
    maxStopPct: a.maxStopPct,
  };
}

const TYPES: MaPositionCode[] = ["A", "B", "C", "D", "E", "F", "watch", "ignore", "na"];

/** Valid range per numeric cutoff (query string and saved settings). */
const RANGES: Record<Exclude<keyof FunnelParams, "allowedTypes">, [number, number]> = {
  minBars: [0, 1000],
  minMarketRsPct: [0, 100],
  minTradingValue: [0, 1e13],
  minValueRatio: [0, 10],
  minSectorRsPct: [0, 100],
  maxAtrPct: [0, 100],
  maxStopPct: [0, 100],
};
export const FUNNEL_LABEL: Record<keyof FunnelParams, string> = {
  minBars: "최소 확정 일봉",
  minMarketRsPct: "시장 내 RS 백분위 ≥",
  minTradingValue: "거래대금 20일 중앙값 ≥",
  minValueRatio: "거래대금 5일 평균 ÷ 20일 중앙값 ≥",
  minSectorRsPct: "업종 내 RS 백분위 ≥",
  allowedTypes: "허용 위치 유형",
  maxAtrPct: "ATR% ≤",
  maxStopPct: "손절 후보까지 거리(%) ≤",
};
export const FUNNEL_NUMERIC_KEYS = Object.keys(RANGES) as (keyof typeof RANGES)[];

/** Cutoffs the owner saved for one market (settings): only the keys that differ from the 가정값. */
export type FunnelOverrides = Partial<FunnelParams>;

/** Sanitize stored/posted overrides: drop invalid values and values equal to the default. */
export function cleanFunnelOverrides(market: MarketId, raw: unknown): FunnelOverrides {
  const d = defaultFunnelParams(market);
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const out: FunnelOverrides = {};
  for (const k of FUNNEL_NUMERIC_KEYS) {
    const v = o[k];
    const [min, max] = RANGES[k];
    if (typeof v === "number" && Number.isFinite(v) && v >= min && v <= max && v !== d[k]) out[k] = v;
  }
  if (Array.isArray(o.allowedTypes)) {
    const list = o.allowedTypes.filter((t): t is MaPositionCode => TYPES.includes(t as MaPositionCode));
    if (list.length && list.join(",") !== d.allowedTypes.join(",")) out.allowedTypes = list;
  }
  return out;
}

/**
 * Cutoffs for one view: the 가정값, then the owner's saved settings (`saved`), then any
 * query-string values (this view only). `changed` = keys that differ from the 가정값,
 * `fromQuery` = keys the query string set.
 */
export function parseFunnelParams(
  market: MarketId,
  q: Record<string, string | string[] | undefined>,
  saved: FunnelOverrides = {},
): { params: FunnelParams; changed: string[]; fromQuery: string[]; saved: string[] } {
  const d = defaultFunnelParams(market);
  const p: FunnelParams = { ...d, ...cleanFunnelOverrides(market, saved) };
  const savedKeys = Object.keys(cleanFunnelOverrides(market, saved));
  const fromQuery: string[] = [];
  const one = (k: string) => {
    const v = q[k];
    return Array.isArray(v) ? v[0] : v;
  };
  for (const k of FUNNEL_NUMERIC_KEYS) {
    const raw = one(k);
    if (raw == null || raw === "") continue;
    const n = Number(raw);
    const [min, max] = RANGES[k];
    if (Number.isFinite(n) && n >= min && n <= max && n !== p[k]) {
      p[k] = n;
      fromQuery.push(k);
    }
  }
  const types = one("allowedTypes");
  if (types) {
    const list = types.split(",").filter((t): t is MaPositionCode => TYPES.includes(t as MaPositionCode));
    if (list.length && list.join(",") !== p.allowedTypes.join(",")) {
      p.allowedTypes = list;
      fromQuery.push("allowedTypes");
    }
  }
  const changed = [
    ...FUNNEL_NUMERIC_KEYS.filter((k) => p[k] !== d[k]),
    ...(p.allowedTypes.join(",") !== d.allowedTypes.join(",") ? ["allowedTypes"] : []),
  ];
  return { params: p, changed, fromQuery, saved: savedKeys };
}

/** One universe stock as the funnel sees it (built by the snapshot). */
export type FunnelRow = {
  symbol: string;
  name: string;
  sectorId: string | null;
  sectorName: string | null;
  /** Raw industry / GICS sector (peer group when there is no sector id). */
  industry: string | null;
  common: boolean;
  /** null = 미확인 (no trading-status source). */
  halted: boolean | null;
  managed: boolean | null;
  /** Confirmed bars stored (0 = no price data). */
  bars: number;
  /** Last stored date when it lags the market's latest date. */
  staleD: string | null;
  /** 20-day median and last-5-day mean of close × volume (confirmed bars). */
  tv20: number | null;
  tv5: number | null;
  /** Confirmed-close return over FUNNEL_ASSUMED.rsWindow sessions. */
  ret: number | null;
  /** Market RS percentile over the same window (whole universe). */
  rsPct: number | null;
  position: MaPositionCode | null;
  atrPct: number | null;
  /** Distance close → first structural stop candidate, % (null = no candidate below). */
  stopPct: number | null;
  /** Events layer consulted? null = not consulted (공시 미조회). */
  eventCoverage: "checked" | "partial" | "unknown" | null;
  eventFlags: string[];
  /**
   * Watch-list / held stock outside the universe (owner's view only). Ranked
   * against the universe, never part of it: it does not change anyone else's
   * percentile.
   */
  personal?: boolean;
};

export type FunnelStageId = "basic" | "marketRs" | "value" | "sectorRs" | "position" | "events" | "risk";

export type FunnelRemoval = { symbol: string; name: string; reason: string; personal?: true };

export type FunnelStage = {
  id: FunnelStageId;
  label: string;
  chapter: string;
  rule: string;
  before: number;
  after: number;
  /** Universe rows and the owner's personal rows; only the former are in before/after/reasons. */
  removed: FunnelRemoval[];
  /** Reason → count (for the summary line). */
  reasons: { reason: string; n: number }[];
  notes: string[];
};

export type FunnelResult = {
  params: FunnelParams;
  stages: FunnelStage[];
  survivors: string[];
  /** Sector RS percentile per symbol (peer group), for display. */
  sectorRsPct: Record<string, number | null>;
};

const pct0 = (x: number) => `${x.toFixed(0)}%`;
export const fmtValue = (v: number, market: MarketId) =>
  market === "kr" ? `${(v / 1e8).toLocaleString("ko-KR", { maximumFractionDigits: 0 })}억원` : `$${(v / 1e6).toLocaleString("en-US", { maximumFractionDigits: 1 })}M`;

/** Percentile of `r` against a population it is not part of. */
export function percentileAgainst(pop: number[], r: number): number | null {
  if (pop.length < 2) return null;
  const lower = pop.filter((x) => x < r).length;
  const ties = pop.filter((x) => x === r).length;
  return ((lower + ties / 2) / pop.length) * 100;
}

function percentiles(vals: { sym: string; r: number }[]): Map<string, number> {
  const n = vals.length;
  const m = new Map<string, number>();
  if (n < 2) return m;
  for (const v of vals) {
    const lower = vals.filter((x) => x.r < v.r).length;
    const ties = vals.filter((x) => x.r === v.r).length - 1;
    m.set(v.sym, ((lower + ties / 2) / (n - 1)) * 100);
  }
  return m;
}

export function runFunnel(rows: FunnelRow[], market: MarketId, params: FunnelParams = defaultFunnelParams(market)): FunnelResult {
  const stages: FunnelStage[] = [];
  let alive = rows;
  // Counts describe the population: 유니버스 밖 관심·보유 rows are filtered along but not counted.
  const size = (list: FunnelRow[]) => list.filter((r) => !r.personal).length;
  const stage = (
    id: FunnelStageId,
    label: string,
    chapter: string,
    rule: string,
    check: (r: FunnelRow) => string | null,
    notes: string[] = [],
  ) => {
    const removed: FunnelRemoval[] = [];
    const kept: FunnelRow[] = [];
    for (const r of alive) {
      const why = check(r);
      if (why) removed.push({ symbol: r.symbol, name: r.name, reason: why, ...(r.personal ? { personal: true as const } : {}) });
      else kept.push(r);
    }
    const counts = new Map<string, number>();
    for (const x of removed) {
      if (x.personal) continue;
      const key = x.reason.replace(/\s*\(.*\)$/, "");
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    stages.push({
      id,
      label,
      chapter,
      rule,
      before: size(alive),
      after: size(kept),
      removed,
      reasons: Array.from(counts, ([reason, n]) => ({ reason, n })).sort((a, b) => b.n - a.n),
      notes,
    });
    alive = kept;
  };

  // 1) 기본 필터 (ch14): what cannot be judged or traded with the book's tools.
  stage("basic", "기본 필터", "ch14", `보통주 · 거래정지·관리종목 아님 · 확정 일봉 ${params.minBars}개 이상 · 가격 최신`, (r) => {
    if (r.bars === 0) return "가격 데이터 없음 (백필 대기·조회 실패)";
    if (!r.common) return "보통주 아님 (우선주·스팩·ETF)";
    if (r.halted) return "거래정지";
    if (r.managed) return "관리종목";
    if (r.staleD) return `가격 미갱신 (마지막 ${r.staleD})`;
    if (r.bars < params.minBars) return `상장 ${params.minBars}거래일 미만 (확정 일봉 ${r.bars}개)`;
    return null;
  }, market === "kr" ? [] : ["미국: 거래정지·관리종목 자동 조회 소스 없음 (지수 편입 종목으로 한정)"]);

  // 2) 시장 내 RS 순위 (ch12).
  stage("marketRs", "시장 내 RS", "ch12", `${FUNNEL_ASSUMED.rsWindow}일 수익률 백분위 ≥ ${params.minMarketRsPct} (유니버스 전체 기준)`, (r) =>
    r.rsPct == null ? "RS 산출 불가" : r.rsPct < params.minMarketRsPct ? `RS 백분위 미달 (${pct0(r.rsPct)})` : null,
  );

  // 3) 거래대금 (ch07, ch14): absolute level and the change against the 20-day median.
  stage(
    "value",
    "거래대금",
    "ch07·ch14",
    `20일 중앙값 ≥ ${fmtValue(params.minTradingValue, market)} · 최근 5일 평균 ÷ 20일 중앙값 ≥ ${params.minValueRatio}`,
    (r) => {
      if (r.tv20 == null || r.tv5 == null) return "거래대금 산출 불가";
      if (r.tv20 < params.minTradingValue) return `거래대금 부족 (20일 중앙값 ${fmtValue(r.tv20, market)})`;
      const ratio = r.tv20 > 0 ? r.tv5 / r.tv20 : 0;
      if (ratio < params.minValueRatio) return `거래대금 감소 (5일/20일 ${ratio.toFixed(2)})`;
      return null;
    },
    ["거래대금 = 종가 × 거래량 근사 (KRX 정규장 거래량 기준)"],
  );

  // 4) 업종 내 RS (ch12): within the sector (or the raw industry when unmapped), over the whole universe.
  const groupOf = (r: FunnelRow) => (r.sectorId ? `s:${r.sectorId}` : r.industry ? `i:${r.industry}` : null);
  const groups = new Map<string, { sym: string; r: number }[]>();
  for (const r of rows) {
    const g = groupOf(r);
    if (!g || r.ret == null || r.bars === 0 || r.staleD || r.personal) continue;
    (groups.get(g) ?? groups.set(g, []).get(g)!).push({ sym: r.symbol, r: r.ret });
  }
  const sectorRsPct: Record<string, number | null> = {};
  const groupSize = new Map<string, number>();
  for (const [g, vals] of groups) {
    groupSize.set(g, vals.length);
    for (const [sym, p] of percentiles(vals)) sectorRsPct[sym] = p;
  }
  for (const r of rows) {
    const g = groupOf(r);
    if (r.personal && g && r.ret != null) sectorRsPct[r.symbol] = percentileAgainst((groups.get(g) ?? []).map((x) => x.r), r.ret);
  }
  let smallGroups = 0;
  stage(
    "sectorRs",
    "업종 내 RS",
    "ch12",
    `같은 업종(섹터 매핑, 없으면 원 업종) 안 ${FUNNEL_ASSUMED.rsWindow}일 수익률 백분위 ≥ ${params.minSectorRsPct}`,
    (r) => {
      const g = groupOf(r);
      if (!g) {
        smallGroups++;
        return null;
      }
      if ((groupSize.get(g) ?? 0) < FUNNEL_ASSUMED.minPeerGroup) {
        smallGroups++;
        return null;
      }
      const p = sectorRsPct[r.symbol];
      if (p == null) return "업종 내 RS 산출 불가";
      return p < params.minSectorRsPct ? `업종 내 RS 미달 (${pct0(p)})` : null;
    },
  );
  if (smallGroups) stages[stages.length - 1].notes.push(`업종 정보가 없거나 비교 종목 ${FUNNEL_ASSUMED.minPeerGroup}개 미만인 ${smallGroups}종목은 통과 처리`);

  // 5) A–F 위치 (ch13).
  stage("position", "A~F 위치", "ch13", `허용 유형: ${params.allowedTypes.join("·")}`, (r) =>
    r.position && params.allowedTypes.includes(r.position) ? null : `위치 유형 제외 (${r.position ?? "판정 불가"})`,
  );

  // 6) 이벤트·공시 (ch25, outside-layer facts read only).
  let unknown = 0;
  stage("events", "이벤트·공시", "ch25", "공시·실적 이벤트 임박, 투자경고·위험 등 거래 위험 플래그 제거 (미확인은 남기고 표시)", (r) => {
    if (r.eventFlags.length) return r.eventFlags.join("·");
    if (r.eventCoverage !== "checked") unknown++;
    return null;
  });
  if (unknown) stages[stages.length - 1].notes.push(`공시 미확인·미조회 ${unknown}종목은 제거하지 않고 '공시 미확인' 표시`);

  // 7) 변동성·손절 거리 (ch16, ch03).
  stage("risk", "변동성·손절 거리", "ch16·ch03", `ATR% ≤ ${params.maxAtrPct}% · 첫 구조적 손절 후보까지 ≤ ${params.maxStopPct}%`, (r) => {
    if (r.atrPct == null) return "ATR 산출 불가";
    if (r.atrPct > params.maxAtrPct) return `변동성 과다 (ATR ${r.atrPct.toFixed(1)}%)`;
    if (r.stopPct == null) return "구조적 손절 후보 없음";
    if (r.stopPct > params.maxStopPct) return `손절 거리 과다 (${r.stopPct.toFixed(1)}%)`;
    return null;
  });

  return { params, stages, survivors: alive.map((r) => r.symbol), sectorRsPct };
}

/** Stage 1–5 survivors (no events needed): who the events layer is consulted for. */
export function preEventSurvivors(rows: FunnelRow[], market: MarketId, params: FunnelParams = defaultFunnelParams(market)): string[] {
  const r = runFunnel(rows, market, params);
  const removedLater = r.stages.filter((s) => s.id === "events" || s.id === "risk").flatMap((s) => s.removed.map((x) => x.symbol));
  return [...r.survivors, ...removedLater];
}

/** Funnel row from an analysed stock plus universe/price facts. */
export function funnelRow(
  a: StockAnalysis | null,
  base: Omit<FunnelRow, "ret" | "rsPct" | "position" | "atrPct" | "stopPct" | "eventCoverage" | "eventFlags"> & { ret: number | null },
): FunnelRow {
  const stop = a ? (a.pullback?.candidate ? a.pullback.low : a.swingLow) : null;
  const stopPct = a && stop != null && stop < a.close ? ((a.close - stop) / a.close) * 100 : null;
  const flags = a ? a.decision.flags.filter((f) => f.id === "event" || f.id === "tradingRisk").map((f) => f.label) : [];
  if (a?.events?.risk.some((t) => t.state === "yes" && (t.id === "halted" || t.id === "managed" || t.id === "alert"))) flags.push("거래 위험 지정");
  return {
    ...base,
    rsPct: a ? a.rsPct[FUNNEL_ASSUMED.rsWindow as 60] : null,
    position: a ? a.position.code : null,
    atrPct: a?.atrPct != null ? a.atrPct * 100 : null,
    stopPct,
    eventCoverage: a?.events ? a.events.coverage : null,
    eventFlags: Array.from(new Set(flags)),
  };
}
