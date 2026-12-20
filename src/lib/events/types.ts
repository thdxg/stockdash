// Events and disclosures: OUTSIDE the book (see CLAUDE.md "Analysis scope").
//
// This layer only collects and classifies facts (disclosures, earnings dates,
// KRX risk-group status). It never changes the chart layer's A–F type or
// indicators. The chart layer reads it for two ch25 items: the `event` wait
// flag ("공시·이벤트") and the trading-risk exclusions (거래정지·관리종목·시장경보).
//
// A source that was not queried, or failed, means "미확인" (unknown). Unknown is
// never treated as "no event" / passed.

/** Version of this layer's own assumptions (lookback, horizon, keyword lists). */
export const EVENTS_ASSUMPTIONS_VERSION = "이벤트 가정값 v1";

export const EVENT_ASSUMED = {
  /** DART disclosures are fetched for this many calendar days back. */
  lookbackDays: 30,
  /** Scheduled events (earnings dates) are fetched up to this many calendar days ahead. */
  horizonDays: 45,
  /** At most this many DART list pages (100 rows each) per company. */
  maxDartPages: 3,
} as const;

export type EventKind =
  | "earnings" // 실적 발표 (잠정실적 공시 / earnings date)
  | "rightsOffering" // 유상증자
  | "cbbw" // 전환사채·신주인수권부사채 발행
  | "controlChange" // 최대주주 변경
  | "pledge" // 주식담보 (제목에 '담보'가 있는 공시만)
  | "marketAction" // 거래소 조치 (관리종목·거래정지·투자주의 등) — 표시만
  | "other";

/** Kinds that raise the chart layer's `event` wait flag when near. */
export const MAJOR_KINDS: readonly EventKind[] = ["earnings", "rightsOffering", "cbbw", "controlChange", "pledge"];

export const EVENT_KIND_KO: Record<EventKind, string> = {
  earnings: "실적",
  rightsOffering: "유상증자",
  cbbw: "CB/BW",
  controlChange: "최대주주 변경",
  pledge: "주식담보",
  marketAction: "거래소 조치",
  other: "기타",
};

export type EventSource = "dart" | "finnhub" | "insights";

export const EVENT_SOURCE_KO: Record<EventSource, string> = {
  dart: "DART 공시",
  finnhub: "Finnhub 실적 일정",
  insights: "리서치 노트(에이전트 작성)",
};

export type StockEvent = {
  date: string; // YYYY-MM-DD (market time zone)
  kind: EventKind;
  title: string;
  source: EventSource;
  url?: string;
  scheduled: boolean; // a planned date (earnings calendar, note) vs a filed disclosure
};

/**
 * checked: every source for this market answered (KR: DART).
 * partial: only some kinds are covered (US with an earnings calendar: no dilution filings).
 * unknown: no source answered (no key, request failed) — "공시 미확인".
 */
export type CoverageStatus = "checked" | "partial" | "unknown";

export type EventCoverage = {
  status: CoverageStatus;
  note: string; // what was / was not checked, in Korean
  checkedAt: string | null; // YYYY-MM-DD the sources were queried
};

export type RiskTagId = "halted" | "managed" | "alert" | "preferred" | "newListing";
export type RiskState = "yes" | "no" | "unknown";
export type AlertLevel = "caution" | "warning" | "risk";

export type RiskTag = {
  id: RiskTagId;
  state: RiskState;
  label: string; // e.g. "거래정지"
  detail: string; // fact + source, or why it is unknown
  level?: AlertLevel; // for `alert` when known
};

export const RISK_TAG_KO: Record<RiskTagId, string> = {
  halted: "거래정지",
  managed: "관리종목",
  alert: "투자주의·경고·위험",
  preferred: "우선주",
  newListing: "신규상장",
};

export type ExternalLink = { label: string; url: string };

export type StockEvents = {
  symbol: string;
  coverage: EventCoverage;
  events: StockEvent[]; // newest first for disclosures, soonest first for scheduled
  risk: RiskTag[]; // KRX risk groups (empty for US)
  links: ExternalLink[];
  sources: string[]; // e.g. "리서치 노트(에이전트 작성, 2026-12-20)"
};
