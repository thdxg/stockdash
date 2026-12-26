// Consolidated portfolio view: exposure, ETF look-through, concentration,
// correlation and whole-portfolio risk. A layer OUTSIDE 「차트로 결정한다」
// (CLAUDE.md "Analysis scope"): portfolio concentration and risk across the
// three accounts. It reads positions, balances, prices and the risk budget; it
// never changes chart decisions, A–F types or wait flags.
//
// Every threshold is a 가정값 tagged PORTFOLIO_ASSUMPTIONS_VERSION; changing a
// number means a new version. Pure module (checked by scripts/check-exposure.ts).

import { isKrxBareCode } from "../krx-code";
import { ACCOUNT_IDS, type AccountId, type Currency } from "../portfolio-types";
import type { ConcentrationKind, ExposureException, PortfolioSettings } from "./settings";

export * from "./settings";

export { PORTFOLIO_ASSUMPTIONS_VERSION } from "./settings";

export const PORTFOLIO_ASSUMED = {
  /** A look-through list older than this (days since its 기준일) gets a warning. */
  lookthroughStaleDays: 30,
  /** Correlation: daily returns over this many sessions, at least this many overlapping days per pair. */
  corrDays: 60,
  corrMinOverlap: 40,
  /** Pairs at or above this correlation are linked into one 묶음 (single linkage). */
  clusterRho: 0.7,
  /** Stress window length (trading days) and history searched (calendar years). */
  stressDays: 20,
  stressYears: 2,
  /** FX scenario: KRW/USD moves of ±this %. */
  fxShockPct: 10,
} as const;

// ---------------------------------------------------------------- sectors

/** One taxonomy for both markets (GICS level, the level ETF breakdowns come in). */
export type PSector =
  | "IT"
  | "COMMUNICATION"
  | "CONSUMER_DISCRETIONARY"
  | "CONSUMER_STAPLES"
  | "FINANCIALS"
  | "HEALTHCARE"
  | "INDUSTRIALS"
  | "ENERGY"
  | "MATERIALS"
  | "UTILITIES"
  | "REAL_ESTATE"
  | "BOND"
  | "CASH"
  | "UNCLASSIFIED";

export const PSECTOR_KO: Record<PSector, string> = {
  IT: "IT·반도체",
  COMMUNICATION: "커뮤니케이션·인터넷",
  CONSUMER_DISCRETIONARY: "경기소비재·자동차",
  CONSUMER_STAPLES: "필수소비재·화장품",
  FINANCIALS: "금융",
  HEALTHCARE: "헬스케어·바이오",
  INDUSTRIALS: "산업재·조선·2차전지",
  ENERGY: "에너지",
  MATERIALS: "소재·화학·철강",
  UTILITIES: "유틸리티",
  REAL_ESTATE: "부동산",
  BOND: "채권",
  CASH: "현금성",
  UNCLASSIFIED: "미분류",
};

/** Not a sector for the concentration limit. */
export const NON_SECTOR: PSector[] = ["BOND", "CASH", "UNCLASSIFIED"];

/**
 * App sector ids (universe.ts / universe-kr.ts) → the GICS-level taxonomy (가정값:
 * 2차전지 → 산업재 as GICS files cell makers under electrical equipment,
 * 화학/에너지 → 소재).
 */
export const APP_SECTOR_TO_PSECTOR: Record<string, PSector> = {
  // US
  tech: "IT",
  comm: "COMMUNICATION",
  discretionary: "CONSUMER_DISCRETIONARY",
  staples: "CONSUMER_STAPLES",
  financials: "FINANCIALS",
  health: "HEALTHCARE",
  industrials: "INDUSTRIALS",
  energy: "ENERGY",
  materials: "MATERIALS",
  utilities: "UTILITIES",
  realestate: "REAL_ESTATE",
  // KR
  semis: "IT",
  battery: "INDUSTRIALS",
  auto: "CONSUMER_DISCRETIONARY",
  bio: "HEALTHCARE",
  internet: "COMMUNICATION",
  heavy: "INDUSTRIALS",
  energychem: "MATERIALS",
  steel: "MATERIALS",
  telecom: "COMMUNICATION",
  entertainment: "COMMUNICATION",
  cosmetics: "CONSUMER_STAPLES",
  construction: "INDUSTRIALS",
};

