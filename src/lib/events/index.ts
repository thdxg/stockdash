// Events layer entry point: per-stock disclosures / earnings dates, coverage
// status and KRX risk-group tags. Outside the book (CLAUDE.md): the chart layer
// reads the result for the ch25 `event` flag and trading-risk exclusions, but
// nothing here changes A–F types or indicators.
//
// Defaults are conservative: no key, a failed request or a missing mapping
// gives coverage "unknown" (공시 미확인), never "no events".

import { getInsights } from "../insights";
import type { MarketId } from "../universe";
import { addDays, classifyDartTitle, classifyNoteTitle, compact, dashed, eventLinks, krxCode, krxRiskTags } from "./classify";
import {
  dartCorpCodes,
  dartList,
  finnhubEarnings,
  hasDartKey,
  hasFinnhubKey,
  naverHalted,
  naverManagedCodes,
  type EarningsDate,
} from "./sources";
import { EVENT_ASSUMED, EVENT_SOURCE_KO, type EventCoverage, type StockEvent, type StockEvents } from "./types";

const TZ: Record<MarketId, string> = { us: "America/New_York", kr: "Asia/Seoul" };
const todayIn = (m: MarketId) => new Date().toLocaleDateString("en-CA", { timeZone: TZ[m] });
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export type EventTarget = {
  symbol: string;
  name: string;
  /** Confirmed daily bars available (for 신규상장 < 200), null if unknown. */
  bars: number | null;
};

/** Minimum confirmed bars before a stock is no longer 신규상장 (ch13/ch14: SMA200). */
const MIN_BARS = 200;

async function pool<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) {
        const k = i++;
        out[k] = await fn(items[k]);
      }
    }),
  );
  return out;
}

/** Events from the agent's research notes that name this symbol (both markets). */
async function noteEvents(marketId: MarketId, from: string, to: string) {
  const ins = await getInsights(marketId).catch(() => null);
  const bySymbol = new Map<string, StockEvent[]>();
  if (!ins) return { bySymbol, source: null as string | null };
  for (const e of ins.events ?? []) {
    if (!e.symbols?.length || !/^\d{4}-\d{2}-\d{2}$/.test(e.date) || e.date < from || e.date > to) continue;
    for (const s of e.symbols) {
      const list = bySymbol.get(s.toUpperCase()) ?? [];
      list.push({ date: e.date, kind: classifyNoteTitle(e.title), title: e.title, source: "insights", scheduled: true });
      bySymbol.set(s.toUpperCase(), list);
    }
  }
  return { bySymbol, source: `${EVENT_SOURCE_KO.insights}, ${ins.generatedAt.slice(0, 10)}` };
}

const sortEvents = (xs: StockEvent[]) =>
  xs.sort((a, b) => (a.date === b.date ? a.title.localeCompare(b.title) : a.date < b.date ? 1 : -1));

