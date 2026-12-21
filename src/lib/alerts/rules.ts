// Alerts for /api/alerts, in one shape (outside the book: notification plumbing).
// Pure: the loader (collect.ts) gathers the inputs, these functions turn them into
// alerts and the push text. Nothing here changes a chart decision, an A–F type or a
// wait flag: chart-layer outputs are only read.
//
// Privacy rule (stage 8): an alert carries stock names, conditions and numbers that are
// prices or weights (%), never amounts, balances or quantities. Free text the owner typed
// (hold-card reasons, notes) is not copied either: it may contain any of those.
//
// Severity (가정값, ALERTS_ASSUMPTIONS_VERSION):
//   긴급 urgent  — 손절·추적선 도달, 한도 초과(집중도·IRP 위험자산), 키움 동기화 멈춤, 필수 보안 설정 누락
//   주의 warning — 한도 근접, 청산 재검토, 보유 판단 조건 충족, 관망 → 매수 검토, 시장 단계·위험 예산 하향,
//                  A–F 유형 전환, 실적·공시 D-3, 가격 저장소 지연, 판정 기록 누락, 크론 실패
//   참고 info    — 보유 판단 점검일, 위험 예산 상향, 관망 사유 일부 해제, 예외 처리된 한도 근접

import { type BrokerAlert } from "./broker-alerts";
import { type ConcentrationAlert } from "./concentration-alerts";
import { type HoldingAlert } from "./holding-alerts";
import { RECONCILE_KO, type ReconcileIssue } from "../broker/rules";
import { WAIT_FLAG_KO, type Decision, type MarketStage, type WaitFlagId } from "../analysis";
import { EVENT_KIND_KO, type EventKind, type StockEvent } from "../events/types";
import type { MaPositionCode } from "../ma-position";
import { ACCOUNT_LABEL, type AccountId } from "../portfolio-types";
import { STAGE_SHORT, levelDef, RISK_BUDGET_ASSUMPTIONS_VERSION, type BudgetLevel } from "../risk-budget/rules";
import { CRON_JOB_KO, type CronJob } from "../cron-log";
import { CONDITION_KO, type ConditionId, type GateRecord, progressBand } from "../gate/rules";
import { GATE_ASSUMPTIONS_VERSION } from "../gate/settings";

export const ALERTS_ASSUMPTIONS_VERSION = "알림 가정값 v1";

export const ALERT_ASSUMED = {
  /** IRP 위험자산 비중이 이 값 이상이면 '한도 근접' (법정 한도 70%의 3%p 아래). */
  irpNearPct: 67,
  /** 보유 종목 실적·공시: 오늘부터 며칠 앞까지(달력일) 예정 이벤트를 알림. */
  eventDaysAhead: 3,
  /** 이미 제출된 주요 공시: 며칠 전까지(달력일) 새 공시로 알림. */
  filedDaysBack: 1,
  /** 장 마감 후 몇 분이 지나야 그날 종가가 가격 저장소에 있어야 하는지 (마지막 수집 배치 + 크론 시각 오차). */
  priceGraceMin: 150,
  /** 장 마감 후 몇 분이 지나야 그날 판정 기록이 있어야 하는지 (기록 크론 + 시각 오차). */
  recordGraceMin: 210,
  /** 확정 거래일 봉이 없는 종목 비율이 이 값 이상이면 '지연' (그 아래는 개별 실패로 보고 생략). */
  staleShare: 0.1,
  /** 푸시 요약 최대 줄 수. */
  maxLines: 5,
  /** 한 줄 최대 글자 수. */
  maxLineChars: 90,
} as const;

export type AlertSeverity = "urgent" | "warning" | "info";
export const SEVERITY_KO: Record<AlertSeverity, string> = { urgent: "긴급", warning: "주의", info: "참고" };
const RANK: Record<AlertSeverity, number> = { urgent: 0, warning: 1, info: 2 };

export type AlertCategory = "position" | "portfolio" | "market" | "watch" | "ops" | "gate";
export const CATEGORY_KO: Record<AlertCategory, string> = {
  gate: "게이트",
  position: "보유 종목",
  portfolio: "포트폴리오",
  market: "시장",
  watch: "관망 종목",
  ops: "운영 상태",
};

