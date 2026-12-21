// Server loader for the consolidated portfolio view (/exposure). Personal data:
// callers check access first; never call inside 'use cache'. Prices and the
// risk budget are public data and may come from caches.
//
// Outside the book (CLAUDE.md): reads positions, balances, prices and the
// chart layer's market stage (through the risk budget) and changes none of them.

import { getHistoryCached, getQuotes } from "../portfolio-market";
import { getSettings, listPositions, today } from "../portfolio-store";
import { ACCOUNT_IDS, ACCOUNT_LABEL, type AccountId, type Currency, type Position, type Settings } from "../portfolio-types";
import { listIrpProducts } from "../irp/store";
import { holdingValue } from "../irp/rules";
import { loadUniverse } from "../stock-universe";
import { accountLimits } from "../risk-budget/rules";
import { getRiskBudgetContext, primaryBudget } from "../risk-budget/state";
import { fetchNaverEtf, isNotEtf, listLookThrough, saveAuto, effectiveLookThrough, type StoredLookThrough } from "./lookthrough";
import {
  APP_SECTOR_TO_PSECTOR,
  type ConcentrationFinding,
  type CorrelationResult,
  type DailyCloses,
  type ExposureReport,
  type FxScenario,
  type Holding,
  type LookThrough,
  type OpenRiskSummary,
  type StressResult,
  buildExposure,
  concentration,
  correlation,
  fxScenario,
  openRiskSummary,
  worstWindow,
} from "./rules";

export type ExposureScope = AccountId | "all";

export type BudgetRow = { account: AccountId; currency: Currency; equity: number; maxOpenRiskPct: number; budgetKrw: number; index: string };

export type ExposureView = {
  today: string;
  scope: ExposureScope;
  settings: Settings;
  fx: number;
  /** Every account (for the toggle). */
  all: ExposureReport;
  report: ExposureReport;
  findings: ConcentrationFinding[];
  corr: CorrelationResult;
  stress: StressResult;
  fxScen: FxScenario;
  openRisk: OpenRiskSummary;
  budgetRows: BudgetRow[];
  budgetVersion: string | null;
  /** Look-through rows for the ETFs held (stored + effective). */
  etfs: { symbol: string; name: string; valueKrw: number; stored: StoredLookThrough | null; effective: LookThrough | null }[];
  notes: string[];
};

const LT_REFRESH_MS = 24 * 3600_000;
const NOT_ETF_REFRESH_MS = 30 * 24 * 3600_000;
const isKr = (s: string) => /^[0-9A-Z]{6}\.(KS|KQ)$/.test(s);

/** Fetches Naver's ETF analysis for held KRX codes whose stored copy is missing or old. Errors keep the old copy. */
async function refreshLookThrough(symbols: { symbol: string; name: string }[], stored: StoredLookThrough[], resolve: (code: string) => string, notes: string[]) {
  const now = Date.now();
  const due = symbols.filter(({ symbol }) => {
    if (!isKr(symbol)) return false;
    const r = stored.find((x) => x.symbol === symbol);
    if (!r || r.autoFetchedAt == null) return true;
    return now - r.autoFetchedAt > (isNotEtf(r) ? NOT_ETF_REFRESH_MS : LT_REFRESH_MS);
  });
  if (!due.length) return false;
  await Promise.all(
    due.map(async ({ symbol, name }) => {
      try {
        const auto = await fetchNaverEtf(symbol, resolve);
        await saveAuto(symbol, name, auto ? { auto, error: null } : { auto: null, error: null, notEtf: true });
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        notes.push(`ETF 구성종목 조회 실패 (${name}): ${msg} — 저장된 이전 값 사용`);
        await saveAuto(symbol, name, { auto: null, error: msg }).catch(() => {});
      }
    }),
  );
  return true;
}

