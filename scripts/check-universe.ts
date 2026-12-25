// Stage 5 checks: universe composition, price-ingest helpers (session date,
// overlap revision detection, work plan), request pacing, the selection funnel
// and validation version spans. Pure: no network, no database.
//
//   npx tsx scripts/check-universe.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildKrUniverse, buildUsUniverse, krCommon, universeCounts, type UniverseMember } from "../src/lib/stock-universe/build";
import type { KrListItem, UsListItem } from "../src/lib/stock-universe/sources";
import { detectRevision, expectedSessionDate, plan } from "../src/lib/prices/ingest";
import type { SymbolState } from "../src/lib/prices/store";
import { createLimiter } from "../src/lib/prices/throttle";
import { mergeSettings } from "../src/lib/portfolio-types";
import { cleanFunnelOverrides, defaultFunnelParams, parseFunnelParams, percentileAgainst, runFunnel, type FunnelRow } from "../src/lib/funnel";
import { versionSpans } from "../src/lib/validation";

let n = 0;
const ok = (label: string) => {
  n++;
  console.log(`ok ${n} - ${label}`);
};

// ------------------------------------------------------------ universe
assert.equal(krCommon("005930", "삼성전자"), true);
assert.equal(krCommon("005935", "삼성전자우"), false);
assert.equal(krCommon("0126Z0", "삼성전자"), false);
assert.equal(krCommon("123450", "하나스팩10호"), false);
assert.equal(krCommon("069500", "KODEX 200", true), false);
ok("krCommon: preferred, SPAC and ETF are not common stock");

const kr = (code: string, name: string, tv: number | null, sosok: "KS" | "KQ" = "KS", etf = false): KrListItem => ({
  code,
  symbol: `${code}.${sosok}`,
  name,
  etf,
  tradingValue: tv,
  marketCap: tv,
  halted: false,
  price: 1000,
  volume: 1,
  tradedAt: null,
});
const LINE = 500_000_000_000;
const kospiAll = [
  kr("005930", "삼성전자", 9e14),
  kr("000660", "SK하이닉스", 8e14),
  kr("005935", "삼성전자우", 9e13),
  kr("111110", "경계종목", LINE),
  kr("111120", "경계미달", LINE - 1),
  kr("069500", "KODEX 200", 9e12, "KS", true),
  kr("111130", "시총모름", null),
];
const kosdaqAll = [kr("247540", "에코프로비엠", 5e12, "KQ"), kr("123450", "하나스팩10호", 6e11, "KQ"), kr("222220", "코스닥소형", 1e11, "KQ")];
const krU = buildKrUniverse({
  kospiAll,
  kosdaqAll,
  industryByCode: new Map([
    ["005930", "반도체와반도체장비"],
    ["111110", "알수없는업종"],
  ]),
  curated: [
    { symbol: "000660.KS", name: "SK하이닉스", sectorId: "semis" },
    { symbol: "222220.KQ", name: "코스닥소형", sectorId: "internet" },
  ],
  asOf: "2026-12-24",
});
const sym = (s: string) => krU.find((m) => m.symbol === s);
assert.deepEqual(krU.map((m) => m.symbol), ["000660.KS", "005930.KS", "111110.KS", "247540.KQ"]);
assert.equal(sym("005930.KS")?.sectorId, "semis");
assert.equal(sym("005930.KS")?.sectorBasis, "naver");
assert.deepEqual(sym("111110.KS")?.sources, ["marketCap"], "exactly on the line is in");
assert.equal(sym("111110.KS")?.sectorId, null);
assert.deepEqual(sym("000660.KS")?.sources, ["marketCap", "core"]);
assert.equal(sym("000660.KS")?.sectorBasis, "curated");
assert.equal(sym("247540.KQ")?.marketCap, 5e12);
ok("buildKrUniverse: every KOSPI/KOSDAQ common stock at or above 5천억 원, core stocks included only while they qualify");