/** Which loader produced the alert: an alert is resolved only when its own section ran. */
export type AlertSection = "holdings" | "concentration" | "broker" | "watch" | "budget" | "irp" | "events" | "maType" | "prices" | "decisions" | "env" | "cron" | "gate";

export type Alert = {
  /** Stable while the condition lasts (no date unless the event is a one-day transition). */
  key: string;
  kind: string;
  category: AlertCategory;
  section: AlertSection;
  severity: AlertSeverity;
  /** Discrete state: when it changes the alert is sent again. Never a moving number. */
  state: string;
  title: string;
  details: string[];
  symbol?: string;
  name?: string;
  /** Version tag of the assumptions the alert comes from. */
  version: string;
};

const SEV3: Record<"high" | "medium" | "low", AlertSeverity> = { high: "urgent", medium: "warning", low: "info" };

export function sortAlerts(xs: Alert[]): Alert[] {
  return [...xs].sort((a, b) => RANK[a.severity] - RANK[b.severity] || a.category.localeCompare(b.category) || a.key.localeCompare(b.key));
}

// ---------------------------------------------------------------- existing alert kinds

/** Exit reason kinds the holding evaluation reported (from ExitView.reasons). */
export type HoldingExtra = { positionId: string; exitKinds: string[] };

/**
 * Holding alerts (exit criteria, hold card). The key drops the close date so a standing
 * condition is sent once; the state is the set of reason kinds, so a new reason re-sends.
 * The hold card's own words (보유 이유, 내 기준) are left out.
 */
export function fromHoldingAlerts(alerts: HoldingAlert[], extras: HoldingExtra[]): Alert[] {
  const kindsOf = new Map(extras.map((e) => [e.positionId, e.exitKinds]));
  return alerts.map((a) => {
    const exitKinds = [...(kindsOf.get(a.positionId) ?? [])].sort();
    const stopHit = exitKinds.includes("stop");
    const base = { kind: a.kind, category: "position" as const, section: "holdings" as const, symbol: a.symbol, name: a.name, version: "청산 기준 (ch27)" };
    switch (a.kind) {
      case "exitReached":
        return {
          ...base,
          key: `exitReached:${a.positionId}`,
          severity: "urgent",
          state: exitKinds.filter((k) => k === "stop" || k === "trail").join(",") || "reached",
          title: `${a.name}: ${stopHit ? "손절 기준 도달" : "추적 청산선 도달"} (${ACCOUNT_LABEL[a.account]})`,
          details: a.details,
        };
      case "exitReview":
        return { ...base, key: `exitReview:${a.positionId}`, severity: "warning", state: exitKinds.join(",") || "review", title: a.title, details: a.details };
      case "holdConditionMet":
        return {
          ...base,
          key: `holdConditionMet:${a.positionId}`,
          severity: "warning",
          state: `${a.details.filter((d) => !d.startsWith("내 기준:")).length}`,
          title: a.title,
          details: a.details.filter((d) => !d.startsWith("내 기준:")),
          version: "보유 판단 카드",
        };
      case "holdReviewDue":
        return {
          ...base,
          key: `holdReviewDue:${a.positionId}:${a.date}`,
          severity: "info",
          state: "due",
          title: a.title,
          details: a.details.filter((d) => !d.startsWith("보유 이유:")),
          version: "보유 판단 카드",
        };
    }
  });
}

/** Concentration over / near. The key has no date; the state is over/near and the exception mark. */
export function fromConcentrationAlerts(alerts: ConcentrationAlert[]): Alert[] {
  return alerts.map((a) => ({
    key: `concentration:${a.target.kind}:${a.target.key}`,
    kind: a.kind,
    category: "portfolio",
    section: "concentration",
    severity: a.kind === "concentrationOver" ? (a.exception ? "warning" : "urgent") : a.exception ? "info" : "warning",
    state: `${a.kind}${a.exception ? ":exception" : ""}`,
    title: a.title,
    // Only the percentages: the "직접 x% + ETF 경유 y%" split is a share too, so it stays.
    details: a.details,
    name: a.target.label,
    version: a.version,
  }));
}

