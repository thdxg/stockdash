// Shared types and constants for the private operations side (settings, plans,
// positions, journal, watchlist). Pure module: safe to import from client components.

import { isKrxBareCode } from "./krx-code";
import type { ExitPlan } from "./exits/rules";
import type { HoldCard } from "./hold/rules";
import { DEFAULT_PORTFOLIO_SETTINGS, mergePortfolioSettings, type PortfolioSettings } from "./exposure/settings";
import { DEFAULT_GATE_SETTINGS, mergeGateSettings, type GateSettings } from "./gate/settings";
import { cleanFunnelOverrides, type FunnelOverrides } from "./funnel";

export type Market = "kr" | "us";

export const MARKET_LABEL: Record<Market, string> = { kr: "한국", us: "미국" };
export const MARKET_CURRENCY: Record<Market, "KRW" | "USD"> = { kr: "KRW", us: "USD" };

/** KRX tickers end in .KS / .KQ; everything else is treated as a US listing. */
export function marketOf(symbol: string): Market {
  return /\.(KS|KQ)$/i.test(symbol.trim()) ? "kr" : "us";
}

export function normalizeSymbol(raw: string): string {
  const s = raw.trim().toUpperCase();
  // A bare KRX code defaults to KOSPI (.KS); the owner can type .KQ explicitly.
  if (isKrxBareCode(s)) return `${s}.KS`;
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

export type Currency = "KRW" | "USD";

/** Kiwoom 모의투자 / 실전 (the sync worker's KIWOOM_MODE). */
export type BrokerMode = "mock" | "real";
export const BROKER_MODE_LABEL: Record<BrokerMode, string> = { mock: "모의투자", real: "실전" };
export const isBrokerMode = (x: unknown): x is BrokerMode => x === "mock" || x === "real";

// ---------------------------------------------------------------------------
// Accounts
//
// Three accounts of the one-person firm. The chart rules of 「차트로 결정한다」
// (stops, size, open risk) apply to trades in any of them; the IRP allocation
// limits live in `IrpSettings` and are a separate layer outside the book.

export type AccountId = "irp" | "general-long" | "general-system";
export const ACCOUNT_IDS: AccountId[] = ["irp", "general-long", "general-system"];
/** Where trades, positions and plans without an account (data from before accounts existed) belong. */
export const DEFAULT_ACCOUNT: AccountId = "general-system";

export const ACCOUNT_LABEL: Record<AccountId, string> = {
  irp: "IRP",
  "general-long": "일반-장기",
  "general-system": "일반-시스템",
};
export const ACCOUNT_DESC: Record<AccountId, string> = {
  irp: "퇴직연금. 국내 상장 ETF·안전자산 배분 (위험자산 한도, /irp)",
  "general-long": "일반 계좌 장기 보유",
  "general-system": "일반 계좌 시스템 매매 파일럿 (차트 판정 기준 매매)",
};
/** Currencies each account can hold. IRP holds only KRW-listed products. */
export const ACCOUNT_CURRENCIES: Record<AccountId, Currency[]> = {
  irp: ["KRW"],
  "general-long": ["KRW", "USD"],
  "general-system": ["KRW", "USD"],
};

export function isAccountId(x: unknown): x is AccountId {
  return x === "irp" || x === "general-long" || x === "general-system";
}

export type Balance = {
  /** Equity (평가금액) in this currency. */
  equity: number;
  /** Cash available for new buys in this currency. */
  cash: number;
};

/** Per-account trade risk rules (ch03, ch28). Every number is a 가정값. */
export type AccountRules = {
  riskPerTradePct: number;
  maxOpenRiskPct: number;
  maxPositionWeightPct: number;
  /** Refuse a trade whose stop is farther than this from the entry (% of entry). */
  maxStopDistancePct: number;
};

export type AccountConfig = {
  balances: Record<Currency, Balance>;
  rules: AccountRules;
};

/**
 * IRP allocation rules: outside the book (asset allocation, not chart
 * judgement). Every number is a 가정값 tagged with `IRP_ASSUMPTIONS_VERSION`.
 */
export type IrpSettings = {
  /** Risk-asset ceiling, % of IRP equity (legal ceiling 70% for most IRP; check your plan). */
  maxRiskPct: number;
  /** Warn when the risk-asset weight is within this many %p of the ceiling. */
  nearLimitPp: number;
  /** Risk-asset target by the market stage of the book's 1st step. */
  stageRiskPct: Record<"active" | "reduce" | "hold", number>;
  /** Strategic mix, %, sums to 100. Ratios inside risk (kr/us) and inside safe (bond/safe) are kept. */
  mix: Record<IrpAssetClass, number>;
  /** No order when a class is within this many %p of its target. */
  rebalanceBandPp: number;
  /** Orders smaller than this (KRW) are dropped from the draft. */
  minOrderKrw: number;
  /** Split-investment speed by stage: share of the base amount per round. */
  dcaSpeed: Record<"active" | "reduce" | "hold", number>;
};

export type IrpAssetClass = "krEquity" | "usEquity" | "bond" | "safe";
export const IRP_ASSET_CLASSES: IrpAssetClass[] = ["krEquity", "usEquity", "bond", "safe"];
export const IRP_ASSET_LABEL: Record<IrpAssetClass, string> = {
  krEquity: "국내주식",
  usEquity: "미국주식",
  bond: "채권",
  safe: "안전자산",
};
export const IRP_ASSUMPTIONS_VERSION = "IRP 가정값 v1";

/**
 * Owner settings. Every number here is an assumption (가정값), not a validated optimum.
 *
 * Currency model: each account keeps a KRW and a USD balance. Risk budgets,
 * weights and open-risk limits are computed per account and currency, in that
 * currency. `fxUsdKrw` (entered by hand) is used only for consolidated totals.
 */
export type Settings = {
  accounts: Record<AccountId, AccountConfig>;
  /** ATR multiple shown next to the structural stop, for comparison only. */
  atrMultiple: number;
  /** Below this many trades, statistics carry a small-sample warning. */
  minSampleSize: number;
  fxUsdKrw: number;
  costs: Record<Market, MarketCosts>;
  /** Allow fractional US share quantities (off: whole shares). */
  fractionalUs: boolean;
  irp: IrpSettings;
  /** Concentration limits and exceptions (outside the book, PORTFOLIO_ASSUMPTIONS_VERSION). */
  portfolio: PortfolioSettings;
  /** 전업 전환 게이트: pilot start, profit target, system-account bar, capital stages (GATE_ASSUMPTIONS_VERSION). */
  gate: GateSettings;
  /**
   * Selection-funnel cutoffs the owner saved per market (ch07·ch14 거래대금 and the rest):
   * only keys that differ from FUNNEL_ASSUMED. Applies to /screener's funnel only, never
   * to decisions, breadth or the decision record.
   */
  funnel: Record<Market, FunnelOverrides>;
};

const BOOK_RULES: AccountRules = { riskPerTradePct: 1, maxOpenRiskPct: 6, maxPositionWeightPct: 20, maxStopDistancePct: 15 };
const zero = (): Record<Currency, Balance> => ({ KRW: { equity: 0, cash: 0 }, USD: { equity: 0, cash: 0 } });

export const DEFAULT_SETTINGS: Settings = {
  accounts: {
    irp: { balances: zero(), rules: { ...BOOK_RULES, maxPositionWeightPct: 40 } },
    "general-long": { balances: zero(), rules: { ...BOOK_RULES, maxStopDistancePct: 25 } },
    "general-system": { balances: zero(), rules: { ...BOOK_RULES } },
  },
  atrMultiple: 2,
  minSampleSize: 30,
  fxUsdKrw: 1400,
  costs: {
    kr: { commissionPct: 0.015, sellTaxPct: 0.2, slippagePct: 0.05 },
    us: { commissionPct: 0, sellTaxPct: 0, slippagePct: 0.05 },
  },
  fractionalUs: false,
  irp: {
    maxRiskPct: 70,
    nearLimitPp: 5,
    stageRiskPct: { active: 70, reduce: 60, hold: 50 },
    mix: { krEquity: 25, usEquity: 45, bond: 20, safe: 10 },
    rebalanceBandPp: 3,
    minOrderKrw: 100_000,
    dcaSpeed: { active: 1, reduce: 0.7, hold: 0.4 },
  },
  portfolio: DEFAULT_PORTFOLIO_SETTINGS,
  gate: DEFAULT_GATE_SETTINGS,
  funnel: { kr: {}, us: {} },
};

/** Balance of one account in a market's currency. */
export function balanceOf(s: Settings, account: AccountId, market: Market): Balance {
  return s.accounts[account].balances[MARKET_CURRENCY[market]];
}

export function accountSupports(account: AccountId, market: Market): boolean {
  return ACCOUNT_CURRENCIES[account].includes(MARKET_CURRENCY[market]);
}

type LegacySettings = {
  riskPerTradePct?: number;
  maxOpenRiskPct?: number;
  maxPositionWeightPct?: number;
  maxStopDistancePct?: number;
  accounts?: { kr?: Partial<Balance>; us?: Partial<Balance> };
};

/**
 * Settings from storage or a backup, with defaults filled in. Settings saved
 * before accounts existed (`accounts.kr/us` + top-level risk rules) become the
 * general-system account: KR → its KRW balance, US → its USD balance.
 */
export function mergeSettings(raw: unknown): Settings {
  const d = DEFAULT_SETTINGS;
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown> & Partial<Settings>;
  const num = (v: unknown, fb: number) => (typeof v === "number" && Number.isFinite(v) ? v : fb);
  const obj = (v: unknown) => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
  const rawAccounts = obj(r.accounts);
  const legacy = "kr" in rawAccounts || "us" in rawAccounts ? (r as LegacySettings) : null;

  const account = (id: AccountId): AccountConfig => {
    const def = d.accounts[id];
    if (legacy && id === "general-system") {
      return {
        balances: {
          KRW: { equity: num(legacy.accounts?.kr?.equity, 0), cash: num(legacy.accounts?.kr?.cash, 0) },
          USD: { equity: num(legacy.accounts?.us?.equity, 0), cash: num(legacy.accounts?.us?.cash, 0) },
        },
        rules: {
          riskPerTradePct: num(legacy.riskPerTradePct, def.rules.riskPerTradePct),
          maxOpenRiskPct: num(legacy.maxOpenRiskPct, def.rules.maxOpenRiskPct),
          maxPositionWeightPct: num(legacy.maxPositionWeightPct, def.rules.maxPositionWeightPct),
          maxStopDistancePct: num(legacy.maxStopDistancePct, def.rules.maxStopDistancePct),
        },
      };
    }
    const a = obj(rawAccounts[id]);
    const b = obj(a.balances);
    const bal = (c: Currency): Balance => ({
      equity: ACCOUNT_CURRENCIES[id].includes(c) ? num(obj(b[c]).equity, 0) : 0,
      cash: ACCOUNT_CURRENCIES[id].includes(c) ? num(obj(b[c]).cash, 0) : 0,
    });
    const ru = obj(a.rules);
    return {
      balances: { KRW: bal("KRW"), USD: bal("USD") },
      rules: {
        riskPerTradePct: num(ru.riskPerTradePct, def.rules.riskPerTradePct),
        maxOpenRiskPct: num(ru.maxOpenRiskPct, def.rules.maxOpenRiskPct),
        maxPositionWeightPct: num(ru.maxPositionWeightPct, def.rules.maxPositionWeightPct),
        maxStopDistancePct: num(ru.maxStopDistancePct, def.rules.maxStopDistancePct),
      },
    };
  };
  const cost = (m: Market): MarketCosts => ({
    commissionPct: num(r.costs?.[m]?.commissionPct, d.costs[m].commissionPct),
    sellTaxPct: num(r.costs?.[m]?.sellTaxPct, d.costs[m].sellTaxPct),
    slippagePct: num(r.costs?.[m]?.slippagePct, d.costs[m].slippagePct),
  });
  const ri = obj(r.irp);
  const stage = (v: unknown, fb: IrpSettings["stageRiskPct"]) => {
    const o = obj(v);
    return { active: num(o.active, fb.active), reduce: num(o.reduce, fb.reduce), hold: num(o.hold, fb.hold) };
  };
  const mixRaw = obj(ri.mix);
  return {
    accounts: { irp: account("irp"), "general-long": account("general-long"), "general-system": account("general-system") },
    atrMultiple: num(r.atrMultiple, d.atrMultiple),
    minSampleSize: num(r.minSampleSize, d.minSampleSize),
    fxUsdKrw: num(r.fxUsdKrw, d.fxUsdKrw),
    costs: { kr: cost("kr"), us: cost("us") },
    fractionalUs: typeof r.fractionalUs === "boolean" ? r.fractionalUs : d.fractionalUs,
    irp: {
      maxRiskPct: num(ri.maxRiskPct, d.irp.maxRiskPct),
      nearLimitPp: num(ri.nearLimitPp, d.irp.nearLimitPp),
      stageRiskPct: stage(ri.stageRiskPct, d.irp.stageRiskPct),
      mix: Object.fromEntries(IRP_ASSET_CLASSES.map((c) => [c, num(mixRaw[c], d.irp.mix[c])])) as Record<IrpAssetClass, number>,
      rebalanceBandPp: num(ri.rebalanceBandPp, d.irp.rebalanceBandPp),
      minOrderKrw: num(ri.minOrderKrw, d.irp.minOrderKrw),
      dcaSpeed: stage(ri.dcaSpeed, d.irp.dcaSpeed),
    },
    portfolio: mergePortfolioSettings(r.portfolio),
    gate: mergeGateSettings(r.gate),
    funnel: { kr: cleanFunnelOverrides("kr", obj(r.funnel).kr), us: cleanFunnelOverrides("us", obj(r.funnel).us) },
  };
}

/** Consolidated net worth in KRW (USD × the hand-entered rate). `irpLive` replaces the IRP balance when holdings are priced. */
export function netWorthKrw(s: Settings, irpLive?: number | null): { total: number; byAccount: Record<AccountId, number> } {
  const byAccount = Object.fromEntries(
    ACCOUNT_IDS.map((id) => {
      const b = s.accounts[id].balances;
      const v = id === "irp" && irpLive != null ? irpLive : b.KRW.equity + b.USD.equity * s.fxUsdKrw;
      return [id, v];
    }),
  ) as Record<AccountId, number>;
  return { total: ACCOUNT_IDS.reduce((a, id) => a + byAccount[id], 0), byAccount };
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
  accountId: AccountId;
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
  accountId: AccountId;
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
  /** Exit criteria (ch27): trailing mode, time review, invalidation. */
  exitPlan: ExitPlan;
  /** 보유 판단 카드 (outside the book); null = none. */
  holdCard: HoldCard | null;
  /** Created or changed by the Kiwoom sync worker in this mode; null/undefined = entered by hand. */
  brokerMode?: BrokerMode | null;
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
  accountId: AccountId;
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
  /** Recorded by the Kiwoom sync worker in this mode; null/undefined = entered by hand. */
  brokerMode?: BrokerMode | null;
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
