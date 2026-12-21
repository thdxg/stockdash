// Pure helpers of the events layer (no network, no Next.js): classification
// of disclosure titles, KRX risk-group tags, links and the trading-day window.
// Checked by scripts/check-events.ts.

import { isCovered, tradingDaysBetween, type CalMarket } from "../calendar";
import {
  MAJOR_KINDS,
  RISK_TAG_KO,
  type AlertLevel,
  type EventKind,
  type ExternalLink,
  type RiskTag,
  type StockEvent,
} from "./types";

// ------------------------------------------------------------ titles

/** DART report names (report_nm) → kind. Keyword lists are 이벤트 가정값 v1. Order matters. */
const DART_RULES: [EventKind, RegExp][] = [
  ["marketAction", /관리종목|매매거래정지|거래정지|투자주의|투자경고|투자위험|상장적격성|불성실공시/],
  ["earnings", /잠정\)?실적|영업\(잠정\)|영업실적|손익구조\s*\d*%?.*변동|매출액또는손익구조/],
  ["cbbw", /전환사채|신주인수권부사채|교환사채/],
  ["rightsOffering", /유상증자|유무상증자/],
  ["controlChange", /최대주주\s*변경|최대주주변경/],
  ["pledge", /담보/],
];

export function classifyDartTitle(reportName: string): EventKind {
  const t = reportName.replace(/\s+/g, "");
  for (const [kind, re] of DART_RULES) if (re.test(t) || re.test(reportName)) return kind;
  return "other";
}

/** Free-text event titles (research notes, KR or EN). */
export function classifyNoteTitle(title: string): EventKind {
  if (/실적|earnings|잠정실적|분기\s*결산/i.test(title)) return "earnings";
  if (/유상증자|secondary offering|follow-on offering/i.test(title)) return "rightsOffering";
  if (/전환사채|신주인수권|\bCB\b|\bBW\b|convertible/i.test(title)) return "cbbw";
  if (/최대주주|change of control/i.test(title)) return "controlChange";
  if (/담보|pledge/i.test(title)) return "pledge";
  return classifyDartTitle(title) === "marketAction" ? "marketAction" : "other";
}

export const isMajor = (k: EventKind) => MAJOR_KINDS.includes(k);

// ------------------------------------------------------------ dates