const baseline = JSON.parse(readFileSync(new URL("../data/universe/kr.json", import.meta.url), "utf8")) as UniverseMember[];
assert.ok(baseline.length > 250, "the committed list passes the cron's own guard");
assert.equal(new Set(baseline.map((m) => m.symbol)).size, baseline.length);
assert.ok(baseline.every((m) => m.common && m.sources.includes("marketCap") && (m.marketCap ?? 0) >= LINE));
ok(`committed Korean list follows the same rule (${baseline.length} stocks)`);

const us = (symbol: string, trbc: string | null = null): UsListItem => ({ symbol, name: symbol, nameKo: symbol, trbc, quote: null });
const usU = buildUsUniverse({
  sp500: [us("AAPL"), us("BRK-B"), us("XOM")],
  ndx100: [us("AAPL"), us("ASML", "5710")],
  gics: new Map([
    ["AAPL", "Information Technology"],
    ["XOM", "Energy"],
    ["BRK-B", "Financials"],
  ]),
  curated: [{ symbol: "NVDA", name: "NVIDIA", sectorId: "tech" }],
  asOf: "2026-12-19",
});
assert.equal(usU.length, 5);
assert.deepEqual(usU.find((m) => m.symbol === "AAPL")?.sources, ["sp500", "ndx100"]);
assert.equal(usU.find((m) => m.symbol === "AAPL")?.sectorId, "tech");
assert.equal(usU.find((m) => m.symbol === "XOM")?.sectorId, "energy");
assert.equal(usU.find((m) => m.symbol === "ASML")?.sectorBasis, "trbc");
assert.equal(universeCounts(usU).bySource.ndx100, 2);
ok("buildUsUniverse: S&P 500 ∪ Nasdaq-100 deduplicated, GICS → SPDR sector, TRBC fallback");

// ------------------------------------------------------------ ingest helpers
// 2026-12-21 is a Monday. 08:00 KST = before the open → last session Friday 12-18.
assert.equal(expectedSessionDate("kr", new Date("2026-12-20T23:00:00Z")), "2026-12-18");
// 15:45 KST Monday (close 15:30 + 10 min buffer passed) → Monday.
assert.equal(expectedSessionDate("kr", new Date("2026-12-21T06:45:00Z")), "2026-12-21");
// 15:35 KST: inside the buffer → still Friday.
assert.equal(expectedSessionDate("kr", new Date("2026-12-21T06:35:00Z")), "2026-12-18");
// Saturday afternoon New York → Friday.
assert.equal(expectedSessionDate("us", new Date("2026-12-19T20:00:00Z")), "2026-12-18");
// Monday 16:15 ET (EST, UTC−5) → Monday.
assert.equal(expectedSessionDate("us", new Date("2026-12-21T21:15:00Z")), "2026-12-21");
ok("expectedSessionDate: weekends and the post-close buffer per market");

const stored = new Map([
  ["2026-12-15", 100],
  ["2026-12-16", 102],
  ["2026-12-17", 101],
]);
const bar = (d: string, c: number) => ({ d, t: 0, o: c, h: c, l: c, c, v: 1 });
assert.equal(detectRevision(stored, [bar("2026-12-16", 102.5), bar("2026-12-17", 101), bar("2026-12-18", 103)]), null, "0.5% revision tolerated");
const rev = detectRevision(stored, [bar("2026-12-15", 50), bar("2026-12-16", 51), bar("2026-12-18", 52)]);
assert.equal(rev?.d, "2026-12-15");
assert.ok(rev && Math.abs(rev.diff - 0.5) < 1e-9);
assert.equal(detectRevision(new Map(), [bar("2026-12-18", 1)]), null, "nothing stored = nothing to compare");
ok("detectRevision: 1:2 split in the overlap window → re-backfill, small revisions pass");

