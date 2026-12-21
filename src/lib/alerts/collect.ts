// Server loader for /api/alerts: runs every alert section against the DB and live data.
// Personal data: only the alerts route (ALERTS_TOKEN) and private pages may call this;
// never from a 'use cache' scope. Each section is isolated: one that throws or times out
// is reported as 알림 점검 실패 and its earlier alerts are kept open (not resolved).

import { classifyMaPosition } from "../ma-position";
import { confirmedBars } from "../market-data";
import { dbStatus, getDb } from "../db/client";
import { marketDate } from "../decision-log";
import { getEventsSafe } from "../events";
import type { StockEvent } from "../events/types";
import { evaluateHoldings } from "../holdings";
import { irpBalanceSource } from "../irp/balance-source";
import { allocation, type PricedHolding } from "../irp/rules";
import { listIrpProducts } from "../irp/store";
import type { Decision, MarketStage, WaitFlagId } from "../analysis";
import { getHistoryCached, getQuotes } from "../portfolio-market";
import { getSettings, listPlans, listPositions, listWatch, today } from "../portfolio-store";
import type { AccountId, Position } from "../portfolio-types";
import { expectedSessionDate } from "../prices";
import { isCovered } from "../calendar";
import { loadStates } from "../prices/store";
import { loadBudgetBundle } from "../risk-budget/account";
import type { BudgetLevel } from "../risk-budget/rules";
import { loadUniverse } from "../stock-universe";
import { latestCronRuns } from "../cron-log";
import { loadBrokerAlerts } from "../broker/view";
import { loadGateAlertInput } from "../gate/state";
import { holdingAlerts } from "./holding-alerts";
import { loadConcentrationAlerts } from "./index";
import {
  ALERT_ASSUMED,
  type Alert,
  type AlertSection,
  type BudgetPoint,
  type DecisionPoint,
  budgetChangeAlerts,
  cronAlerts,
  decisionRecordAlerts,
  envAlerts,
  eventAlerts,
  fromBrokerAlerts,
  fromConcentrationAlerts,
  fromHoldingAlerts,
  gateAlerts,
  irpAlerts,
  maTypeAlerts,
  priceStoreAlerts,
  sectionFailedAlert,
  watchReviewAlerts,
} from "./rules";

const MARKETS = ["kr", "us"] as const;
type M = (typeof MARKETS)[number];

export type SectionResult = { section: AlertSection; ok: boolean; ms: number; note?: string };

export type Collected = { alerts: Alert[]; sections: SectionResult[]; notes: string[] };