/**
 * Kiwoom sync. Stale and failed each have one key (no timestamp) so a sync that keeps
 * failing is sent once and resolved when a run succeeds. Reconcile issues drop their
 * text, which carries share counts.
 */
export function fromBrokerAlerts(alerts: BrokerAlert[]): Alert[] {
  return alerts.map((a): Alert => {
    const base = { category: "ops" as const, section: "broker" as const, version: a.version };
    if (a.kind === "brokerSyncStale")
      return { ...base, key: "brokerSyncStale", kind: a.kind, severity: "urgent", state: "stale", title: a.title, details: a.details.map(noAmounts) };
    if (a.kind === "brokerSyncFailed")
      return { ...base, key: "brokerSyncFailed", kind: a.kind, severity: "warning", state: "failed", title: a.title, details: a.details.map((d) => noAmounts(d).slice(0, 160)) };
    const [, issue = "", code = ""] = a.key.split(":");
    return {
      ...base,
      key: `brokerReconcile:${issue}:${code}`,
      kind: a.kind,
      severity: SEV3[a.severity],
      state: issue,
      title: a.title,
      details: [`${RECONCILE_KO[issue as ReconcileIssue["kind"]] ?? issue}: 키움 잔고와 앱 포지션을 /broker에서 대조하세요.`],
      name: a.title.split(":")[0],
    };
  });
}

/** Last guard for error strings from outside (broker API, cron bodies): masks "123주", "1,234원", "$1,234". */
export function noAmounts(s: string): string {
  return s
    .replace(/[\d,.]+\s*(주|원|만원|억원|달러)/g, "…$1")
    .replace(/(₩|\$)\s?[\d,.]+/g, "$1…");
}

// ---------------------------------------------------------------- 관망 종목: 재검토 조건 충족

export type DecisionPoint = { tradeDate: string; decision: Decision; waitFlags: WaitFlagId[]; close: number };

/**
 * A watched stock (관심종목 or a plan decided 관망) whose recorded decision changed between
 * the last two recorded trade dates: 관망 → 매수 검토 (every 재검토 condition met), or some
 * wait flags cleared while others remain. One-day transition: the key carries the date.
 */
export function watchReviewAlerts(items: { symbol: string; name: string; prev: DecisionPoint | null; last: DecisionPoint | null; via: string }[]): Alert[] {
  const out: Alert[] = [];
  for (const it of items) {
    const { prev, last } = it;
    if (!prev || !last || prev.decision !== "wait") continue;
    const cleared = prev.waitFlags.filter((f) => !last.waitFlags.includes(f));
    const ko = (fs: WaitFlagId[]) => fs.map((f) => WAIT_FLAG_KO[f] ?? f).join(", ");
    const base = { category: "watch" as const, section: "watch" as const, symbol: it.symbol, name: it.name, version: "관망 플래그 (ch25)" };
    if (last.decision === "review") {
      out.push({
        ...base,
        key: `watchReview:${it.symbol}:${last.tradeDate}`,
        kind: "watchReviewMet",
        severity: "warning",
        state: "review",
        title: `${it.name}: 관망 → 매수 검토 (재검토 조건 충족, ${last.tradeDate} 종가)`,
        details: [
          `해제된 관망 사유: ${ko(cleared) || "없음"}`,
          `종가 ${fmtPrice(last.close)} · ${it.via}`,
          "매수 검토는 매수 신호가 아닙니다: 7단계 판단과 매매계획서로 확인하세요.",
        ],
      });
    } else if (last.decision === "wait" && cleared.length > 0) {
      out.push({
        ...base,
        key: `watchPartial:${it.symbol}:${last.tradeDate}`,
        kind: "watchReviewPartial",
        severity: "info",
        state: cleared.sort().join(","),
        title: `${it.name}: 관망 사유 일부 해제 (${ko(cleared)})`,
        details: [`남은 관망 사유: ${ko(last.waitFlags)}`, `종가 ${fmtPrice(last.close)} · ${it.via}`],
      });
    }
  }
  return out;
}