/** Naver ETF breakdown codes → taxonomy. */
export const NAVER_SECTOR: Record<string, PSector> = {
  IT: "IT",
  COMMUNICATION: "COMMUNICATION",
  CONSUMER_DISCRETIONARY: "CONSUMER_DISCRETIONARY",
  CONSUMER_STAPLES: "CONSUMER_STAPLES",
  FINANCIALS: "FINANCIALS",
  HEALTHCARE: "HEALTHCARE",
  INDUSTRIALS: "INDUSTRIALS",
  ENERGY: "ENERGY",
  MATERIALS: "MATERIALS",
  UTILITIES: "UTILITIES",
  REAL_ESTATE: "REAL_ESTATE",
  UNCLASSIFIED: "UNCLASSIFIED",
};

export const COUNTRY_KO: Record<string, string> = {
  KR: "한국",
  US: "미국",
  JP: "일본",
  CN: "중국",
  HK: "홍콩",
  TW: "대만",
  EU: "유럽",
  MISC: "기타 국가",
  CASH: "현금(국가 무관)",
  UNKNOWN: "미분류",
};

/** Country → the currency its assets are priced in (unhedged look-through, 가정값). */
const COUNTRY_CCY: Record<string, string> = { KR: "KRW", US: "USD", JP: "JPY", CN: "CNY", HK: "HKD", TW: "TWD", EU: "EUR" };
export const CURRENCY_KO: Record<string, string> = {
  KRW: "원화",
  USD: "달러",
  JPY: "엔화",
  CNY: "위안화",
  HKD: "홍콩달러",
  TWD: "대만달러",
  EUR: "유로",
  OTHER: "기타 외화",
  UNKNOWN: "미분류",
};

// ---------------------------------------------------------------- holdings

export type HoldingKind = "stock" | "etf" | "fund" | "cash" | "unknown";
export const HOLDING_KIND_KO: Record<HoldingKind, string> = {
  stock: "주식",
  etf: "ETF",
  fund: "비상장 상품",
  cash: "현금",
  unknown: "미분류",
};

/** One direct holding in one account, valued in KRW. */
export type Holding = {
  id: string;
  account: AccountId;
  symbol: string | null;
  name: string;
  kind: HoldingKind;
  /** Trading currency. */
  currency: Currency;
  valueLocal: number;
  valueKrw: number;
  /** Stocks: listing country. */
  country: string | null;
  /** Stocks: sector in the GICS-level taxonomy (null = unknown). */
  sector: PSector | null;
  /** fund / cash / unknown: risk class (stocks are risk; ETFs come from the look-through). */
  riskClass: "risk" | "safe" | null;
  /** Trade positions: entry, stop, quantity, price (local currency). */
  position?: { id: string; entry: number; stop: number | null; qty: number; price: number | null };
};

/** An ETF's holdings breakdown (Naver ETF analysis and/or the owner's manual top 10). */
export type LookThrough = {
  symbol: string;
  name: string;
  source: "naver" | "manual" | "naver+manual";
  /** 기준일 of the constituent list (YYYY-MM-DD), null = unknown. */
  asOf: string | null;
  constituents: { key: string; symbol: string | null; name: string; weightPct: number | null }[];
  /** % by country code (KR, US, …, MISC). */
  countries: Record<string, number>;
  /** % by sector (bond/cash included). */
  sectors: Partial<Record<PSector, number>>;
  /** % by asset type. */
  assets: { equity: number; bond: number; cash: number; other: number };
  /** Currency-hedged ((H) in the name): foreign assets count as KRW. */
  hedged: boolean;
  notes: string[];
};

/** Merge key for one underlying stock: 6-digit KRX code, US ticker, else the name. */
export function stockKey(symbol: string | null, name: string): string {
  if (symbol) {
    const s = symbol.toUpperCase();
    const code = s.replace(/\.(KS|KQ)$/, "");
    if (isKrxBareCode(code)) return code;
    return s.replace(/\s+/g, "");
  }
  return `name:${name.trim().toUpperCase()}`;
}

/** Days between two YYYY-MM-DD dates. */
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

