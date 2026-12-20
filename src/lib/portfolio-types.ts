// Shared types and constants for the private operations side (settings, plans,
// positions, journal, watchlist). Pure module: safe to import from client components.

export type Market = "kr" | "us";

export const MARKET_LABEL: Record<Market, string> = { kr: "한국", us: "미국" };
export const MARKET_CURRENCY: Record<Market, "KRW" | "USD"> = { kr: "KRW", us: "USD" };

/** KRX tickers end in .KS / .KQ; everything else is treated as a US listing. */
export function marketOf(symbol: string): Market {
  return /\.(KS|KQ)$/i.test(symbol.trim()) ? "kr" : "us";
}

export function normalizeSymbol(raw: string): string {
  const s = raw.trim().toUpperCase();
  // A bare 6-digit KRX code defaults to KOSPI (.KS); the owner can type .KQ explicitly.
  if (/^\d{6}$/.test(s)) return `${s}.KS`;
  return s;
}

export type MarketCosts = {
  /** Broker commission per side, % of trade value. */
  commissionPct: number;
  /** Tax charged on the sell side, % of trade value. */
  sellTaxPct: number;
  /** Assumed slippage per side, % of trade value. */
  slippagePct: number;
};

export type Account = {
  /** Account equity (평가금액) in the market's currency. */
  equity: number;
  /** Cash available for new buys in the market's currency. */
  cash: number;
};

/**
 * Owner settings. Every number here is an assumption (가정값) taken from the
 * book's illustrative examples, not a validated optimum.
 *
 * Currency model: the KR account (KRW) and the US account (USD) are kept
 * separate. Risk budgets, weights and open-risk limits are computed per account
 * in its own currency. `fxUsdKrw` (entered by hand) is used only for the
 * consolidated totals and the combined journal equity curve.
 */
export type Settings = {
  riskPerTradePct: number;
  maxOpenRiskPct: number;
  maxPositionWeightPct: number;
  /** Refuse a trade whose stop is farther than this from the entry (% of entry). */
  maxStopDistancePct: number;
  /** ATR multiple shown next to the structural stop, for comparison only. */
  atrMultiple: number;
  /** Below this many trades, statistics carry a small-sample warning. */
  minSampleSize: number;
  accounts: Record<Market, Account>;
  fxUsdKrw: number;
  costs: Record<Market, MarketCosts>;
  /** Allow fractional US share quantities (off: whole shares). */
  fractionalUs: boolean;
};

export const DEFAULT_SETTINGS: Settings = {
  riskPerTradePct: 1,
  maxOpenRiskPct: 6,
  maxPositionWeightPct: 20,
  maxStopDistancePct: 15,
  atrMultiple: 2,
  minSampleSize: 30,
  accounts: { kr: { equity: 0, cash: 0 }, us: { equity: 0, cash: 0 } },
  fxUsdKrw: 1400,
  costs: {
    kr: { commissionPct: 0.015, sellTaxPct: 0.2, slippagePct: 0.05 },
    us: { commissionPct: 0, sellTaxPct: 0, slippagePct: 0.05 },
  },
  fractionalUs: false,
};

export function mergeSettings(raw: unknown): Settings {
  const d = DEFAULT_SETTINGS;
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<Settings>;
  const num = (v: unknown, fb: number) => (typeof v === "number" && Number.isFinite(v) ? v : fb);
  const acct = (m: Market): Account => ({
    equity: num(r.accounts?.[m]?.equity, d.accounts[m].equity),
    cash: num(r.accounts?.[m]?.cash, d.accounts[m].cash),
  });
  const cost = (m: Market): MarketCosts => ({
    commissionPct: num(r.costs?.[m]?.commissionPct, d.costs[m].commissionPct),
    sellTaxPct: num(r.costs?.[m]?.sellTaxPct, d.costs[m].sellTaxPct),
    slippagePct: num(r.costs?.[m]?.slippagePct, d.costs[m].slippagePct),
  });
  return {
    riskPerTradePct: num(r.riskPerTradePct, d.riskPerTradePct),
    maxOpenRiskPct: num(r.maxOpenRiskPct, d.maxOpenRiskPct),
    maxPositionWeightPct: num(r.maxPositionWeightPct, d.maxPositionWeightPct),
    maxStopDistancePct: num(r.maxStopDistancePct, d.maxStopDistancePct),
    atrMultiple: num(r.atrMultiple, d.atrMultiple),
    minSampleSize: num(r.minSampleSize, d.minSampleSize),
    accounts: { kr: acct("kr"), us: acct("us") },
    fxUsdKrw: num(r.fxUsdKrw, d.fxUsdKrw),
    costs: { kr: cost("kr"), us: cost("us") },
    fractionalUs: typeof r.fractionalUs === "boolean" ? r.fractionalUs : d.fractionalUs,
  };
}

// ---------------------------------------------------------------------------
// Trade plans (ch26)

export type PlanStatus = "draft" | "active" | "executed" | "cancelled";
export type PlanDecision = "buy" | "watch" | "exclude";
export type CheckState = "met" | "unmet" | "unknown";

export const PLAN_STATUS_LABEL: Record<PlanStatus, string> = {
  draft: "초안",
  active: "실행 대기",
  executed: "체결됨",
  cancelled: "취소",
};

export const DECISION_LABEL: Record<PlanDecision, string> = {
  buy: "매수 검토",
  watch: "관망",
  exclude: "배제",
};