// ---------------------------------------------------------------- 시장 단계·위험 예산 변화

export type BudgetPoint = { tradeDate: string; indexSymbol: string; indexLabel: string; marketStage: MarketStage | null; level: BudgetLevel; flagCount: number };

/** Stage or budget level changed between the last two recorded dates of one index. */
export function budgetChangeAlerts(market: "kr" | "us", prev: BudgetPoint[], last: BudgetPoint[]): Alert[] {
  const out: Alert[] = [];
  for (const l of last) {
    const p = prev.find((x) => x.indexSymbol === l.indexSymbol);
    if (!p) continue;
    const stageChanged = p.marketStage !== l.marketStage;
    const levelChanged = p.level !== l.level;
    if (!stageChanged && !levelChanged) continue;
    const parts: string[] = [];
    const st = (s: MarketStage | null) => (s ? STAGE_SHORT[s] : "미확인");
    if (stageChanged) parts.push(`시장 단계 ${st(p.marketStage)} → ${st(l.marketStage)}`);
    if (levelChanged) parts.push(`위험 예산 ${levelDef(p.level).label} → ${levelDef(l.level).label}`);
    const worse = l.level > p.level || stageRank(l.marketStage) > stageRank(p.marketStage);
    const d = levelDef(l.level);
    out.push({
      key: `budgetChange:${market}:${l.indexSymbol}:${l.tradeDate}`,
      kind: "budgetChange",
      category: "market",
      section: "budget",
      severity: worse ? "warning" : "info",
      state: `${l.marketStage}:${l.level}`,
      title: `${l.indexLabel}: ${parts.join(" · ")} (${l.tradeDate} 종가)`,
      details: [
        `현재 수준: 최대 노출 ${d.exposurePct}% · 거래당 위험 ×${d.riskMult} (가정값)`,
        `거시 플래그 ${l.flagCount}개 (직전 ${p.flagCount}개)`,
        "시장 단계는 책의 1단계 판단, 위험 예산은 책 밖의 가정값입니다.",
      ],
      version: RISK_BUDGET_ASSUMPTIONS_VERSION,
    });
  }
  return out;
}

const stageRank = (s: MarketStage | null) => (s === "active" ? 0 : s === "reduce" ? 1 : 2);

// ---------------------------------------------------------------- IRP 위험자산 비중

/** IRP risk-asset weight near (≥ irpNearPct) or over the ceiling. Weight only, never the amounts. */
export function irpAlerts(input: { riskPct: number | null; maxRiskPct: number; unpriced: string[] }, a = ALERT_ASSUMED): Alert[] {
  const { riskPct, maxRiskPct } = input;
  if (riskPct == null) return [];
  const over = riskPct > maxRiskPct;
  const near = !over && riskPct >= Math.min(a.irpNearPct, maxRiskPct);
  if (!over && !near) return [];
  const details = [`위험자산 비중 ${riskPct.toFixed(1)}% / 한도 ${maxRiskPct}% (근접 기준 ${a.irpNearPct}%, 가정값)`];
  if (over) details.push("추가 위험자산 매수 불가: /irp 리밸런싱 초안을 확인하세요.");
  if (input.unpriced.length) details.push(`시세 없는 상품 ${input.unpriced.length}개는 비중 계산에서 빠짐`);
  return [
    {
      key: "irpRisk",
      kind: over ? "irpRiskOver" : "irpRiskNear",
      category: "portfolio",
      section: "irp",
      severity: over ? "urgent" : "warning",
      state: over ? "over" : "near",
      title: `IRP 위험자산 ${riskPct.toFixed(1)}%: 한도 ${maxRiskPct}% ${over ? "초과" : "근접"}`,
      details,
      version: ALERTS_ASSUMPTIONS_VERSION,
    },
  ];
}

// ---------------------------------------------------------------- 보유 종목 실적·공시 D-3

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
const ALERT_EVENT_KINDS: EventKind[] = ["earnings", "rightsOffering", "cbbw", "controlChange", "pledge", "marketAction"];

/**
 * Scheduled earnings / major events of held stocks from today to D-3 (달력일), and major
 * filings dated within the last day (DART has no future schedule: a new filing is the event).
 */