export function lookthroughStale(lt: Pick<LookThrough, "asOf">, today: string, days: number = PORTFOLIO_ASSUMED.lookthroughStaleDays): boolean {
  return lt.asOf == null || daysBetween(lt.asOf, today) > days;
}

// ---------------------------------------------------------------- exposure

export type Bucket = {
  key: string;
  label: string;
  valueKrw: number;
  pct: number;
  /** Held directly vs through ETFs. */
  direct: number;
  viaEtf: number;
  /** Where it comes from (holding or ETF names) with the amount. */
  sources: { name: string; account: AccountId; valueKrw: number; via: "direct" | "etf" }[];
};

export type ExposureReport = {
  scope: AccountId | "all";
  totalKrw: number;
  byAccount: Record<AccountId, number>;
  /** Effective (look-through) exposure. */
  stocks: Bucket[];
  sectors: Bucket[];
  countries: Bucket[];
  currencies: Bucket[];
  /** Trading-currency view (what the accounts hold, no look-through). */
  tradingCurrencies: Bucket[];
  riskSafe: Bucket[];
  /** ETF value not explained by the listed constituents (상위 10 밖 / 비중 미제공). */
  etfUnlisted: { symbol: string; name: string; valueKrw: number; reason: string }[];
  /** ETFs held without a look-through (country/sector/asset unknown). */
  noLookthrough: { symbol: string; name: string; valueKrw: number }[];
  staleLookthrough: { symbol: string; name: string; asOf: string | null }[];
  holdings: Holding[];
};

type Acc = Map<string, Bucket>;
function add(acc: Acc, key: string, label: string, v: number, src: Bucket["sources"][number]) {
  if (!(Math.abs(v) > 0)) return;
  const b = acc.get(key) ?? { key, label, valueKrw: 0, pct: 0, direct: 0, viaEtf: 0, sources: [] };
  b.valueKrw += v;
  if (src.via === "direct") b.direct += v;
  else b.viaEtf += v;
  const same = b.sources.find((s) => s.name === src.name && s.account === src.account && s.via === src.via);
  if (same) same.valueKrw += v;
  else b.sources.push({ ...src, valueKrw: v });
  acc.set(key, b);
}
const finish = (acc: Acc, total: number) =>
  Array.from(acc.values())
    .map((b) => ({ ...b, pct: total > 0 ? (b.valueKrw / total) * 100 : 0, sources: b.sources.sort((x, y) => y.valueKrw - x.valueKrw) }))
    .sort((a, b) => b.valueKrw - a.valueKrw);

/** Weights in % that sum to at most 100 (scaled down if the source over-reports). */
function capTo100(w: Record<string, number>): Record<string, number> {
  const sum = Object.values(w).reduce((a, b) => a + Math.max(0, b), 0);
  const k = sum > 100 ? 100 / sum : 1;
  return Object.fromEntries(Object.entries(w).filter(([, v]) => v > 0).map(([key, v]) => [key, v * k]));
}

/** Sector split of an ETF (%): listed sectors + bond + cash, the rest 미분류. */
export function etfSectorSplit(lt: LookThrough): Record<string, number> {
  const s: Record<string, number> = {};
  for (const [k, v] of Object.entries(lt.sectors)) if (k !== "UNCLASSIFIED" && k !== "BOND" && k !== "CASH" && v) s[k] = v;
  s.BOND = lt.assets.bond;
  s.CASH = lt.assets.cash;
  const capped = capTo100(s);
  const rest = 100 - Object.values(capped).reduce((a, b) => a + b, 0);
  if (rest > 0.01) capped.UNCLASSIFIED = rest;
  return capped;
}

/** Country split of an ETF (%): cash has no country, the rest 미분류. */
export function etfCountrySplit(lt: LookThrough): Record<string, number> {
  const c = capTo100({ ...lt.countries });
  const sum = Object.values(c).reduce((a, b) => a + b, 0);
  const rest = 100 - sum;
  if (rest > 0.01) c.UNKNOWN = rest;
  return c;
}

