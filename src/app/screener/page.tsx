import { Suspense } from "react";
import { getSnapshot } from "@/lib/snapshot";
import { getMarketId } from "@/lib/market-pref";
import { Screener } from "@/components/dashboard/screener";
import { AsOf, DataError, PageSkeleton } from "@/components/dashboard/states";

export const metadata = { title: "종목 스크리너 · StockDash" };

export default function ScreenerPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <ScreenerView />
    </Suspense>
  );
}

async function ScreenerView() {
  const snap = await getSnapshot(await getMarketId());
  if (snap.stocks.length === 0) return <DataError snap={snap} />;
  return (
    <div className="space-y-4">
      <AsOf snap={snap} />
      <Screener stocks={snap.stocks} sectors={snap.sectors.map((s) => ({ id: s.id, name: s.name }))} />
    </div>
  );
}