/** Daily closes keyed by the exchange's local date. */
async function closesOf(symbol: string): Promise<DailyCloses | null> {
  try {
    const h = await getHistoryCached(symbol);
    const tz = isKr(symbol) || h.currency === "KRW" ? "Asia/Seoul" : symbol.includes("=X") ? "UTC" : "America/New_York";
    const dates: string[] = [];
    const closes: number[] = [];
    for (const b of h.bars) {
      if (!(b.c > 0)) continue;
      const d = new Date(b.t * 1000).toLocaleDateString("sv-SE", { timeZone: tz });
      if (dates.at(-1) === d) closes[closes.length - 1] = b.c;
      else {
        dates.push(d);
        closes.push(b.c);
      }
    }
    return dates.length ? { dates, closes } : null;
  } catch {
    return null;
  }
}

export async function loadExposureView(scope: ExposureScope): Promise<ExposureView> {
  const notes: string[] = [];
  const d = today();
  const [settings, positions, products, krUni, usUni, stored0] = await Promise.all([
    getSettings(),
    listPositions("open"),
    listIrpProducts(),
    loadUniverse("kr"),
    loadUniverse("us"),
    listLookThrough(),
  ]);
  const fx = settings.fxUsdKrw;
  const members = new Map([...krUni.members, ...usUni.members].map((m) => [m.symbol, m]));
  const resolve = (code: string) => (members.has(`${code}.KS`) ? `${code}.KS` : members.has(`${code}.KQ`) ? `${code}.KQ` : `${code}.KS`);

  // 1. ETF detection / look-through for every held KRX code (cached in etf_lookthrough).
  const listed = [
    ...positions.map((p) => ({ symbol: p.symbol, name: p.name })),
    ...products.flatMap((p) => (p.symbol ? [{ symbol: p.symbol, name: p.name }] : [])),
  ];
  const stored = (await refreshLookThrough(listed, stored0, resolve, notes)) ? await listLookThrough() : stored0;
  const storedBy = new Map(stored.map((r) => [r.symbol, r]));
  const ltMap = new Map<string, LookThrough>();
  for (const r of stored) {
    const e = effectiveLookThrough(r);
    if (e) ltMap.set(r.symbol, e);
  }
  const isEtf = (symbol: string) => {
    const r = storedBy.get(symbol);
    return !!r && (!!r.manual || (!!r.auto && !isNotEtf(r)));
  };

  // 2. Holdings: positions, IRP products, cash, and the unexplained remainder per account × currency.
  const quotes = await getQuotes(listed.map((x) => x.symbol));
  const holdings: Holding[] = [];
  const posValue = (p: Position) => p.qty * (quotes.get(p.symbol)?.price ?? p.entryPrice);
  for (const p of positions) {
    const ccy: Currency = p.market === "us" ? "USD" : "KRW";
    const price = quotes.get(p.symbol)?.price ?? null;
    if (price == null) notes.push(`${p.name}: 시세 없음 → 진입가로 평가`);
    const v = posValue(p);
    const m = members.get(p.symbol);
    const etf = isEtf(p.symbol);
    holdings.push({
      id: `pos:${p.id}`,
      account: p.accountId,
      symbol: p.symbol,
      name: p.name || p.symbol,
      kind: etf ? "etf" : "stock",
      currency: ccy,
      valueLocal: v,
      valueKrw: ccy === "USD" ? v * fx : v,
      country: p.market === "us" ? "US" : "KR",
      sector: etf ? null : m?.sectorId ? (APP_SECTOR_TO_PSECTOR[m.sectorId] ?? null) : null,
      riskClass: "risk",
      position: { id: p.id, entry: p.entryPrice, stop: p.stop, qty: p.qty, price },
    });
  }
  let irpProductsValue = 0;
  for (const p of products) {
    const price = p.symbol ? (quotes.get(p.symbol)?.price ?? null) : null;
    const v = holdingValue({ product: p, price });
    if (v == null) {
      notes.push(`IRP ${p.name}: 시세 없음 → 합계에서 빠짐`);
      continue;
    }
    if (v <= 0) continue;
    irpProductsValue += v;
    const listedEtf = p.symbol ? isEtf(p.symbol) : false;
    const m = p.symbol ? members.get(p.symbol) : undefined;
    holdings.push({
      id: `irp:${p.id}`,
      account: "irp",
      symbol: p.symbol,
      name: p.name,
      kind: p.symbol ? (listedEtf ? "etf" : "stock") : "fund",
      currency: "KRW",
      valueLocal: v,
      valueKrw: v,
      country: p.symbol ? "KR" : p.assetClass === "usEquity" ? "US" : "KR",
      sector: !p.symbol
        ? p.assetClass === "safe"
          ? "CASH"
          : p.assetClass === "bond"
            ? "BOND"
            : null
        : listedEtf
          ? null
          : m?.sectorId
            ? (APP_SECTOR_TO_PSECTOR[m.sectorId] ?? null)
            : null,
      riskClass: p.riskClass,
    });
  }
  for (const a of ACCOUNT_IDS) {
    for (const ccy of ["KRW", "USD"] as Currency[]) {
      const b = settings.accounts[a].balances[ccy];
      const k = ccy === "USD" ? fx : 1;
      if (b.cash > 0)
        holdings.push({ id: `cash:${a}:${ccy}`, account: a, symbol: null, name: `${ACCOUNT_LABEL[a]} 현금 (${ccy})`, kind: "cash", currency: ccy, valueLocal: b.cash, valueKrw: b.cash * k, country: null, sector: null, riskClass: "safe" });
      // IRP with registered products: the products + cash are the balance. Otherwise the entered equity is.
      const known = a === "irp" && products.length ? null : positions.filter((p) => p.accountId === a && (p.market === "us" ? "USD" : "KRW") === ccy).reduce((x, p) => x + posValue(p), 0);
      if (known == null) continue;
      const rest = b.equity - b.cash - known;
      if (rest > 1)
        holdings.push({
          id: `rest:${a}:${ccy}`,
          account: a,
          symbol: null,
          name: `${ACCOUNT_LABEL[a]} 미등록 잔고 (${ccy})`,
          kind: "unknown",
          currency: ccy,
          valueLocal: rest,
          valueKrw: rest * k,
          country: null,
          sector: null,
          riskClass: null,
        });
      else if (rest < -Math.max(1, b.equity * 0.01) && b.equity > 0 && (scope === "all" || scope === a))
        notes.push(`${ACCOUNT_LABEL[a]} ${ccy}: 설정의 평가금액(${Math.round(b.equity).toLocaleString()})이 현금+포지션 평가액보다 작음 — 설정 잔고 갱신 필요`);
    }
  }
  if (products.length && settings.accounts.irp.balances.KRW.equity > 0 && (scope === "all" || scope === "irp")) {
    const diff = settings.accounts.irp.balances.KRW.equity - (irpProductsValue + settings.accounts.irp.balances.KRW.cash);
    if (Math.abs(diff) > settings.accounts.irp.balances.KRW.equity * 0.05)
      notes.push(`IRP: 등록 상품+현금 평가액이 설정의 IRP 평가금액과 ${Math.round(Math.abs(diff)).toLocaleString()}원 다름 (상품 기준으로 계산)`);
  }

  // 3. Exposure + concentration.
  const all = buildExposure(holdings, ltMap, "all", d);
  const report = scope === "all" ? all : buildExposure(holdings, ltMap, scope, d);
  const findings = concentration(report, settings.portfolio);

  // 4. Correlation + stress on the instruments with a price history.
  const bySymbol = new Map<string, { symbol: string; name: string; valueKrw: number; usd: boolean }>();
  for (const h of report.holdings) {
    if (!h.symbol) continue;
    const x = bySymbol.get(h.symbol) ?? { symbol: h.symbol, name: h.name, valueKrw: 0, usd: h.currency === "USD" };
    x.valueKrw += h.valueKrw;
    bySymbol.set(h.symbol, x);
  }
  const instruments = Array.from(bySymbol.values()).sort((a, b) => b.valueKrw - a.valueKrw);
  const [series, fxSeries] = await Promise.all([Promise.all(instruments.map((i) => closesOf(i.symbol))), instruments.some((i) => i.usd) ? closesOf("KRW=X") : null]);
  const withSeries = instruments.flatMap((it, i) => (series[i] ? [{ ...it, series: series[i]! }] : []));
  const noSeries = instruments.filter((_, i) => !series[i]);
  if (noSeries.length) notes.push(`가격 이력 없음: ${noSeries.map((x) => x.name).join(", ")}`);
  if (instruments.some((i) => i.usd) && !fxSeries) notes.push("원/달러 이력(KRW=X)을 불러오지 못해 스트레스에서 환율 변동을 빼고 계산");
  const corr = correlation(withSeries, report.totalKrw);
  const cashKrw = report.holdings.filter((h) => h.kind === "cash").reduce((a, h) => a + h.valueKrw, 0);
  const opaqueKrw = report.holdings.filter((h) => !h.symbol && h.kind !== "cash").reduce((a, h) => a + h.valueKrw, 0) + noSeries.reduce((a, x) => a + x.valueKrw, 0);
  const stress = worstWindow(
    withSeries.map((x) => ({ ...x, fx: x.usd ? fxSeries : null })),
    cashKrw,
    opaqueKrw,
  );
  const fxScen = fxScenario(report);

  // 5. Open risk vs the risk budget (accounts that hold trade positions, plus both general accounts).
  let budgetRows: BudgetRow[] = [];
  let budgetVersion: string | null = null;
  try {
    const ctx = await getRiskBudgetContext();
    budgetVersion = ctx.version;
    const accounts = ACCOUNT_IDS.filter((a) => (scope === "all" || scope === a) && (a !== "irp" || positions.some((p) => p.accountId === "irp")));
    budgetRows = accounts.flatMap((a) =>
      (["KRW", "USD"] as Currency[]).flatMap((ccy) => {
        const eq = settings.accounts[a].balances[ccy].equity;
        if (!(eq > 0)) return [];
        const ib = primaryBudget(ctx, ccy === "USD" ? "us" : "kr");
        const lim = accountLimits(settings.accounts[a].rules, ib.budget);
        const k = ccy === "USD" ? fx : 1;
        return [{ account: a, currency: ccy, equity: eq * k, maxOpenRiskPct: lim.maxOpenRiskPct, budgetKrw: (eq * k * lim.maxOpenRiskPct) / 100, index: ib.label }];
      }),
    );
  } catch (e) {
    notes.push(`위험 예산을 불러오지 못함: ${e instanceof Error ? e.message : e}`);
  }
  const budgetKrw = budgetRows.length ? budgetRows.reduce((a, r) => a + r.budgetKrw, 0) : null;
  const openRisk = openRiskSummary(report.holdings, fx, budgetKrw);

  const etfValue = new Map<string, number>();
  for (const h of report.holdings) if (h.kind === "etf" && h.symbol) etfValue.set(h.symbol, (etfValue.get(h.symbol) ?? 0) + h.valueKrw);
  const etfs = Array.from(etfValue.entries())
    .map(([symbol, valueKrw]) => ({
      symbol,
      name: report.holdings.find((h) => h.symbol === symbol)?.name ?? symbol,
      valueKrw,
      stored: storedBy.get(symbol) ?? null,
      effective: ltMap.get(symbol) ?? null,
    }))
    .sort((a, b) => b.valueKrw - a.valueKrw);

  return { today: d, scope, settings, fx, all, report, findings, corr, stress, fxScen, openRisk, budgetRows, budgetVersion, etfs, notes };
}

/** Concentration findings on all accounts combined (for alerts). */
export async function loadConcentrationFindings(): Promise<{ today: string; findings: ConcentrationFinding[] }> {
  const v = await loadExposureView("all");
  return { today: v.today, findings: v.findings };
}