/** Effective currency of an ETF's assets (%): unhedged foreign assets in their own currency. */
export function etfCurrencySplit(lt: LookThrough): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [country, w] of Object.entries(etfCountrySplit(lt))) {
    const ccy = lt.hedged || country === "KR" || country === "UNKNOWN" || country === "CASH" ? "KRW" : (COUNTRY_CCY[country] ?? "OTHER");
    out[ccy] = (out[ccy] ?? 0) + w;
  }
  return out;
}

export function buildExposure(holdings: Holding[], lookthrough: Map<string, LookThrough>, scope: AccountId | "all" = "all", today = ""): ExposureReport {
  const hs = scope === "all" ? holdings : holdings.filter((h) => h.account === scope);
  const total = hs.reduce((a, h) => a + h.valueKrw, 0);
  const byAccount = Object.fromEntries(ACCOUNT_IDS.map((a) => [a, hs.filter((h) => h.account === a).reduce((x, h) => x + h.valueKrw, 0)])) as Record<
    AccountId,
    number
  >;
  const stocks: Acc = new Map();
  const sectors: Acc = new Map();
  const countries: Acc = new Map();
  const currencies: Acc = new Map();
  const trading: Acc = new Map();
  const riskSafe: Acc = new Map();
  const etfUnlisted: ExposureReport["etfUnlisted"] = [];
  const noLookthrough: ExposureReport["noLookthrough"] = [];
  const stale = new Map<string, { symbol: string; name: string; asOf: string | null }>();
  const RS = { risk: "위험자산", safe: "안전자산", unknown: "미분류" };

  for (const h of hs) {
    const v = h.valueKrw;
    const direct = { name: h.name, account: h.account, valueKrw: 0, via: "direct" as const };
    add(trading, h.currency, CURRENCY_KO[h.currency] ?? h.currency, v, direct);
    if (h.kind === "stock") {
      add(stocks, stockKey(h.symbol, h.name), h.name, v, direct);
      const sec = h.sector ?? "UNCLASSIFIED";
      add(sectors, sec, PSECTOR_KO[sec], v, direct);
      const c = h.country ?? "UNKNOWN";
      add(countries, c, COUNTRY_KO[c] ?? c, v, direct);
      add(currencies, h.currency, CURRENCY_KO[h.currency] ?? h.currency, v, direct);
      add(riskSafe, "risk", RS.risk, v, direct);
      continue;
    }
    if (h.kind === "cash") {
      add(sectors, "CASH", PSECTOR_KO.CASH, v, direct);
      add(countries, "CASH", COUNTRY_KO.CASH, v, direct);
      add(currencies, h.currency, CURRENCY_KO[h.currency] ?? h.currency, v, direct);
      add(riskSafe, "safe", RS.safe, v, direct);
      continue;
    }
    if (h.kind === "etf" && h.symbol && lookthrough.has(h.symbol)) {
      const raw = lookthrough.get(h.symbol)!;
      // A manual-only list has no country breakdown: the listing country stands in for it.
      const lt = Object.keys(raw.countries).length || !h.country ? raw : { ...raw, countries: { [h.country]: 100 - raw.assets.cash } };
      if (today && lookthroughStale(lt, today)) stale.set(lt.symbol, { symbol: lt.symbol, name: h.name, asOf: lt.asOf });
      const via = { name: h.name, account: h.account, valueKrw: 0, via: "etf" as const };
      let listed = 0;
      let unweighted = 0;
      for (const c of lt.constituents) {
        if (c.weightPct == null) {
          unweighted++;
          continue;
        }
        const x = (v * c.weightPct) / 100;
        listed += x;
        add(stocks, c.key, c.name, x, via);
      }
      if (v - listed > 0.5)
        etfUnlisted.push({
          symbol: h.symbol,
          name: h.name,
          valueKrw: v - listed,
          reason: unweighted && listed === 0 ? "구성종목 비중 미제공 (수동 입력 필요)" : lt.constituents.length ? "상위 구성종목 밖" : "구성종목 목록 없음",
        });
      for (const [k, w] of Object.entries(etfSectorSplit(lt))) add(sectors, k, PSECTOR_KO[k as PSector] ?? k, (v * w) / 100, via);
      for (const [k, w] of Object.entries(etfCountrySplit(lt))) add(countries, k, COUNTRY_KO[k] ?? k, (v * w) / 100, via);
      for (const [k, w] of Object.entries(etfCurrencySplit(lt))) add(currencies, k, CURRENCY_KO[k] ?? k, (v * w) / 100, via);
      const a = lt.assets;
      const sum = a.equity + a.bond + a.cash + a.other;
      const risk = sum > 0 ? ((a.equity + a.other) / sum) * v : v;
      add(riskSafe, "risk", RS.risk, risk, via);
      add(riskSafe, "safe", RS.safe, v - risk, via);
      continue;
    }
    // ETF without a look-through, unlisted fund, unknown remainder: one opaque block.
    if (h.kind === "etf") noLookthrough.push({ symbol: h.symbol ?? "", name: h.name, valueKrw: v });
    // Unlisted products: the loader may set a sector (deposit → 현금성, bond fund → 채권); else safe → 채권, risk → 미분류.
    const fsec: PSector = h.sector ?? (h.riskClass === "safe" && h.kind === "fund" ? "BOND" : "UNCLASSIFIED");
    add(sectors, fsec, PSECTOR_KO[fsec], v, direct);
    add(countries, h.country ?? "UNKNOWN", COUNTRY_KO[h.country ?? "UNKNOWN"] ?? "미분류", v, direct);
    add(currencies, h.currency, CURRENCY_KO[h.currency] ?? h.currency, v, direct);
    const rc = h.riskClass ?? "unknown";
    add(riskSafe, rc, RS[rc], v, direct);
  }
  return {
    scope,
    totalKrw: total,
    byAccount,
    stocks: finish(stocks, total),
    sectors: finish(sectors, total),
    countries: finish(countries, total),
    currencies: finish(currencies, total),
    tradingCurrencies: finish(trading, total),
    riskSafe: finish(riskSafe, total),
    etfUnlisted,
    noLookthrough,
    staleLookthrough: Array.from(stale.values()),
    holdings: hs,
  };
}