/** Events, coverage and risk tags for several stocks of one market. */
export async function getEvents(marketId: MarketId, targets: EventTarget[]): Promise<Record<string, StockEvents>> {
  const today = todayIn(marketId);
  const from = addDays(today, -EVENT_ASSUMED.lookbackDays);
  const to = addDays(today, EVENT_ASSUMED.horizonDays);
  const notes = await noteEvents(marketId, from, to);
  const out: Record<string, StockEvents> = {};

  if (marketId === "kr") {
    const [corp, managed] = await Promise.all([
      hasDartKey() ? dartCorpCodes(today).then((m) => ({ ok: true as const, m }), (e) => ({ ok: false as const, err: errMsg(e) })) : null,
      naverManagedCodes(today).then((c) => new Set(c), () => null),
    ]);
    const results = await pool(targets, 6, async (t) => {
      const code = krxCode(t.symbol);
      let coverage: EventCoverage;
      let events: StockEvent[] = [];
      if (!corp) {
        coverage = { status: "unknown", note: "공시 미확인 — DART_API_KEY 미설정", checkedAt: null };
      } else if (!corp.ok) {
        coverage = { status: "unknown", note: `공시 미확인 — DART 고유번호 조회 실패 (${corp.err})`, checkedAt: null };
      } else if (!corp.m[code]) {
        coverage = { status: "unknown", note: "공시 미확인 — DART 고유번호를 찾지 못함", checkedAt: null };
      } else {
        try {
          const items = await dartList(corp.m[code], compact(from), compact(today), EVENT_ASSUMED.maxDartPages);
          events = items.map((d) => ({
            date: dashed(d.rcept_dt),
            kind: classifyDartTitle(d.report_nm),
            title: d.report_nm.trim(),
            source: "dart" as const,
            url: `https://dart.fss.or.kr/dsaf001/main.do?rcpNo=${d.rcept_no}`,
            scheduled: false,
          }));
          coverage = {
            status: "checked",
            note: `DART 최근 ${EVENT_ASSUMED.lookbackDays}일 공시 조회. 예정 일정은 DART에 없어 리서치 노트 일정만 표시. 주식담보는 공시 제목에 '담보'가 있는 경우만 분류`,
            checkedAt: today,
          };
        } catch (e) {
          coverage = { status: "unknown", note: `공시 미확인 — DART 조회 실패 (${errMsg(e)})`, checkedAt: null };
        }
      }
      const halted = await naverHalted(code, today).catch(() => null);
      const risk = krxRiskTags(t.symbol, {
        halted,
        haltedSource: "네이버 증권 거래상태",
        managed: managed ? managed.has(code) : null,
        managedSource: "네이버 증권 관리종목 목록",
        alert: null,
        alertSource: "투자주의·경고·위험 지정은 무료 자동 조회 소스 미확보",
        confirmedBars: t.bars,
        minBars: MIN_BARS,
      });
      return { t, coverage, events, risk };
    });
    for (const { t, coverage, events, risk } of results) {
      const sources = [coverage.status === "checked" ? `${EVENT_SOURCE_KO.dart}, ${today} 조회` : null, notes.source].filter(
        (x): x is string => !!x,
      );
      out[t.symbol] = {
        symbol: t.symbol,
        coverage,
        events: sortEvents([...events, ...(notes.bySymbol.get(t.symbol.toUpperCase()) ?? [])]),
        risk,
        links: eventLinks(t.symbol, t.name),
        sources,
      };
    }
    return out;
  }

  // US: earnings dates (Finnhub) when a key is set, plus the research notes. No dilution feed.
  let earnings: EarningsDate[] | null = null;
  let earnErr = "FINNHUB_API_KEY 미설정";
  if (hasFinnhubKey()) {
    try {
      earnings = await finnhubEarnings(addDays(today, -10), to);
    } catch (e) {
      earnErr = `Finnhub 조회 실패 (${errMsg(e)})`;
    }
  }
  for (const t of targets) {
    const sym = t.symbol.toUpperCase();
    const own: StockEvent[] = (earnings ?? [])
      .filter((e) => e.symbol === sym)
      .map((e) => ({
        date: e.date,
        kind: "earnings" as const,
        title: `실적 발표${e.hour === "bmo" ? " (개장 전)" : e.hour === "amc" ? " (마감 후)" : ""}`,
        source: "finnhub" as const,
        scheduled: true,
      }));
    const coverage: EventCoverage = earnings
      ? {
          status: "partial",
          note: "실적 발표일만 확인 (Finnhub). 증자·전환사채 등 SEC 공시는 미확인 — EDGAR에서 확인",
          checkedAt: today,
        }
      : {
          status: "unknown",
          note: `공시·실적 일정 미확인 — ${earnErr}. 리서치 노트 일정만 표시 (완전한 목록 아님)`,
          checkedAt: null,
        };
    out[t.symbol] = {
      symbol: t.symbol,
      coverage,
      events: sortEvents([...own, ...(notes.bySymbol.get(sym) ?? [])]),
      risk: [],
      links: eventLinks(t.symbol, t.name),
      sources: [earnings ? `${EVENT_SOURCE_KO.finnhub}, ${today} 조회` : null, notes.source].filter((x): x is string => !!x),
    };
  }
  return out;
}

/** Fallback when the whole layer failed: everything 미확인, nothing passed. */
export function unknownEvents(marketId: MarketId, t: EventTarget, reason: string): StockEvents {
  return {
    symbol: t.symbol,
    coverage: { status: "unknown", note: `공시 미확인 — ${reason}`, checkedAt: null },
    events: [],
    risk:
      marketId === "kr"
        ? krxRiskTags(t.symbol, {
            halted: null,
            haltedSource: "네이버 증권 거래상태",
            managed: null,
            managedSource: "네이버 증권 관리종목 목록",
            alert: null,
            alertSource: "투자주의·경고·위험 지정은 무료 자동 조회 소스 미확보",
            confirmedBars: t.bars,
            minBars: MIN_BARS,
          })
        : [],
    links: eventLinks(t.symbol, t.name),
    sources: [],
  };
}

/** Like getEvents, but never throws: a failure gives "unknown" for every stock. */
export async function getEventsSafe(marketId: MarketId, targets: EventTarget[]): Promise<Record<string, StockEvents>> {
  try {
    return await getEvents(marketId, targets);
  } catch (e) {
    return Object.fromEntries(targets.map((t) => [t.symbol, unknownEvents(marketId, t, errMsg(e))]));
  }
}

/**
 * Stocks the selection funnel removed before its events stage: disclosures are
 * not looked up (one DART request per stock would not fit the run), but the bulk
 * trading status (거래정지 from the live list, 관리종목 list) still applies.
 */
export function lightEvents(
  marketId: MarketId,
  t: EventTarget,
  status: { halted: boolean | null; managed: boolean | null },
): StockEvents {
  const base = unknownEvents(marketId, t, "선정 퍼널 5단계 이전 탈락 종목은 공시를 조회하지 않음 (요청 수 절감)");
  if (marketId !== "kr") return base;
  return {
    ...base,
    risk: krxRiskTags(t.symbol, {
      halted: status.halted,
      haltedSource: "네이버 증권 종목 목록 거래상태",
      managed: status.managed,
      managedSource: "네이버 증권 관리종목 목록",
      alert: null,
      alertSource: "투자주의·경고·위험 지정은 무료 자동 조회 소스 미확보",
      confirmedBars: t.bars,
      minBars: MIN_BARS,
    }),
  };
}

/** 관리종목 codes (KR), null when the list could not be read. */
export async function managedCodesSafe(): Promise<Set<string> | null> {
  try {
    return new Set(await naverManagedCodes(todayIn("kr")));
  } catch {
    return null;
  }
}
