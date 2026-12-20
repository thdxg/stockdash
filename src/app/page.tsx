import { Suspense } from "react";
import { getSnapshot } from "@/lib/snapshot";
import { getMarketId } from "@/lib/market-pref";
import { getInsights } from "@/lib/insights";
import { MarketOverview } from "@/components/dashboard/market-overview";
import { RegimeCard } from "@/components/dashboard/regime-card";
import { SectorRecs } from "@/components/dashboard/sector-recs";
import { TopPicks } from "@/components/dashboard/top-picks";
import { InsightsPanel } from "@/components/dashboard/insights-panel";
import { ForeignSummary } from "@/components/derivatives/foreign-summary";
import { Skeleton } from "@/components/ui/skeleton";
import { AsOf, DataError, PageSkeleton, Section } from "@/components/dashboard/states";

export default function HomePage() {
  return (
    <Suspense fallback={<PageSkeleton tiles />}>
      <Home />
    </Suspense>
  );
}

async function Home() {
  const marketId = await getMarketId();
  const [snap, insights] = await Promise.all([getSnapshot(marketId), getInsights(marketId)]);
  if (snap.stocks.length === 0) return <DataError snap={snap} />;
  const picks = snap.stocks.filter((s) => s.signal === "Strong Buy" || s.signal === "Buy").slice(0, 4);

  return (
    <div className="space-y-6 sm:space-y-8">
      <AsOf snap={snap} />
      <MarketOverview tiles={snap.market} />
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <RegimeCard regime={snap.regime} sectors={snap.sectors} stocks={snap.stocks} />
        <InsightsPanel
          insights={insights}
          sectorNames={Object.fromEntries(snap.sectors.map((s) => [s.id, s.name]))}
          stockNames={Object.fromEntries(snap.stocks.map((s) => [s.symbol, s.name]))}
        />
      </div>
      {marketId === "kr" && (
        <Suspense fallback={<Skeleton className="h-40" />}>
          <ForeignSummary />
        </Suspense>
      )}
      <Section title="오늘의 추천 종목" description="추세 점수 상위 매수 신호 종목" href="/picks">
        {picks.length ? (
          <TopPicks stocks={picks} />
        ) : (
          <p className="text-sm text-muted-foreground">오늘은 매수 신호가 나온 종목이 없습니다. 현금 보유도 하나의 전략입니다.</p>
        )}
      </Section>
      <Section title="추천 섹터" description="오늘 가장 강한 3개 섹터와 섹터별 최고 점수 종목" href="/sectors">
        <SectorRecs sectors={snap.sectors} stocks={snap.stocks} />
      </Section>
      <p className="text-xs text-muted-foreground md:hidden">
        데이터 출처: Yahoo Finance, 선물·수급은 네이버 증권 (지연될 수 있음). 점수는 기계적 추세 신호이며 투자 권유가 아닙니다.
      </p>
    </div>
  );
}