// ---------------------------------------------------------------- concentration

export type ConcentrationStatus = "over" | "near";
export type ConcentrationFinding = {
  kind: ConcentrationKind;
  key: string;
  label: string;
  pct: number;
  limitPct: number;
  status: ConcentrationStatus;
  /** Owner's exception for this key: still listed, marked 사용자 예외. */
  exception: ExposureException | null;
  /** Largest contributors (direct / through ETFs). */
  detail: string;
};

export function concentration(r: ExposureReport, p: PortfolioSettings): ConcentrationFinding[] {
  const L = p.limits;
  const out: ConcentrationFinding[] = [];
  const check = (kind: ConcentrationKind, b: Bucket, limit: number) => {
    if (!(limit > 0) || limit >= 100) return;
    const status: ConcentrationStatus | null = b.pct > limit ? "over" : b.pct >= limit * L.nearRatio ? "near" : null;
    if (!status) return;
    const parts = [b.direct > 0 ? `직접 ${share(b.direct, r.totalKrw)}` : null, b.viaEtf > 0 ? `ETF 경유 ${share(b.viaEtf, r.totalKrw)}` : null].filter(Boolean);
    out.push({
      kind,
      key: b.key,
      label: b.label,
      pct: b.pct,
      limitPct: limit,
      status,
      exception: p.exceptions.find((e) => e.kind === kind && e.key === b.key) ?? null,
      detail: parts.join(" + "),
    });
  };
  for (const b of r.stocks) check("stock", b, L.maxStockPct);
  for (const b of r.sectors) if (!NON_SECTOR.includes(b.key as PSector)) check("sector", b, L.maxSectorPct);
  for (const b of r.currencies) if (b.key !== "UNKNOWN") check("currency", b, b.key === "KRW" ? L.maxHomeCurrencyPct : L.maxForeignCurrencyPct);
  const rank = { over: 0, near: 1 };
  return out.sort((a, b) => rank[a.status] - rank[b.status] || b.pct - a.pct);
}

const share = (v: number, total: number) => (total > 0 ? `${((v / total) * 100).toFixed(1)}%` : "—");

// ---------------------------------------------------------------- correlation

export type DailyCloses = { dates: string[]; closes: number[] };

