import { Suspense } from "react";
import { getSnapshot } from "@/lib/snapshot";
import { getMarketId } from "@/lib/market-pref";
import { TopPicks } from "@/components/dashboard/top-picks";
import { Movers } from "@/components/dashboard/movers";
import { AsOf, DataError, PageSkeleton, Section } from "@/components/dashboard/states";

export const metadata = { title: "추천 종목 · StockDash" };

export default function PicksPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Picks />
    </Suspense>
  );
}

async function Picks() {
  const snap = await getSnapshot(await getMarketId());
  if (snap.stocks.length === 0) return <DataError snap={snap} />;
  const picks = snap.stocks.filter((s) => s.signal === "Strong Buy" || s.signal === "Buy").slice(0, 12);
  return (
    <div className="space-y-6 sm:space-y-8">
      <AsOf snap={snap} />
      <Section
        title="추천 종목 TOP"
        description="추세, 상대 모멘텀, RSI, MACD, 52주 신고가, 거래량, 섹터 강도를 종합한 추세 점수(0–100) 상위 종목"
      >
        {picks.length ? (
          <TopPicks stocks={picks} />
        ) : (
          <p className="text-sm text-muted-foreground">오늘은 매수 신호가 나온 종목이 없습니다. 현금 보유도 하나의 전략입니다.</p>
        )}
      </Section>
      <Movers stocks={snap.stocks} />
    </div>
  );
}