const SECTION_TIMEOUT_MS = 40_000;

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${Math.round(ms / 1000)}초 안에 끝나지 않음`)), ms);
    p.then(
      (v) => (clearTimeout(t), resolve(v)),
      (e) => (clearTimeout(t), reject(e)),
    );
  });
}

export async function collectAlerts(now = new Date()): Promise<Collected> {
  const notes: string[] = [];
  const hasDb = dbStatus().ok;
  const sections: [AlertSection, () => Promise<Alert[]>][] = [["env", async () => envAlerts(process.env)]];
  if (!hasDb) {
    notes.push("데이터베이스가 없어 환경변수 외 점검과 중복 방지를 하지 못했습니다.");
  } else {
    // Open positions are read once and shared by the sections that need them.
    let positionsP: Promise<Position[]> | null = null;
    const positions = () => (positionsP ??= listPositions("open"));
    sections.push(
      ["holdings", () => holdingsSection(positions)],
      ["concentration", async () => fromConcentrationAlerts(await loadConcentrationAlerts())],
      ["broker", async () => fromBrokerAlerts(await loadBrokerAlerts())],
      ["watch", () => watchSection(notes)],
      ["budget", budgetSection],
      ["irp", irpSection],
      ["events", () => eventsSection(positions, notes)],
      ["maType", () => maTypeSection(positions)],
      ["prices", () => pricesSection(now)],
      ["decisions", () => decisionsSection(now)],
      ["cron", async () => cronAlerts(await latestCronRuns())],
      ["gate", async () => {
        const { prev, cur } = await loadGateAlertInput();
        return gateAlerts(prev, cur);
      }],
    );
  }
  const results = await Promise.all(
    sections.map(async ([section, fn]) => {
      const t0 = Date.now();
      try {
        const alerts = await withTimeout(fn(), SECTION_TIMEOUT_MS);
        return { alerts, r: { section, ok: true, ms: Date.now() - t0 } as SectionResult };
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        return { alerts: [sectionFailedAlert(section, msg)], r: { section, ok: false, ms: Date.now() - t0, note: msg.slice(0, 200) } as SectionResult };
      }
    }),
  );
  return { alerts: results.flatMap((x) => x.alerts), sections: results.map((x) => x.r), notes };
}

// ---------------------------------------------------------------- sections

async function holdingsSection(positions: () => Promise<Position[]>): Promise<Alert[]> {
  const [settings, open, budget] = await Promise.all([getSettings(), positions(), loadBudgetBundle().catch(() => null)]);
  const d = today();
  const evals = await evaluateHoldings(open, settings, budget, d);
  const extras = evals.map((e) => ({ positionId: e.position.id, exitKinds: (e.exit?.reasons ?? []).map((r) => r.kind) }));
  return fromHoldingAlerts(holdingAlerts(evals, d), extras);
}

type SnapRow = { symbol: string; market: string; trade_date: string; decision: string; wait_flags: unknown; close: number; rn: number | string };
const parse = <T,>(v: unknown, d: T): T => (v == null ? d : typeof v === "string" ? (JSON.parse(v) as T) : (v as T));

async function watchSection(notes: string[]): Promise<Alert[]> {
  const [watch, plans] = await Promise.all([listWatch(), listPlans()]);
  const items = new Map<string, { name: string; via: string[] }>();
  for (const w of watch) items.set(w.symbol, { name: w.name || w.symbol, via: ["관심종목"] });
  for (const p of plans)
    if (p.decision === "watch" && (p.status === "draft" || p.status === "active")) {
      const it = items.get(p.symbol) ?? { name: p.name || p.symbol, via: [] };
      it.via.push("관망 계획서");
      items.set(p.symbol, it);
    }
  if (!items.size) return [];
  const db = await getDb();
  const symbols = [...items.keys()];
  const [rows, latest] = await Promise.all([
    db.query<SnapRow>(
      `SELECT * FROM (
         SELECT symbol, market, trade_date, decision, wait_flags, close,
                row_number() OVER (PARTITION BY market, symbol ORDER BY trade_date DESC) AS rn
           FROM decision_snapshots WHERE symbol IN (SELECT jsonb_array_elements_text($1::text::jsonb))
       ) t WHERE rn <= 2`,
      [JSON.stringify(symbols)],
    ),
    db.query<{ market: string; d: string }>(`SELECT market, max(trade_date) AS d FROM decision_snapshots GROUP BY market`),
  ]);
  const lastDate = new Map(latest.map((r) => [String(r.market), String(r.d)]));
  const pt = (r: SnapRow): DecisionPoint => ({ tradeDate: String(r.trade_date), decision: r.decision as Decision, waitFlags: parse<WaitFlagId[]>(r.wait_flags, []), close: Number(r.close) });
  const recorded = new Set(rows.map((r) => String(r.symbol)));
  const missing = symbols.filter((s) => !recorded.has(s));
  if (missing.length) notes.push(`관망 종목 ${missing.length}개는 유니버스 밖이라 판정 기록이 없어 재검토 알림 대상이 아닙니다.`);
  return watchReviewAlerts(
    symbols.flatMap((symbol) => {
      const mine = rows.filter((r) => String(r.symbol) === symbol).sort((a, b) => Number(a.rn) - Number(b.rn));
      const last = mine[0];
      // Only a change recorded on the market's latest trade date is new.
      if (!last || String(last.trade_date) !== lastDate.get(String(last.market))) return [];
      const it = items.get(symbol)!;
      return [{ symbol, name: it.name, via: it.via.join("·"), last: pt(last), prev: mine[1] ? pt(mine[1]) : null }];
    }),
  );
}

async function budgetSection(): Promise<Alert[]> {
  const db = await getDb();
  const out: Alert[] = [];
  for (const m of MARKETS) {
    const dates = await db.query<{ trade_date: string }>(`SELECT DISTINCT trade_date FROM risk_budget_snapshots WHERE market = $1 ORDER BY trade_date DESC LIMIT 2`, [m]);
    if (dates.length < 2) continue;
    const rows = await db.query(`SELECT trade_date, index_symbol, index_label, market_stage, level, flag_count FROM risk_budget_snapshots WHERE market = $1 AND trade_date IN ($2, $3)`, [
      m,
      dates[0].trade_date,
      dates[1].trade_date,
    ]);
    const pts = (d: string): BudgetPoint[] =>
      rows
        .filter((r) => String(r.trade_date) === d)
        .map((r) => ({
          tradeDate: d,
          indexSymbol: String(r.index_symbol),
          indexLabel: String(r.index_label),
          marketStage: (r.market_stage as MarketStage | null) ?? null,
          level: Number(r.level) as BudgetLevel,
          flagCount: Number(r.flag_count),
        }));
    out.push(...budgetChangeAlerts(m, pts(String(dates[1].trade_date)), pts(String(dates[0].trade_date))));
  }
  return out;
}

async function irpSection(): Promise<Alert[]> {
  const [settings, products, balance] = await Promise.all([getSettings(), listIrpProducts(), irpBalanceSource().load()]);
  if (!products.length) return [];
  const quotes = await getQuotes(products.flatMap((p) => (p.symbol ? [p.symbol] : [])));
  // Same join as loadIrpView: the balance (what is held) onto the registered products (how each is classified).
  const matched = new Set<number>();
  const holdings: PricedHolding[] = products.map((p) => {
    const i = balance.holdings.findIndex((h, k) => !matched.has(k) && (p.symbol ? h.symbol === p.symbol : h.name === p.name));
    if (i >= 0) matched.add(i);
    const h = i >= 0 ? balance.holdings[i] : null;
    return { product: { ...p, qty: h?.qty ?? 0, manualValue: h ? h.value : p.manualValue }, price: p.symbol ? (quotes.get(p.symbol)?.price ?? null) : null };
  });
  const a = allocation(holdings, balance.cash, settings.irp);
  return irpAlerts({ riskPct: a.riskPct, maxRiskPct: settings.irp.maxRiskPct, unpriced: a.unpriced });
}

function heldSymbols(open: Position[], filter: (p: Position) => boolean = () => true) {
  const by = new Map<string, { symbol: string; name: string; market: M; accounts: AccountId[] }>();
  for (const p of open) {
    if (!filter(p)) continue;
    const x = by.get(p.symbol) ?? { symbol: p.symbol, name: p.name || p.symbol, market: p.market, accounts: [] };
    if (!x.accounts.includes(p.accountId)) x.accounts.push(p.accountId);
    by.set(p.symbol, x);
  }
  return [...by.values()];
}

async function eventsSection(positions: () => Promise<Position[]>, notes: string[]): Promise<Alert[]> {
  const held = heldSymbols(await positions());
  const out: Alert[] = [];
  for (const m of MARKETS) {
    const mine = held.filter((h) => h.market === m);
    if (!mine.length) continue;
    const ev = await getEventsSafe(m, mine.map((h) => ({ symbol: h.symbol, name: h.name, bars: null })));
    const unknown = mine.filter((h) => ev[h.symbol]?.coverage.status === "unknown");
    if (unknown.length) notes.push(`${m === "kr" ? "한국" : "미국"} 보유 ${unknown.length}종목은 공시 미확인 (이벤트 없음이 아님).`);
    const byS: Record<string, StockEvent[]> = Object.fromEntries(mine.map((h) => [h.symbol, ev[h.symbol]?.events ?? []]));
    out.push(...eventAlerts(mine, byS, marketDate(new Date(), m)));
  }
  return out;
}

async function maTypeSection(positions: () => Promise<Position[]>): Promise<Alert[]> {
  const held = heldSymbols(await positions(), (p) => p.accountId === "general-long");
  const items = await Promise.all(
    held.map(async (h) => {
      const hist = await getHistoryCached(h.symbol).catch(() => null);
      if (!hist) return null;
      const bars = confirmedBars(hist);
      if (bars.length < 202) return null;
      const closes = bars.map((b) => b.c);
      const last = classifyMaPosition(closes);
      const prev = classifyMaPosition(closes.slice(0, -1));
      return {
        symbol: h.symbol,
        name: h.name,
        closeDate: marketDate(bars[bars.length - 1].t, h.market),
        prev: prev.code,
        last: last.code,
        lastLabel: last.label,
        close: closes[closes.length - 1],
        sma20: last.sma20,
        sma60: last.sma60,
        sma200: last.sma200,
      };
    }),
  );
  return maTypeAlerts(items.filter((x): x is NonNullable<typeof x> => x != null));
}

async function pricesSection(now: Date): Promise<Alert[]> {
  const out: Alert[] = [];
  for (const m of MARKETS) {
    const uni = await loadUniverse(m);
    const symbols = uni.members.map((x) => x.symbol);
    const states = await loadStates(symbols);
    const expectedD = expectedSessionDate(m, new Date(now.getTime() - ALERT_ASSUMED.priceGraceMin * 60_000));
    let stored = 0;
    let behind = 0;
    let latestD: string | null = null;
    for (const s of symbols) {
      const st = states.get(s);
      if (!st || st.bars === 0 || !st.lastD) continue;
      stored++;
      if (st.lastD < expectedD) behind++;
      if (!latestD || st.lastD > latestD) latestD = st.lastD;
    }
    out.push(...priceStoreAlerts({ market: m, expectedD, members: symbols.length, stored, behind, latestD, covered: isCovered(expectedD) }));
  }
  return out;
}

async function decisionsSection(now: Date): Promise<Alert[]> {
  const db = await getDb();
  const out: Alert[] = [];
  for (const m of MARKETS) {
    const [rec, store] = await Promise.all([
      db.query<{ d: string | null }>(`SELECT max(trade_date) AS d FROM decision_snapshots WHERE market = $1`, [m]),
      db.query<{ d: string | null }>(`SELECT max(last_d) AS d FROM price_symbols WHERE market = $1`, [m]),
    ]);
    const expected = expectedSessionDate(m, new Date(now.getTime() - ALERT_ASSUMED.recordGraceMin * 60_000));
    const storeD = store[0]?.d ? String(store[0].d) : null;
    // The calendar says which session is due (holidays and early closes applied). Outside its
    // years a trade date counts as due only once the store has it (no bar on a holiday, no alarm).
    const dueD = isCovered(expected) ? expected : storeD ? (storeD < expected ? storeD : expected) : expected;
    out.push(...decisionRecordAlerts({ market: m, dueD, lastRecorded: rec[0]?.d ? String(rec[0].d) : null, storeD }));
  }
  return out;
}