/** Daily simple returns keyed by date (the return into that date). */
export function dailyReturns(s: DailyCloses): Map<string, number> {
  const m = new Map<string, number>();
  for (let i = 1; i < s.closes.length; i++) if (s.closes[i - 1] > 0) m.set(s.dates[i], s.closes[i] / s.closes[i - 1] - 1);
  return m;
}

export function pearson(a: number[], b: number[]): number | null {
  const n = a.length;
  if (n < 3 || n !== b.length) return null;
  const ma = a.reduce((x, y) => x + y, 0) / n;
  const mb = b.reduce((x, y) => x + y, 0) / n;
  let sab = 0;
  let saa = 0;
  let sbb = 0;
  for (let i = 0; i < n; i++) {
    sab += (a[i] - ma) * (b[i] - mb);
    saa += (a[i] - ma) ** 2;
    sbb += (b[i] - mb) ** 2;
  }
  return saa > 0 && sbb > 0 ? sab / Math.sqrt(saa * sbb) : null;
}

export type CorrelationResult = {
  symbols: string[];
  names: string[];
  /** matrix[i][j]; null = not enough overlapping days. */
  matrix: (number | null)[][];
  /** Overlapping days per pair. */
  overlap: number[][];
  clusters: { members: string[]; names: string[]; minRho: number; valueKrw: number; pct: number }[];
  notes: string[];
};

/**
 * Correlation of the last `days` daily returns, pair by pair on the dates both
 * traded. Clusters: pairs with ρ ≥ threshold linked (single linkage); only
 * groups of 2+ are reported, with their combined value.
 */
export function correlation(
  items: { symbol: string; name: string; series: DailyCloses; valueKrw: number }[],
  totalKrw: number,
  opts: { days?: number; minOverlap?: number; rho?: number } = {},
): CorrelationResult {
  const days = opts.days ?? PORTFOLIO_ASSUMED.corrDays;
  const minOverlap = opts.minOverlap ?? PORTFOLIO_ASSUMED.corrMinOverlap;
  const rho = opts.rho ?? PORTFOLIO_ASSUMED.clusterRho;
  const rets = items.map((it) => {
    const r = dailyReturns(it.series);
    const keep = Array.from(r.keys()).sort().slice(-days);
    return new Map(keep.map((d) => [d, r.get(d)!]));
  });
  const n = items.length;
  const matrix: (number | null)[][] = Array.from({ length: n }, () => Array<number | null>(n).fill(null));
  const overlap: number[][] = Array.from({ length: n }, () => Array<number>(n).fill(0));
  for (let i = 0; i < n; i++) {
    matrix[i][i] = 1;
    overlap[i][i] = rets[i].size;
    for (let j = i + 1; j < n; j++) {
      const a: number[] = [];
      const b: number[] = [];
      for (const [d, x] of rets[i]) {
        const y = rets[j].get(d);
        if (y != null) {
          a.push(x);
          b.push(y);
        }
      }
      overlap[i][j] = overlap[j][i] = a.length;
      const c = a.length >= minOverlap ? pearson(a, b) : null;
      matrix[i][j] = matrix[j][i] = c;
    }
  }
  // Union-find over pairs with ρ ≥ threshold.
  const parent = items.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if ((matrix[i][j] ?? -2) >= rho) parent[find(i)] = find(j);
  const groups = new Map<number, number[]>();
  for (let i = 0; i < n; i++) groups.set(find(i), [...(groups.get(find(i)) ?? []), i]);
  const clusters = Array.from(groups.values())
    .filter((g) => g.length >= 2)
    .map((g) => {
      let minRho = 1;
      for (const i of g) for (const j of g) if (i < j && matrix[i][j] != null) minRho = Math.min(minRho, matrix[i][j]!);
      const valueKrw = g.reduce((a, i) => a + items[i].valueKrw, 0);
      return { members: g.map((i) => items[i].symbol), names: g.map((i) => items[i].name), minRho, valueKrw, pct: totalKrw > 0 ? (valueKrw / totalKrw) * 100 : 0 };
    })
    .sort((a, b) => b.valueKrw - a.valueKrw);
  const notes = [`최근 ${days}거래일 일간 수익률, 두 종목이 함께 거래된 날만 사용 (최소 ${minOverlap}일)`];
  const markets = new Set(items.map((it) => (/\.(KS|KQ)$/.test(it.symbol) ? "kr" : "us")));
  if (markets.size > 1) notes.push("한국·미국 종목 사이 상관은 장 시간이 달라 같은 날짜 수익률이 동시점이 아닙니다 (과소 추정 가능)");
  return { symbols: items.map((i) => i.symbol), names: items.map((i) => i.name), matrix, overlap, clusters, notes };
}