export function eventAlerts(
  holdings: { symbol: string; name: string; accounts: AccountId[] }[],
  eventsBySymbol: Record<string, StockEvent[]>,
  today: string,
  a = ALERT_ASSUMED,
): Alert[] {
  const out: Alert[] = [];
  for (const h of holdings) {
    for (const e of eventsBySymbol[h.symbol] ?? []) {
      if (!ALERT_EVENT_KINDS.includes(e.kind)) continue;
      const dd = daysBetween(today, e.date);
      const ahead = e.scheduled && dd >= 0 && dd <= a.eventDaysAhead;
      const filed = !e.scheduled && dd <= 0 && dd >= -a.filedDaysBack;
      if (!ahead && !filed) continue;
      const when = ahead ? (dd === 0 ? "D-day" : `D-${dd}`) : "신규 공시";
      out.push({
        key: `event:${h.symbol}:${e.date}:${e.kind}:${hash(e.title)}`,
        kind: ahead ? "eventAhead" : "eventFiled",
        category: "position",
        section: "events",
        severity: "warning",
        state: when,
        title: `${h.name}: ${EVENT_KIND_KO[e.kind]} ${when} (${e.date})`,
        details: [
          noAmounts(e.title).slice(0, 120),
          `보유 계좌: ${h.accounts.map((x) => ACCOUNT_LABEL[x]).join(", ")} · 출처 ${e.source === "dart" ? "DART" : e.source === "finnhub" ? "Finnhub" : "리서치 노트(에이전트 작성)"}`,
          "이벤트 전후 종가 확인 (ch25 #9 관망 플래그와 같은 기준)",
        ],
        symbol: h.symbol,
        name: h.name,
        version: "이벤트 가정값 v1",
      });
    }
  }
  return out;
}

export function nextDays(today: string, n: number): string {
  return addDays(today, n);
}

// ---------------------------------------------------------------- 장기 보유 A–F 유형 전환

const MA_SHORT: Record<MaPositionCode, string> = { A: "A", B: "B", C: "C", D: "D", E: "E", F: "F", watch: "관찰(20일선만 위)", ignore: "관심 불필요", na: "자료 부족" };

/** Long-term holdings whose A–F type on the last confirmed close differs from the close before. */
export function maTypeAlerts(items: { symbol: string; name: string; closeDate: string; prev: MaPositionCode; last: MaPositionCode; lastLabel: string; close: number; sma20: number | null; sma60: number | null; sma200: number | null }[]): Alert[] {
  return items
    .filter((x) => x.prev !== x.last && x.prev !== "na" && x.last !== "na")
    .map((x) => ({
      key: `maType:${x.symbol}:${x.closeDate}:${x.prev}>${x.last}`,
      kind: "maTypeChange",
      category: "position",
      section: "maType",
      severity: "warning",
      state: x.last,
      title: `${x.name}: A–F 유형 ${MA_SHORT[x.prev]} → ${MA_SHORT[x.last]} (일반-장기, ${x.closeDate} 종가)`,
      details: [
        x.lastLabel,
        `종가 ${fmtPrice(x.close)} · 20일선 ${fmtPrice(x.sma20)} · 60일선 ${fmtPrice(x.sma60)} · 200일선 ${fmtPrice(x.sma200)}`,
        "유형은 관찰이며 매도 신호가 아닙니다: 보유 판단 카드의 기준으로 다시 판단하세요.",
      ],
      symbol: x.symbol,
      name: x.name,
      version: "A–F 위치 유형 (ch13)",
    }));
}

// ---------------------------------------------------------------- 운영 상태

export const REQUIRED_ENV = ["DATABASE_URL", "CRON_SECRET", "APP_PASSWORD", "DART_API_KEY"] as const;
const ENV_WHY: Record<(typeof REQUIRED_ENV)[number] | "AUTH_SECRET", string> = {
  DATABASE_URL: "개인 데이터·가격 저장소·판정 기록을 저장할 곳이 없습니다 (Vercel에서는 저장 불가).",
  CRON_SECRET: "크론(가격 수집·판정 기록)이 모두 503으로 거절됩니다.",
  APP_PASSWORD: "로그인 없이 누구나 사이트에 들어올 수 있습니다.",
  DART_API_KEY: "한국 공시를 조회하지 못해 '공시 미확인'으로 표시됩니다.",
  AUTH_SECRET: "APP_PASSWORD는 있지만 AUTH_SECRET이 없어 로그인할 수 없습니다.",
};

