// Checks for the consolidated portfolio view (src/lib/exposure/rules.ts,
// lookthrough.ts parsing) and the concentration alerts. Pure: no DB, no network.
// Run: npx tsx scripts/check-exposure.ts
import assert from "node:assert/strict";
import { DEFAULT_SETTINGS, mergeSettings } from "../src/lib/portfolio-types";
import {
  type DailyCloses,
  type Holding,
  type LookThrough,
  DEFAULT_PORTFOLIO_SETTINGS,
  buildExposure,
  concentration,
  correlation,
  etfCurrencySplit,
  etfSectorSplit,
  fxScenario,
  lookthroughStale,
  mergePortfolioSettings,
  openRiskSummary,
  stockKey,
  worstWindow,
} from "../src/lib/exposure/rules";
import { applyManual, parseNaverEtf } from "../src/lib/exposure/lookthrough";
import { concentrationAlerts } from "../src/lib/alerts/concentration-alerts";

let passed = 0;
const check = (name: string, fn: () => void) => {
  fn();
  passed++;
  console.log(`ok  ${name}`);
};
const near = (a: number | null | undefined, b: number, eps = 1e-6) => assert.ok(a != null && Math.abs(a - b) < eps, `${a} ≈ ${b}`);

const today = "2026-12-21";
const kodex200: LookThrough = parseNaverEtf(
  {
    itemCode: "069500",
    itemName: "KODEX 200",
    returnPerformanceReferenceDate: "2026.12.18",
    assetPortfolioList: [
      { detailTypeCode: "EQUITY", weight: 99 },
      { detailTypeCode: "CASH", weight: 1 },
    ],
    countryPortfolioList: [{ detailTypeCode: "KR", weight: 99 }],
    sectorPortfolioList: [
      { detailTypeCode: "IT", weight: 60 },
      { detailTypeCode: "HEALTHCARE", weight: 9 },
      { detailTypeCode: "FINANCIALS", weight: 30 },
    ],
    etfTop10MajorConstituentAssets: [
      { itemCode: "005930", itemName: "삼성전자", etfWeight: "31.04%" },
      { itemCode: "000660", itemName: "SK하이닉스", etfWeight: "25.16%" },
      { itemCode: "068270", itemName: "셀트리온", etfWeight: "1.24%" },
    ],
  },
  "069500.KS",
  (c) => `${c}.KS`,
);
const sp500: LookThrough = parseNaverEtf(
  {
    itemCode: "360750",
    itemName: "TIGER 미국S&P500",
    returnPerformanceReferenceDate: "2026.12.18",
    assetPortfolioList: [{ detailTypeCode: "EQUITY", weight: 100 }],
    countryPortfolioList: [{ detailTypeCode: "US", weight: 100 }],
    sectorPortfolioList: [{ detailTypeCode: "IT", weight: 35 }],
    etfTop10MajorConstituentAssets: [
      { itemCode: "", itemName: "NVIDIA", etfWeight: "-" },
      { itemCode: "", itemName: "APPLE", etfWeight: "-" },
    ],
  },
  "360750.KS",
  (c) => `${c}.KS`,
);
const bond: LookThrough = parseNaverEtf(
  {
    itemCode: "148070",
    itemName: "KIWOOM 국고채10년",
    returnPerformanceReferenceDate: "2026.10.01",
    assetPortfolioList: [
      { detailTypeCode: "BOND", weight: 97.73 },
      { detailTypeCode: "CASH", weight: 2.27 },
    ],
    countryPortfolioList: [{ detailTypeCode: "KR", weight: 97.73 }],
    sectorPortfolioList: [],
  },
  "148070.KS",
  (c) => `${c}.KS`,
);