const st = (p: Partial<SymbolState>): SymbolState => ({
  symbol: "X",
  market: "kr",
  name: "",
  currency: "",
  exchange: "",
  bars: 500,
  firstD: "2024-12-01",
  lastD: "2026-12-17",
  checkedD: "2026-12-17",
  lastOkAt: 0,
  lastAttemptAt: 0,
  failCount: 0,
  lastError: null,
  backfilledAt: 0,
  rebackfills: 0,
  ...p,
});
assert.equal(plan(undefined, "2026-12-18"), "backfill");
assert.equal(plan(st({ bars: 0, lastD: null }), "2026-12-18"), "backfill");
assert.equal(plan(st({}), "2026-12-18"), "update");
assert.equal(plan(st({ checkedD: "2026-12-18", lastD: "2026-12-18" }), "2026-12-18"), "fresh");
assert.equal(plan(st({ checkedD: null }), "2026-12-18"), "update", "a failed or holiday check is retried");
ok("plan: backfill when nothing is stored, update until the expected session is checked");

// ------------------------------------------------------------ funnel
const row = (symbol: string, p: Partial<FunnelRow> = {}): FunnelRow => ({
  symbol,
  name: symbol,
  sectorId: "tech",
  sectorName: "기술",
  industry: null,
  common: true,
  halted: false,
  managed: false,
  bars: 400,
  staleD: null,
  tv20: 50e6,
  tv5: 50e6,
  ret: 0.2,
  rsPct: 90,
  position: "A",
  atrPct: 2,
  stopPct: 5,
  eventCoverage: "checked",
  eventFlags: [],
  ...p,
});
const rows: FunnelRow[] = [
  row("PASS"),
  row("PREF", { common: false }),
  row("HALT", { halted: true }),
  row("NEW", { bars: 120 }),
  row("STALE", { staleD: "2026-12-10" }),
  row("NODATA", { bars: 0 }),
  row("WEAK", { rsPct: 40 }),
  row("THIN", { tv20: 1e6, tv5: 1e6 }),
  row("FADING", { tv5: 20e6 }),
  row("LAGGARD", { ret: 0.05 }),
  row("TYPE_C", { position: "C" }),
  row("EVENT", { eventFlags: ["이벤트 임박"] }),
  row("UNKNOWN_EV", { eventCoverage: "unknown" }),
  row("WILD", { atrPct: 8 }),
  row("FARSTOP", { stopPct: 15 }),
  row("SOLO", { sectorId: null, industry: "단독업종", ret: 0.01 }),
];
const f = runFunnel(rows, "us");
const stage = (id: string) => f.stages.find((s) => s.id === id)!;
const removed = (id: string) => stage(id).removed.map((r) => r.symbol).sort();
assert.deepEqual(removed("basic"), ["HALT", "NEW", "NODATA", "PREF", "STALE"]);
assert.deepEqual(removed("marketRs"), ["WEAK"]);
assert.deepEqual(removed("value"), ["FADING", "THIN"]);
assert.deepEqual(removed("sectorRs"), ["LAGGARD"], "lowest return in its sector; the one-stock industry passes");
assert.deepEqual(removed("position"), ["TYPE_C"]);
assert.deepEqual(removed("events"), ["EVENT"]);
assert.deepEqual(removed("risk"), ["FARSTOP", "WILD"]);
assert.deepEqual(f.survivors.sort(), ["PASS", "SOLO", "UNKNOWN_EV"]);
for (const s of f.stages) assert.equal(s.before - s.after, s.removed.length);
assert.ok(stage("events").notes.some((x) => x.includes("1종목")), "unknown coverage kept and counted");
assert.ok(stage("basic").removed.find((r) => r.symbol === "NEW")?.reason.includes("200거래일"));
ok("runFunnel: seven stages in order, counts and removal reasons per stage");

const loose = parseFunnelParams("us", { minMarketRsPct: "30", allowedTypes: "A,B,C", maxAtrPct: "abc" });
assert.deepEqual(loose.changed.sort(), ["allowedTypes", "minMarketRsPct"]);
assert.equal(loose.params.maxAtrPct, defaultFunnelParams("us").maxAtrPct, "invalid value keeps the default");
const f2 = runFunnel(rows, "us", loose.params);
assert.ok(!removed("marketRs").length || !f2.stages.find((s) => s.id === "marketRs")!.removed.some((r) => r.symbol === "WEAK"));
assert.ok(f2.survivors.includes("TYPE_C"));
assert.equal(defaultFunnelParams("kr").minTradingValue, 3_000_000_000);
ok("parseFunnelParams: query overrides are applied and reported, invalid ones ignored");