export function envAlerts(env: Record<string, string | undefined>): Alert[] {
  const names: (keyof typeof ENV_WHY)[] = REQUIRED_ENV.filter((n) => !env[n]);
  if (env.APP_PASSWORD && !env.AUTH_SECRET) names.push("AUTH_SECRET");
  return names.map((n) => ({
    key: `envMissing:${n}`,
    kind: "envMissing",
    category: "ops",
    section: "env",
    severity: n === "DART_API_KEY" ? "warning" : "urgent",
    state: "missing",
    title: `환경변수 ${n} 없음`,
    details: [ENV_WHY[n]],
    version: ALERTS_ASSUMPTIONS_VERSION,
  }));
}

export type PriceStoreState = {
  /** Is expectedD inside the holiday calendar's years? (false: holidays unknown) */
  covered?: boolean;
  market: "kr" | "us";
  /** Trading date whose close should be stored by now (after the grace period). */
  expectedD: string;
  members: number;
  /** Members with at least one stored bar. */
  stored: number;
  /** Stored members whose last bar is older than expectedD. */
  behind: number;
  latestD: string | null;
};

const MARKET_KO = { kr: "한국", us: "미국" } as const;

export function priceStoreAlerts(s: PriceStoreState, a = ALERT_ASSUMED): Alert[] {
  const base = { category: "ops" as const, section: "prices" as const, version: ALERTS_ASSUMPTIONS_VERSION };
  const m = MARKET_KO[s.market];
  if (s.members > 0 && s.stored === 0)
    return [
      {
        ...base,
        key: `priceEmpty:${s.market}`,
        kind: "priceStoreEmpty",
        severity: "urgent",
        state: "empty",
        title: `${m} 가격 저장소 미백필: 기본 추적 종목으로 대체 중`,
        details: [`유니버스 ${s.members}종목 중 저장된 종목 없음 → 시장 폭·RS·판정이 기본 종목만으로 계산됩니다.`, "백필: scripts/backfill-prices.ts 또는 /api/cron/prices 반복 호출"],
      },
    ];
  const out: Alert[] = [];
  const missing = s.members - s.stored;
  if (missing > 0)
    out.push({
      ...base,
      key: `priceMissing:${s.market}`,
      kind: "priceStoreMissing",
      severity: missing / s.members >= a.staleShare ? "warning" : "info",
      state: missing / s.members >= a.staleShare ? "many" : "few",
      title: `${m} 가격 저장소 미백필 ${missing}종목 (유니버스 ${s.members})`,
      details: ["빠진 종목은 시장 폭·RS에서 제외됩니다 (기본 종목은 실시간 조회로 대체)."],
    });
  if (s.stored > 0 && s.behind / s.stored >= a.staleShare) {
    const all = s.behind === s.stored;
    out.push({
      ...base,
      key: `priceStale:${s.market}:${s.expectedD}`,
      kind: "priceStoreStale",
      severity: "warning",
      state: all ? "all" : "some",
      title: `${m} 가격 저장소 지연: ${s.expectedD} 종가 미수집 ${s.behind}/${s.stored}종목`,
      details: [
        `최근 저장일 ${s.latestD ?? "없음"}`,
        all
          ? s.covered === false
            ? "전 종목이 같은 날 빠짐: 휴장일 달력 범위 밖 연도라 휴장일을 모릅니다. 휴장일이면 무시, 아니면 가격 수집 크론을 확인하세요."
            : "전 종목이 같은 날 빠짐: 휴장일 달력상 거래일입니다. 가격 수집 크론(/api/cron/prices)과 데이터 제공처를 확인하세요 (임시 휴장이면 달력 파일에 추가)."
          : "일부 종목만 빠짐: 다음 수집 배치가 이어받습니다. 계속되면 실패 종목을 확인하세요.",
      ],
    });
  }
  return out;
}