const H = (o: Partial<Holding> & Pick<Holding, "id" | "account" | "name" | "kind" | "valueKrw">): Holding => ({
  symbol: null,
  currency: "KRW",
  valueLocal: o.valueKrw,
  country: null,
  sector: null,
  riskClass: null,
  ...o,
});
const holdings: Holding[] = [
  H({ id: "a", account: "general-long", symbol: "068270.KS", name: "셀트리온", kind: "stock", valueKrw: 20_000_000, country: "KR", sector: "HEALTHCARE", riskClass: "risk", position: { id: "p1", entry: 168_195, stop: 134_600, qty: 60, price: 200_000 } }),
  H({ id: "b", account: "irp", symbol: "069500.KS", name: "KODEX 200", kind: "etf", valueKrw: 30_000_000 }),
  H({ id: "c", account: "irp", symbol: "360750.KS", name: "TIGER 미국S&P500", kind: "etf", valueKrw: 30_000_000 }),
  H({ id: "d", account: "irp", symbol: "148070.KS", name: "KIWOOM 국고채10년", kind: "etf", valueKrw: 10_000_000 }),
  H({ id: "e", account: "general-system", name: "현금 (KRW)", kind: "cash", valueKrw: 10_000_000, riskClass: "safe" }),
];
const lt = new Map([kodex200, sp500, bond].map((l) => [l.symbol, l]));
const r = buildExposure(holdings, lt, "all", today);

check("parseNaverEtf: weights, codes, 기준일, hedge flag", () => {
  assert.equal(kodex200.asOf, "2026-12-18");
  assert.equal(kodex200.constituents[0].symbol, "005930.KS");
  assert.equal(kodex200.constituents[0].key, "005930");
  near(kodex200.constituents[0].weightPct, 31.04);
  assert.equal(sp500.constituents[0].weightPct, null);
  assert.equal(sp500.constituents[0].symbol, null);
  assert.ok(sp500.notes.some((n) => n.includes("수동 입력")));
  assert.equal(kodex200.hedged, false);
  assert.equal(parseNaverEtf({ itemCode: "1", itemName: "TIGER 미국나스닥100(H)" }, "x", (c) => c).hedged, true);
  assert.equal(stockKey("068270.KS", "x"), stockKey("068270", "y"));
});

check("look-through merge: 셀트리온 direct + via KODEX 200", () => {
  const cel = r.stocks.find((b) => b.key === "068270")!;
  near(cel.direct, 20_000_000);
  near(cel.viaEtf, 30_000_000 * 0.0124);
  near(cel.pct, ((20_000_000 + 372_000) / 100_000_000) * 100);
  assert.ok(cel.sources.some((s) => s.name === "KODEX 200" && s.via === "etf"));
  const sam = r.stocks.find((b) => b.key === "005930")!;
  near(sam.valueKrw, 30_000_000 * 0.3104);
  // Weightless constituents are not invented: the S&P 500 ETF stays unlisted.
  assert.ok(!r.stocks.some((b) => b.label === "NVIDIA"));
  assert.ok(r.etfUnlisted.some((x) => x.symbol === "360750.KS" && x.reason.includes("수동")));
  near(r.totalKrw, 100_000_000);
});

check("sector / currency / risk splits", () => {
  const s = etfSectorSplit(bond);
  near(s.BOND, 97.73);
  near(s.CASH, 2.27);
  const hc = r.sectors.find((b) => b.key === "HEALTHCARE")!;
  near(hc.valueKrw, 20_000_000 + 30_000_000 * 0.09);
  const ccy = etfCurrencySplit(sp500);
  near(ccy.USD, 100);
  near(etfCurrencySplit({ ...sp500, hedged: true }).KRW, 100);
  const usd = r.currencies.find((b) => b.key === "USD")!;
  near(usd.valueKrw, 30_000_000);
  near(r.tradingCurrencies.find((b) => b.key === "KRW")!.pct, 100);
  const safe = r.riskSafe.find((b) => b.key === "safe")!;
  near(safe.valueKrw, 10_000_000 + 10_000_000 + 30_000_000 * 0.01);
  // Scope filter.
  const irp = buildExposure(holdings, lt, "irp", today);
  near(irp.totalKrw, 70_000_000);
  assert.ok(!irp.stocks.some((b) => b.key === "068270" && b.direct > 0));
});

check("stale look-through warning", () => {
  assert.equal(lookthroughStale(kodex200, today), false);
  assert.equal(lookthroughStale(bond, today), true); // 81 days
  assert.equal(lookthroughStale({ asOf: null }, today), true);
  assert.ok(r.staleLookthrough.some((x) => x.symbol === "148070.KS"));
});