/** 'YYYYMMDD' → 'YYYY-MM-DD'. */
export const dashed = (d: string) => (/^\d{8}$/.test(d) ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}` : d);
export const compact = (d: string) => d.replaceAll("-", "");

export function addDays(date: string, days: number): string {
  const t = Date.parse(`${date}T00:00:00Z`) + days * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}

/**
 * Trading days in (from, to]: the exchange holiday calendar when `market` is given and the
 * years are covered, else weekdays.
 */
export function weekdaysBetween(from: string, to: string, market?: CalMarket): number {
  if (market && isCovered(from) && isCovered(to)) return tradingDaysBetween(market, from, to);
  let n = 0;
  for (let d = addDays(from, 1); d <= to; d = addDays(d, 1)) {
    const wd = new Date(`${d}T00:00:00Z`).getUTCDay();
    if (wd !== 0 && wd !== 6) n++;
  }
  return n;
}

export type NearEvent = StockEvent & {
  /**
   * Trading days from the last confirmed close: > 0 ahead (weekdays), ≤ 0 behind
   * (−n = n confirmed closes after the event; 0 = no confirmed close after it yet).
   */
  offset: number;
};

/**
 * Major events within `days` trading days of the last confirmed close (ch25 #9).
 * Past: fewer than `days` confirmed closes since the event. Ahead: at most `days`
 * trading days (holiday calendar) after the last confirmed close.
 * @param closeDates confirmed bar dates, ascending (YYYY-MM-DD, market time zone)
 */
export function nearEvents(events: StockEvent[], closeDates: string[], days: number, market?: CalMarket): NearEvent[] {
  const last = closeDates[closeDates.length - 1];
  if (!last) return [];
  const out: NearEvent[] = [];
  for (const e of events) {
    if (!isMajor(e.kind)) continue;
    if (e.date > last) {
      const ahead = weekdaysBetween(last, e.date, market);
      if (ahead <= days) out.push({ ...e, offset: ahead });
    } else {
      const after = closeDates.filter((d) => d > e.date).length;
      if (after < days) out.push({ ...e, offset: after === 0 ? 0 : -after });
    }
  }
  return out.sort((a, b) => a.offset - b.offset);
}

/** Scheduled/major events from the last confirmed close up to `days` weekdays ahead. */
export function upcomingEvents(events: StockEvent[], lastClose: string, days: number, market?: CalMarket): NearEvent[] {
  return events
    .filter((e) => isMajor(e.kind) && e.date > lastClose)
    .map((e) => ({ ...e, offset: weekdaysBetween(lastClose, e.date, market) }))
    .filter((e) => e.offset <= days)
    .sort((a, b) => a.offset - b.offset);
}

export function offsetLabel(offset: number): string {
  if (offset > 0) return `${offset}거래일 후`;
  if (offset === 0) return "이후 확정 종가 없음";
  return `이후 확정 종가 ${-offset}개`;
}

// ------------------------------------------------------------ KRX risk groups

/** 6-digit KRX code of a .KS/.KQ symbol. */
export const krxCode = (symbol: string) => symbol.slice(0, 6);

/**
 * Preferred share by KRX code: common stocks end in 0; preferred ones end in
 * 5/7/9 or a letter (e.g. 005935 삼성전자우, 00088K 한화3우B). Stocks only (ETF codes differ).
 */
export function isPreferred(symbol: string): boolean {
  return /[1-9A-Z]$/.test(krxCode(symbol).toUpperCase());
}

export type KrxStatusInput = {
  halted: boolean | null; // null = not checked / failed
  haltedSource: string;
  managed: boolean | null;
  managedSource: string;
  alert: AlertLevel | "none" | null; // null = no source (default)
  alertSource: string;
  confirmedBars: number | null;
  minBars: number; // 200 trading days
};

const tag = (id: RiskTag["id"], state: RiskTag["state"], detail: string, level?: AlertLevel): RiskTag => ({
  id,
  state,
  label: RISK_TAG_KO[id],
  detail,
  ...(level ? { level } : {}),
});

const ALERT_KO: Record<AlertLevel, string> = { caution: "투자주의", warning: "투자경고", risk: "투자위험" };

export function krxRiskTags(symbol: string, s: KrxStatusInput): RiskTag[] {
  return [
    s.halted == null
      ? tag("halted", "unknown", `미확인 (${s.haltedSource} 조회 실패)`)
      : tag("halted", s.halted ? "yes" : "no", `${s.halted ? "매매거래정지 상태" : "거래 가능"} (${s.haltedSource})`),
    s.managed == null
      ? tag("managed", "unknown", `미확인 (${s.managedSource} 조회 실패)`)
      : tag("managed", s.managed ? "yes" : "no", `${s.managed ? "관리종목 목록에 있음" : "관리종목 목록에 없음"} (${s.managedSource})`),
    s.alert == null
      ? tag("alert", "unknown", `미확인 — ${s.alertSource}. KIND 시장경보에서 확인`)
      : s.alert === "none"
        ? tag("alert", "no", `지정 없음 (${s.alertSource})`)
        : tag("alert", "yes", `${ALERT_KO[s.alert]} 지정 (${s.alertSource})`, s.alert),
    tag("preferred", isPreferred(symbol) ? "yes" : "no", "종목코드 끝자리 기준 (보통주 0, 우선주 5·7·9·영문)"),
    s.confirmedBars == null
      ? tag("newListing", "unknown", "일봉 자료 없음")
      : tag(
          "newListing",
          s.confirmedBars < s.minBars ? "yes" : "no",
          s.confirmedBars < s.minBars
            ? `확정 일봉 ${s.confirmedBars}개 (${s.minBars}거래일 미만) — 장기 이평 자료 부족`
            : `확정 일봉 ${s.minBars}개 이상`,
        ),
  ];
}

// ------------------------------------------------------------ links

export function eventLinks(symbol: string, name: string): ExternalLink[] {
  if (/^[0-9A-Z]{6}\.(KS|KQ)$/i.test(symbol)) {
    const code = krxCode(symbol);
    return [
      { label: "DART 공시 검색", url: `https://dart.fss.or.kr/dsab007/main.do?option=corp&textCrpNm=${encodeURIComponent(name)}` },
      { label: "KIND 공시 검색", url: "https://kind.krx.co.kr/disclosure/details.do?method=searchDetailsMain" },
      { label: "KIND 시장경보", url: "https://kind.krx.co.kr/investwarn/investattentwarnrisky.do?method=investattentwarnriskyMain" },
      { label: "네이버 공시", url: `https://m.stock.naver.com/domestic/stock/${code}/notice` },
    ];
  }
  return [
    {
      label: "SEC EDGAR 공시",
      url: `https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${encodeURIComponent(symbol)}&owner=include&count=40`,
    },
    { label: "Nasdaq 실적 일정", url: `https://www.nasdaq.com/market-activity/stocks/${symbol.toLowerCase()}/earnings` },
  ];
}