/**
 * Decision record missing: the latest recorded trade date is older than the latest
 * confirmed date the price store has (and the grace after the record cron has passed).
 * The due date is the exchange calendar's last closed session; outside the calendar's
 * years it falls back to the store's latest date (no new bar on a holiday, no alarm).
 */
export function decisionRecordAlerts(s: { market: "kr" | "us"; dueD: string | null; lastRecorded: string | null; storeD?: string | null }): Alert[] {
  if (!s.dueD || (s.lastRecorded != null && s.lastRecorded >= s.dueD)) return [];
  const m = MARKET_KO[s.market];
  return [
    {
      key: `decisionMissing:${s.market}:${s.dueD}`,
      kind: "decisionMissing",
      category: "ops",
      section: "decisions",
      severity: "warning",
      state: "missing",
      title: `${m} 판정 기록 누락: ${s.dueD} 확정 거래일 미기록`,
      details: [
        `마지막 기록 ${s.lastRecorded ?? "없음"} · /api/cron/record-decisions?market=${s.market} 를 확인하세요 (검증 표본이 빠집니다).`,
        ...(s.storeD !== undefined && (s.storeD == null || s.storeD < s.dueD) ? [`가격 저장소에도 ${s.dueD} 종가가 아직 없습니다 (최근 ${s.storeD ?? "없음"}): 가격 수집부터 확인하세요.`] : []),
      ],
      version: ALERTS_ASSUMPTIONS_VERSION,
    },
  ];
}

/** The latest run of a cron job failed. One key per job and market: resolved by the next good run. */
export function cronAlerts(runs: { job: CronJob; market: string; startedAt: string; ok: boolean; status: number; message: string | null }[]): Alert[] {
  return runs
    .filter((r) => !r.ok)
    .map((r) => ({
      key: `cronFailed:${r.job}:${r.market}`,
      kind: "cronFailed",
      category: "ops",
      section: "cron",
      severity: "warning",
      state: "failed",
      title: `크론 실패: ${CRON_JOB_KO[r.job] ?? r.job}${r.market ? ` (${r.market === "all" ? "전체" : MARKET_KO[r.market as "kr" | "us"] ?? r.market})` : ""}`,
      details: [`${r.startedAt.slice(0, 16).replace("T", " ")} UTC · HTTP ${r.status}`, noAmounts(r.message ?? "").slice(0, 160)].filter(Boolean),
      version: ALERTS_ASSUMPTIONS_VERSION,
    }));
}

/** A loader section that threw: reported so a broken check is not mistaken for "no alerts". */
export function sectionFailedAlert(section: AlertSection, message: string): Alert {
  return {
    key: `alertCheckFailed:${section}`,
    kind: "alertCheckFailed",
    category: "ops",
    section,
    severity: "info",
    state: "failed",
    title: `알림 점검 실패: ${SECTION_KO[section]}`,
    details: [noAmounts(message).slice(0, 160)],
    version: ALERTS_ASSUMPTIONS_VERSION,
  };
}

export const SECTION_KO: Record<AlertSection, string> = {
  holdings: "보유 종목 청산·보유 판단",
  concentration: "집중도 한도",
  broker: "키움 동기화",
  watch: "관망 종목 재검토",
  budget: "시장 단계·위험 예산",
  irp: "IRP 위험자산 비중",
  events: "보유 종목 실적·공시",
  maType: "장기 보유 A–F 유형",
  prices: "가격 저장소",
  decisions: "판정 기록",
  env: "환경변수",
  cron: "크론",
  gate: "전업 전환 게이트",
};


// ---------------------------------------------------------------- 전업 전환 게이트

/**
 * Gate changes against the last recorded state before today (gate_snapshots): a system
 * condition turning 충족 ↔ 미충족, the total profit target crossing 25/50/75/100 %, and the
 * next capital stage becoming reviewable. One-day transitions: the keys carry today's date.
 * Percentages only, never the amounts.
 */