// Saved settings (settings.funnel) sit between the 가정값 and the query string.
const savedKr = cleanFunnelOverrides("kr", { minTradingValue: 10_000_000_000, minValueRatio: 0.7, maxAtrPct: -1, allowedTypes: ["A"] });
assert.deepEqual(savedKr, { minTradingValue: 10_000_000_000, allowedTypes: ["A"] }, "default-equal and invalid values dropped");
const withSaved = parseFunnelParams("kr", {}, savedKr);
assert.equal(withSaved.params.minTradingValue, 10_000_000_000);
assert.deepEqual(withSaved.saved.sort(), ["allowedTypes", "minTradingValue"]);
assert.deepEqual(withSaved.fromQuery, []);
const both = parseFunnelParams("kr", { minTradingValue: "5000000000" }, savedKr);
assert.equal(both.params.minTradingValue, 5_000_000_000, "query wins for this view");
assert.deepEqual(both.fromQuery, ["minTradingValue"]);
assert.deepEqual(mergeSettings({ funnel: { kr: { minTradingValue: 1e10 }, us: "x" } }).funnel, { kr: { minTradingValue: 1e10 }, us: {} });
ok("funnel cutoffs saved per market: defaults < settings < query string");

// Personal rows are ranked against the universe without changing anyone's percentile.
const base = runFunnel(rows, "us");
const withMine = runFunnel([...rows, row("MINE", { personal: true, ret: 10 })], "us");
for (const [k, v] of Object.entries(base.sectorRsPct)) assert.equal(withMine.sectorRsPct[k], v, `${k} unchanged`);
assert.equal(withMine.sectorRsPct.MINE, 100);
assert.equal(percentileAgainst([1, 2, 3, 4], 2.5), 50);
ok("personal (watch/held) rows do not change universe percentiles");

// ------------------------------------------------------------ validation spans
const spans = versionSpans([
  { assumptionsVersion: "가정값 v4", tradeDate: "2026-12-16", universe: null },
  { assumptionsVersion: "가정값 v4", tradeDate: "2026-12-17", universe: null },
  { assumptionsVersion: "가정값 v5", tradeDate: "2026-12-18", universe: "db:2026-12-21:361" },
  { assumptionsVersion: "가정값 v5", tradeDate: "2026-12-18", universe: "db:2026-12-21:361" },
]);
assert.deepEqual(
  spans.map((s) => [s.version, s.first, s.days, s.rows, s.universes.join()]),
  [
    ["가정값 v4", "2026-12-16", 2, 2, "기록 없음"],
    ["가정값 v5", "2026-12-18", 1, 2, "db"],
  ],
);
ok("versionSpans: first/last date, rows per day and universe per rule version");

// ------------------------------------------------------------ throttle
async function throttleCheck() {
  const limit = createLimiter({ concurrency: 2, minGapMs: 30 });
  let active = 0;
  let peak = 0;
  const starts: number[] = [];
  await Promise.all(
    Array.from({ length: 6 }, () =>
      limit(async () => {
        starts.push(Date.now());
        active++;
        peak = Math.max(peak, active);
        await new Promise((r) => setTimeout(r, 40));
        active--;
      }),
    ),
  );
  assert.ok(peak <= 2, `concurrency ${peak}`);
  starts.sort((a, b) => a - b);
  for (let i = 1; i < starts.length; i++) assert.ok(starts[i] - starts[i - 1] >= 25, `gap ${starts[i] - starts[i - 1]}ms`);
  ok("createLimiter: at most N in flight, minimum spacing between request starts");
}


throttleCheck().then(
  () => console.log(`\n${n} checks passed`),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