// ---------------------------------------------------------------- stress

export type StressItem = { symbol: string; name: string; valueKrw: number; series: DailyCloses; /** multiply by FX return (USD-priced) */ fx?: DailyCloses | null };

export type StressResult = {
  /** Worst window on the common calendar. */
  start: string | null;
  end: string | null;
  /** Portfolio return over the window on the covered part (fraction) and the KRW loss on the whole portfolio. */
  ret: number | null;
  lossKrw: number | null;
  /** Value of the holdings the scenario covers (priced with history) vs not covered (cash = 0 % assumed, the rest left out). */
  coveredKrw: number;
  cashKrw: number;
  uncoveredKrw: number;
  contributions: { symbol: string; name: string; ret: number | null; lossKrw: number | null }[];
  windows: number;
  notes: string[];
};

/** Last close on or before date d (binary search). */
function closeAt(s: DailyCloses, d: string): number | null {
  let lo = 0;
  let hi = s.dates.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (s.dates[mid] <= d) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans >= 0 ? s.closes[ans] : null;
}

/**
 * Historical stress: every `days`-session window in the last `years` on the
 * union calendar of the held instruments; current KRW values × each holding's
 * actual return over that window (USD-priced holdings also × the KRW/USD move).
 * The worst total is the scenario. An estimate, not a forecast.
 */
export function worstWindow(items: StressItem[], cashKrw: number, uncoveredKrw: number, opts: { days?: number; years?: number; asOf?: string } = {}): StressResult {
  const days = opts.days ?? PORTFOLIO_ASSUMED.stressDays;
  const years = opts.years ?? PORTFOLIO_ASSUMED.stressYears;
  const notes: string[] = [];
  const usable = items.filter((it) => it.series.dates.length > days);
  const dropped = items.filter((it) => it.series.dates.length <= days);
  const coveredKrw = usable.reduce((a, it) => a + it.valueKrw, 0);
  const uncovered = uncoveredKrw + dropped.reduce((a, it) => a + it.valueKrw, 0);
  if (dropped.length) notes.push(`가격 이력이 짧아 제외: ${dropped.map((d) => d.name).join(", ")}`);
  const empty: StressResult = { start: null, end: null, ret: null, lossKrw: null, coveredKrw, cashKrw, uncoveredKrw: uncovered, contributions: [], windows: 0, notes };
  if (!usable.length) return empty;
  const last = opts.asOf ?? usable.reduce((m, it) => (it.series.dates.at(-1)! > m ? it.series.dates.at(-1)! : m), "");
  const from = new Date(Date.parse(`${last}T00:00:00Z`) - years * 365.25 * 86_400_000).toISOString().slice(0, 10);
  const axis = Array.from(new Set(usable.flatMap((it) => it.series.dates.filter((d) => d >= from && d <= last)))).sort();
  let worst: { i: number; pnl: number } | null = null;
  const retOver = (it: StressItem, a: string, b: string) => {
    const c0 = closeAt(it.series, a);
    const c1 = closeAt(it.series, b);
    if (c0 == null || c1 == null || c0 <= 0) return null;
    let r = c1 / c0 - 1;
    if (it.fx) {
      const f0 = closeAt(it.fx, a);
      const f1 = closeAt(it.fx, b);
      if (f0 && f1) r = (1 + r) * (f1 / f0) - 1;
    }
    return r;
  };
  let windows = 0;
  for (let i = 0; i + days < axis.length; i++) {
    let pnl = 0;
    for (const it of usable) {
      const r = retOver(it, axis[i], axis[i + days]);
      if (r != null) pnl += it.valueKrw * r;
    }
    windows++;
    if (!worst || pnl < worst.pnl) worst = { i, pnl };
  }
  if (!worst) return empty;
  const start = axis[worst.i];
  const end = axis[worst.i + days];
  const contributions = usable
    .map((it) => {
      const r = retOver(it, start, end);
      return { symbol: it.symbol, name: it.name, ret: r, lossKrw: r == null ? null : it.valueKrw * r };
    })
    .sort((a, b) => (a.lossKrw ?? 0) - (b.lossKrw ?? 0));
  notes.push(`현재 보유 금액 × 각 종목의 실제 ${days}거래일 수익률 (최근 ${years}년, 달러 자산은 원/달러 변동 포함). 추정이며 예측이 아닙니다.`);
  if (cashKrw > 0) notes.push("현금은 0% 변동으로 계산");
  if (uncovered > 0) notes.push("이력이 없는 상품(비상장·미분류)은 계산에서 빠짐: 손실이 과소 추정될 수 있음");
  return {
    start,
    end,
    ret: coveredKrw > 0 ? worst.pnl / coveredKrw : null,
    lossKrw: worst.pnl,
    coveredKrw,
    cashKrw,
    uncoveredKrw: uncovered,
    contributions,
    windows,
    notes,
  };
}