export function gateAlerts(prev: GateRecord | null, cur: GateRecord): Alert[] {
  if (!prev) return [];
  const out: Alert[] = [];
  const base = { category: "gate" as const, section: "gate" as const, version: GATE_ASSUMPTIONS_VERSION };
  const ko = (m: boolean | null) => (m === true ? "충족" : m === false ? "미충족" : "판단 불가");
  for (const id of Object.keys(cur.conditions) as ConditionId[]) {
    const a = prev.conditions[id] ?? null;
    const b = cur.conditions[id] ?? null;
    if (a === b || b == null) continue;
    out.push({
      ...base,
      key: `gateCondition:${id}:${cur.date}`,
      kind: "gateCondition",
      severity: b ? "info" : "warning",
      state: ko(b),
      title: `게이트 조건 ${CONDITION_KO[id]}: ${ko(a)} → ${ko(b)}`,
      details: [`시스템 조건 ${Object.values(cur.conditions).filter((x) => x === true).length}/4 충족 (${prev.date} 기록 대비)`, "/gate에서 조건별 현재값을 확인하세요."],
    });
  }
  const pb = progressBand(prev.progressPct);
  const cb = progressBand(cur.progressPct);
  if (cb > pb && cur.progressPct != null)
    out.push({
      ...base,
      key: `gateProgress:${cb}:${cur.date}`,
      kind: "gateProgress",
      severity: cb >= 100 ? "warning" : "info",
      state: String(cb),
      title: cb >= 100 ? `전체 수익 목표 도달 (진행률 ${cur.progressPct.toFixed(1)}%)` : `전체 수익 목표 진행률 ${cb}% 구간 도달 (${cur.progressPct.toFixed(1)}%)`,
      details: ["수익 = 현재 순자산 − 시작 순자산 − 순유입 (입금은 수익 아님)", "계좌별 기여는 /gate에서 확인하세요."],
    });
  if (cur.nextStageReady && !prev.nextStageReady)
    out.push({
      ...base,
      key: `gateNextStage:${cur.stageIndex + 1}:${cur.date}`,
      kind: "gateNextStage",
      severity: "info",
      state: "ready",
      title: "시스템 계좌: 다음 자본 단계 증액 검토 가능",
      details: ["표시만 합니다: 단계는 자동으로 바뀌지 않습니다.", "/gate 자본 단계 표에서 조건을 확인하세요."],
    });
  if (cur.allMet !== prev.allMet)
    out.push({
      ...base,
      key: `gateAllMet:${cur.date}`,
      kind: "gateAllMet",
      severity: cur.allMet ? "info" : "warning",
      state: cur.allMet ? "met" : "unmet",
      title: cur.allMet ? "시스템 계좌 게이트 조건 4개 모두 충족" : "시스템 계좌 게이트 조건 일부 미충족으로 전환",
      details: ["/gate에서 조건별 추세(최근 vs 전체)를 확인하세요."],
    });
  return out;
}

// ---------------------------------------------------------------- push text

/** Korean summary for the push: at most `maxLines` lines, most severe first. "" when nothing to send. */
export function summaryText(alerts: Alert[], a = ALERT_ASSUMED): string {
  if (!alerts.length) return "";
  const xs = sortAlerts(alerts);
  const line = (x: Alert) => clip(`[${SEVERITY_KO[x.severity]}] ${x.title}`, a.maxLineChars);
  if (xs.length <= a.maxLines) return xs.map(line).join("\n");
  const shown = xs.slice(0, a.maxLines - 1);
  const rest = xs.slice(a.maxLines - 1);
  const counts = (["urgent", "warning", "info"] as const)
    .map((s) => [s, rest.filter((x) => x.severity === s).length] as const)
    .filter(([, n]) => n > 0)
    .map(([s, n]) => `${SEVERITY_KO[s]} ${n}`)
    .join("·");
  return [...shown.map(line), `외 ${rest.length}건 (${counts}) — /api/alerts 또는 앱에서 확인`].join("\n");
}

const clip = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 1)}…`);

export function fmtPrice(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return v.toLocaleString("ko-KR", { maximumFractionDigits: Math.abs(v) >= 1000 ? 0 : 2 });
}

/** Short stable hash (FNV-1a) for keys built from free text. */
export function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}
