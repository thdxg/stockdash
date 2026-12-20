import { Suspense } from "react";
import { getSnapshot } from "@/lib/snapshot";
import { getMarketId } from "@/lib/market-pref";
import { SectorSection } from "@/components/dashboard/sector-section";
import { SectorRecs } from "@/components/dashboard/sector-recs";
import { AsOf, DataError, PageSkeleton, Section } from "@/components/dashboard/states";

export const metadata = { title: "섹터 분석 · StockDash" };

export default function SectorsPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Sectors />
    </Suspense>
  );
}

async function Sectors() {
  const snap = await getSnapshot(await getMarketId());
  if (snap.stocks.length === 0) return <DataError snap={snap} />;
  return (
    <div className="space-y-6 sm:space-y-8">
      <AsOf snap={snap} />
      <SectorSection sectors={snap.sectors} benchLabel={snap.benchmarkLabel} />
      <Section title="추천 섹터" description="오늘 가장 강한 3개 섹터와 섹터별 최고 점수 종목">
        <SectorRecs sectors={snap.sectors} stocks={snap.stocks} />
      </Section>
    </div>
  );
}