/** The book's 7-step order (ch02/ch26): upper steps gate the lower ones. */
export const CHECKLIST_STEPS = [
  { key: "market", label: "시장 국면", hint: "지수 종가 vs SMA20/60/200, 고저점 구조·기울기 (ch10)" },
  { key: "breadth", label: "시장 폭", hint: "B20/B60/B200, 상승·하락 종목 수, 신고가/신저가 (ch11)" },
  { key: "sector", label: "업종", hint: "주도 업종인가, 업종 RS·거래대금 (ch12)" },
  { key: "rs", label: "종목 상대강도", hint: "기준지수·기간·계산법을 함께 적는다 (ch12)" },
  { key: "ma", label: "이동평균 위치", hint: "A~F 위치 유형 (20/60/200, 종가 ≥ SMA) (ch13)" },
  { key: "risk", label: "손절·수량", hint: "구조적 손절, 수량 = ⌊위험예산 ÷ 주당 위험⌋, 손익비 (ch03)" },
  { key: "execution", label: "실행 조건", hint: "주문 조건·허용 최대 진입가·유효기간·취소 조건 (ch26)" },
] as const;

export type ChecklistKey = (typeof CHECKLIST_STEPS)[number]["key"];
export type Checklist = Partial<Record<ChecklistKey, { state: CheckState; note: string }>>;

export const CHECK_LABEL: Record<CheckState, string> = { met: "충족", unmet: "미충족", unknown: "미확인" };

export const STRATEGIES = [
  "박스 돌파 (ch20)",
  "눌림목 (ch21)",
  "신고가 추세추종 (ch22)",
  "갭·장대양봉 (ch23)",
  "급락 반등 (ch24)",
  "기타",
] as const;

export type Scenarios = { up: string; side: string; down: string };

export type Plan = {
  id: string;
  symbol: string;
  name: string;
  market: Market;
  currency: string;
  strategy: string;
  status: PlanStatus;
  decision: PlanDecision;
  checklist: Checklist;
  entry: number | null;
  maxEntry: number | null;
  stop: number | null;
  stopReason: string;
  targets: number[];
  qty: number | null;
  invalidation: string;
  cancelConditions: string;
  scenarios: Scenarios;
  notes: string;
  positionId: string | null;
  createdAt: string;
  updatedAt: string;
};

// ---------------------------------------------------------------------------
// Positions (ch27)

export type StopChange = { date: string; from: number | null; to: number; reason: string };

export type Position = {
  id: string;
  planId: string | null;
  symbol: string;
  name: string;
  market: Market;
  currency: string;
  strategy: string;
  entryDate: string;
  entryPrice: number;
  initialQty: number;
  qty: number;
  initialStop: number | null;
  plannedStop: number | null;
  stop: number | null;
  stopHistory: StopChange[];
  targets: number[];
  entryFees: number;
  entryReason: string;
  notes: string;
  status: "open" | "closed";
  createdAt: string;
  updatedAt: string;
};

/** A long stop moved below the planned / initial stop widens the risk (ch27). */
export function wasStopWidened(p: Pick<Position, "plannedStop" | "initialStop" | "stopHistory" | "stop">): boolean {
  const ref = p.plannedStop ?? p.initialStop;
  if (ref != null && p.stop != null && p.stop < ref) return true;
  return p.stopHistory.some((h) => h.from != null && h.to < h.from);
}

// ---------------------------------------------------------------------------
// Journal (ch28, ch30)

export type RuleFlag = "met" | "unmet" | "na";

/** Process score (ch30): judged separately from the result. */
export const RULE_KEYS = [
  { key: "plan", label: "사전 계획" },
  { key: "risk", label: "위험 한도" },
  { key: "execution", label: "주문 실행" },
  { key: "record", label: "사후 기록" },
] as const;
export type RuleKey = (typeof RULE_KEYS)[number]["key"];
export type RuleFlags = Partial<Record<RuleKey, RuleFlag>>;

export const RULE_FLAG_LABEL: Record<RuleFlag, string> = { met: "충족", unmet: "미충족", na: "보류" };

/** Failure diagnosis layers (ch30) plus common rule breaks. */
export const MISTAKE_CATEGORIES = [
  "없음 (원칙대로)",
  "확률적 손실 (원칙 준수)",
  "데이터·시점 오류",
  "전략 설계 문제",
  "주문 실행 문제",
  "계획 없이 매수",
  "추격 매수",
  "손절 지연·손절선 하향",
  "과대 수량",
  "조기 청산",
  "기타",
] as const;

export const EXIT_TYPES = ["손절 (무효화)", "추적 손절", "목표 도달", "분할 익절", "시간 재검토", "재량 청산", "기타"] as const;

export type Trade = {
  id: string;
  positionId: string | null;
  planId: string | null;
  symbol: string;
  name: string;
  market: Market;
  currency: string;
  strategy: string;
  entryDate: string;
  entryPrice: number;
  exitDate: string;
  exitPrice: number;
  qty: number;
  fees: number;
  initialStop: number | null;
  plannedRR: number | null;
  realizedPnl: number;
  realizedR: number | null;
  stopWidened: boolean;
  entryReason: string;
  exitReason: string;
  exitType: string;
  ruleFlags: RuleFlags;
  tags: string[];
  mistake: string;
  review: string;
  createdAt: string;
  updatedAt: string;
};

export type WatchItem = {
  symbol: string;
  market: Market;
  name: string;
  note: string;
  addedAt: string;
};

export type ActionResult<T = void> =
  | { ok: true; data: T }
  | { ok: false; error: string; code?: "unauthorized" | "not-configured" | "invalid" | "db" };