// ---------------------------------------------------------------- FX

export type FxScenario = { shockPct: number; foreignKrw: number; byCurrency: { ccy: string; valueKrw: number; up: number; down: number }[]; up: number; down: number };

/** KRW value change if every foreign currency moves ±shock % against the won (effective exposure). */
export function fxScenario(r: ExposureReport, shockPct: number = PORTFOLIO_ASSUMED.fxShockPct): FxScenario {
  const foreign = r.currencies.filter((b) => b.key !== "KRW" && b.key !== "UNKNOWN");
  const byCurrency = foreign.map((b) => ({ ccy: b.key, valueKrw: b.valueKrw, up: (b.valueKrw * shockPct) / 100, down: (-b.valueKrw * shockPct) / 100 }));
  const foreignKrw = foreign.reduce((a, b) => a + b.valueKrw, 0);
  return { shockPct, foreignKrw, byCurrency, up: (foreignKrw * shockPct) / 100, down: (-foreignKrw * shockPct) / 100 };
}

// ---------------------------------------------------------------- open risk

export type OpenRiskRow = {
  account: AccountId;
  name: string;
  symbol: string;
  currency: Currency;
  /** (entry − stop) × qty, KRW (planned risk still open; 0 once the stop is at/above entry). */
  openRiskKrw: number | null;
  /** (price − stop) × qty, KRW: loss from here to the stop (gap-free). */
  toStopKrw: number | null;
};

export type OpenRiskSummary = {
  rows: OpenRiskRow[];
  openRiskKrw: number;
  toStopKrw: number;
  /** Positions without a stop: their risk is unknown, not zero. */
  noStop: string[];
  budgetKrw: number | null;
  usePct: number | null;
};

export function openRiskSummary(holdings: Holding[], fx: number, budgetKrw: number | null): OpenRiskSummary {
  const rows: OpenRiskRow[] = [];
  const noStop: string[] = [];
  for (const h of holdings) {
    const p = h.position;
    if (!p) continue;
    const k = h.currency === "USD" ? fx : 1;
    if (p.stop == null) {
      noStop.push(h.name);
      rows.push({ account: h.account, name: h.name, symbol: h.symbol ?? "", currency: h.currency, openRiskKrw: null, toStopKrw: null });
      continue;
    }
    rows.push({
      account: h.account,
      name: h.name,
      symbol: h.symbol ?? "",
      currency: h.currency,
      openRiskKrw: Math.max(0, (p.entry - p.stop) * p.qty) * k,
      toStopKrw: p.price != null ? Math.max(0, (p.price - p.stop) * p.qty) * k : null,
    });
  }
  const openRiskKrw = rows.reduce((a, r) => a + (r.openRiskKrw ?? 0), 0);
  const toStopKrw = rows.reduce((a, r) => a + (r.toStopKrw ?? 0), 0);
  return { rows, openRiskKrw, toStopKrw, noStop, budgetKrw, usePct: budgetKrw && budgetKrw > 0 ? (openRiskKrw / budgetKrw) * 100 : null };
}