check("concentration: over / near / exception kept visible", () => {
  const p = mergePortfolioSettings({ limits: { maxStockPct: 15, maxSectorPct: 35, maxForeignCurrencyPct: 35, maxHomeCurrencyPct: 100, nearRatio: 0.8 } });
  const f = concentration(r, p);
  const cel = f.find((x) => x.kind === "stock" && x.key === "068270")!;
  assert.equal(cel.status, "over");
  assert.equal(cel.exception, null);
  assert.ok(cel.detail.includes("직접") && cel.detail.includes("ETF 경유"));
  const usd = f.find((x) => x.kind === "currency" && x.key === "USD")!;
  assert.equal(usd.status, "near"); // 30% ≥ 35 × 0.8
  assert.ok(!f.some((x) => x.kind === "sector" && x.key === "BOND"));
  const withEx = concentration(r, { ...p, exceptions: [{ kind: "stock", key: "068270", label: "셀트리온", note: "장기 보유", createdAt: today }] });
  const c2 = withEx.find((x) => x.key === "068270")!;
  assert.equal(c2.status, "over");
  assert.equal(c2.exception?.note, "장기 보유");
  // Alerts: stable keys, severity one step lower for an exception, never dropped.
  const a1 = concentrationAlerts(f, today);
  const a2 = concentrationAlerts(withEx, today);
  assert.equal(a1.length, a2.length);
  const x1 = a1.find((a) => a.target.key === "068270")!;
  const x2 = a2.find((a) => a.target.key === "068270")!;
  assert.equal(x1.key, `concentrationOver:stock:068270:${today}`);
  assert.equal(x1.severity, "high");
  assert.equal(x2.severity, "medium");
  assert.equal(x2.exception, true);
  assert.ok(x2.title.includes("사용자 예외"));
  assert.equal(a1.find((a) => a.target.key === "USD")!.kind, "concentrationNear");
});

