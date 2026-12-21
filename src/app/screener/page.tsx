import { Suspense } from "react";
import { getSnapshot, getStockDetail } from "@/lib/snapshot";
import { getMarketId } from "@/lib/market-pref";
import { Screener } from "@/components/dashboard/screener";
import { toScreenerItem } from "@/lib/screener-item";
import { FunnelCard } from "@/components/dashboard/funnel-card";
import { AsOf, DataError, PageSkeleton } from "@/components/dashboard/states";
import { FUNNEL_ASSUMED, funnelRow, parseFunnelParams, percentileAgainst, runFunnel, type FunnelRow } from "@/lib/funnel";
import { marketForSymbol } from "@/lib/markets";
import { getAccess } from "@/lib/portfolio-session";
import { getSettings } from "@/lib/portfolio-store";
import { personalSymbols } from "@/lib/prices/personal";
import type { StockAnalysis } from "@/lib/analysis";

export const metadata = { title: "종목 스크리너 · StockDash" };

export default function ScreenerPage({ searchParams }: PageProps<"/screener">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <ScreenerView searchParams={searchParams} />
    </Suspense>
  );
}

/**
 * Watch-list / held stocks outside the universe: owner only (request time, never
 * cached with personal data). Each is analysed on its own (cached per symbol,
 * public market data) and ranked against the universe without joining it.
 */
async function personalRows(marketId: "kr" | "us", universe: Set<string>, rets: number[]) {
  const access = await getAccess();
  if (!access.ok) return { rows: [] as FunnelRow[], stocks: [] as StockAnalysis[] };
  const syms = (await personalSymbols().catch(() => [])).filter((s) => !universe.has(s) && marketForSymbol(s).id === marketId).slice(0, 30);
  const details = await Promise.all(syms.map((s) => getStockDetail(s).catch(() => null)));
  const rows: FunnelRow[] = [];
  const stocks: StockAnalysis[] = [];
  for (const d of details) {
    if (!d) continue;
    const a = d.analysis;
    const bars = d.chart.filter((p) => !p.provisional);
    const vals = bars.slice(-20).map((b) => b.c * b.v);
    const sorted = [...vals].sort((x, y) => x - y);
    const closes = bars.map((b) => b.c);
    const w = FUNNEL_ASSUMED.rsWindow;
    const ret = closes.length > w ? closes[closes.length - 1] / closes[closes.length - 1 - w] - 1 : null;
    const row = funnelRow(a, {
      symbol: a.symbol,
      name: a.name,
      sectorId: a.sectorId,
      sectorName: a.sectorName,
      industry: null,
      common: !d.events.risk.some((t) => t.id === "preferred" && t.state === "yes"),
      halted: d.events.risk.find((t) => t.id === "halted")?.state === "yes" ? true : null,
      managed: d.events.risk.find((t) => t.id === "managed")?.state === "yes" ? true : null,
      bars: a.position.code === "na" ? Math.min(bars.length, FUNNEL_ASSUMED.minBars - 1) : Math.max(bars.length, FUNNEL_ASSUMED.minBars),
      staleD: null,
      tv20: vals.length === 20 ? (sorted[9] + sorted[10]) / 2 : null,
      tv5: vals.length === 20 ? vals.slice(-5).reduce((x, y) => x + y, 0) / 5 : null,
      ret,
    });
    rows.push({ ...row, rsPct: ret != null ? percentileAgainst(rets, ret) : null, personal: true, name: `${a.name} (관심·보유)` });
    stocks.push(a);
  }
  return { rows, stocks };
}

async function ScreenerView({ searchParams }: { searchParams: PageProps<"/screener">["searchParams"] }) {
  const marketId = await getMarketId();
  const snap = await getSnapshot(marketId);
  if (snap.stocks.length === 0) return <DataError snap={snap} />;
  const q = await searchParams;
  const access = await getAccess();
  // The owner's saved cutoffs (settings, per market); the query string overrides them for this view.
  const saved = access.ok ? await getSettings().then((x) => x.funnel[marketId]).catch(() => ({})) : {};
  const { params, changed, fromQuery, saved: savedKeys } = parseFunnelParams(marketId, q, saved);
  const one = (k: string) => (Array.isArray(q[k]) ? q[k]![0] : (q[k] as string | undefined));
  const notice = one("saveError") ? { ok: false, text: `저장하지 못했습니다: ${one("saveError")}` } : one("saved") ? { ok: true, text: "컷오프를 설정에 저장했습니다." } : one("reset") ? { ok: true, text: "저장한 컷오프를 지우고 가정값으로 되돌렸습니다." } : null;

  const universe = new Set(snap.funnel.rows.map((r) => r.symbol));
  const rets = snap.funnel.rows.flatMap((r) => (r.ret != null && !r.staleD && r.bars > 0 ? [r.ret] : []));
  const personal = await personalRows(marketId, universe, rets);
  const result = runFunnel([...snap.funnel.rows, ...personal.rows], marketId, params);
  const stocks = [...snap.stocks, ...personal.stocks];

  return (
    <div className="space-y-4">
      <AsOf snap={snap} />
      <FunnelCard
        result={result}
        market={marketId}
        changed={changed}
        fromQuery={fromQuery}
        savedKeys={savedKeys}
        canSave={access.ok}
        notice={notice}
        personalCount={personal.rows.length}
      />
      <Screener
        stocks={stocks.map(toScreenerItem)}
        sectors={snap.sectors.map((s) => ({ id: s.id, name: s.name }))}
        passed={result.survivors}
        sectorRsPct={result.sectorRsPct}
      />
    </div>
  );
}