const days = (n: number, from = "2025-01-01") => Array.from({ length: n }, (_, i) => new Date(Date.parse(`${from}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10));

check("correlation matrix and clusters", () => {
  const d = days(80);
  let x = 100;
  let y = 50;
  let z = 10;
  const a: number[] = [];
  const b: number[] = [];
  const c: number[] = [];
  for (let i = 0; i < 80; i++) {
    const shock = Math.sin(i * 1.7) * 0.02;
    x *= 1 + shock;
    y *= 1 + shock * 1.5 + 0.001;
    z *= 1 + Math.cos(i * 2.3) * 0.02;
    a.push(x);
    b.push(y);
    c.push(z);
  }
  const s = (closes: number[]): DailyCloses => ({ dates: d, closes });
  const res = correlation(
    [
      { symbol: "A.KS", name: "A", series: s(a), valueKrw: 10 },
      { symbol: "B.KS", name: "B", series: s(b), valueKrw: 20 },
      { symbol: "C", name: "C", series: s(c), valueKrw: 30 },
    ],
    100,
  );
  assert.ok(res.matrix[0][1]! > 0.99);
  assert.ok(Math.abs(res.matrix[0][2]!) < 0.7);
  assert.equal(res.overlap[0][1], 60);
  assert.equal(res.clusters.length, 1);
  assert.deepEqual(res.clusters[0].members, ["A.KS", "B.KS"]);
  near(res.clusters[0].pct, 30);
  assert.ok(res.notes.some((n) => n.includes("장 시간")));
  // Too little overlap → null, no cluster.
  const short = correlation([{ symbol: "A", name: "A", series: s(a), valueKrw: 1 }, { symbol: "B", name: "B", series: { dates: d.slice(0, 20), closes: b.slice(0, 20) }, valueKrw: 1 }], 2);
  assert.equal(short.matrix[0][1], null);
});

check("stress: worst 20-day window on actual returns (+ FX path)", () => {
  const d = days(200, "2025-06-01");
  const closes = d.map((_, i) => (i >= 100 && i < 120 ? 100 - (i - 99) * 2 : i >= 120 ? 60 : 100));
  const flat = d.map(() => 50);
  const res = worstWindow(
    [
      { symbol: "X", name: "X", valueKrw: 1_000_000, series: { dates: d, closes } },
      { symbol: "Y", name: "Y", valueKrw: 1_000_000, series: { dates: d, closes: flat } },
    ],
    500_000,
    100_000,
  );
  near(res.ret, -0.2, 1e-9); // X −40 % on half the covered value
  near(res.lossKrw, -400_000, 1e-6);
  assert.equal(res.start, d[99]);
  assert.equal(res.contributions[0].symbol, "X");
  assert.ok(res.notes.some((n) => n.includes("추정")));
  near(res.uncoveredKrw, 100_000);
  // USD-priced: a flat asset with KRW −10 % over the window loses 10 % in won.
  const fx: DailyCloses = { dates: d, closes: d.map((_, i) => (i < 50 ? 1400 : 1260)) };
  const r2 = worstWindow([{ symbol: "U", name: "U", valueKrw: 1_000_000, series: { dates: d, closes: flat }, fx }], 0, 0);
  near(r2.lossKrw, -100_000, 1e-6);
});

check("FX ±10 % and open risk vs budget", () => {
  const f = fxScenario(r, 10);
  near(f.foreignKrw, 30_000_000);
  near(f.up, 3_000_000);
  near(f.down, -3_000_000);
  const usdPos = H({ id: "u", account: "general-system", symbol: "AAPL", name: "Apple", kind: "stock", currency: "USD", valueKrw: 1, position: { id: "p2", entry: 200, stop: 180, qty: 10, price: 210 } });
  const noStop = H({ id: "n", account: "general-system", symbol: "MSFT", name: "MS", kind: "stock", currency: "USD", valueKrw: 1, position: { id: "p3", entry: 400, stop: null, qty: 1, price: 400 } });
  const o = openRiskSummary([...holdings, usdPos, noStop], 1400, 4_000_000);
  near(o.openRiskKrw, (168_195 - 134_600) * 60 + 20 * 10 * 1400);
  near(o.toStopKrw, (200_000 - 134_600) * 60 + 30 * 10 * 1400);
  assert.deepEqual(o.noStop, ["MS"]);
  near(o.usePct, (o.openRiskKrw / 4_000_000) * 100);
});

check("applyManual: manual top 10 overrides constituents, keeps breakdowns", () => {
  const m = applyManual(sp500, { asOf: "2026-12-01", constituents: [{ symbol: "NVDA", name: "NVIDIA", weightPct: 7.5 }] }, "360750.KS", "TIGER 미국S&P500");
  assert.equal(m.source, "naver+manual");
  assert.equal(m.asOf, "2026-12-01");
  assert.equal(m.constituents[0].key, "NVDA");
  near(m.countries.US, 100);
  const only = applyManual(null, { asOf: "2026-12-01", constituents: [{ symbol: null, name: "Foo", weightPct: 10 }], hedged: true }, "QQQ", "QQQ");
  assert.equal(only.source, "manual");
  assert.equal(only.hedged, true);
  // Manual-only list on a US-listed holding: the listing country stands in for the breakdown.
  const e = buildExposure([H({ id: "q", account: "general-long", symbol: "QQQ", name: "QQQ", kind: "etf", currency: "USD", valueKrw: 1000, country: "US" })], new Map([["QQQ", { ...only, hedged: false }]]), "all", today);
  near(e.currencies.find((b) => b.key === "USD")?.valueKrw, 1000);
  near(e.stocks.find((b) => b.key === "name:FOO")?.valueKrw, 100);
});

check("settings: portfolio limits validated and carried through mergeSettings", () => {
  const p = mergePortfolioSettings({ limits: { maxStockPct: 500, maxSectorPct: "30", nearRatio: 5 }, exceptions: [{ kind: "stock", key: "068270", label: "셀트리온", note: "x" }, { kind: "bogus", key: "1" }] });
  assert.equal(p.limits.maxStockPct, DEFAULT_PORTFOLIO_SETTINGS.limits.maxStockPct);
  assert.equal(p.limits.nearRatio, DEFAULT_PORTFOLIO_SETTINGS.limits.nearRatio);
  assert.equal(p.exceptions.length, 1);
  const s = mergeSettings({ ...DEFAULT_SETTINGS, portfolio: p });
  assert.deepEqual(s.portfolio, p);
  assert.deepEqual(mergeSettings({}).portfolio, DEFAULT_PORTFOLIO_SETTINGS);
});

console.log(`\n${passed} checks passed`);
