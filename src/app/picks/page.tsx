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
  const picks = snap.stocks.filter((s) => s.decision.decision === "review").slice(0, 12);
  // 관망 with the fewest wait flags: the closest to being reviewable, with their 재검토 조건.
  const watch = snap.stocks
    .filter((s) => s.decision.decision === "wait")
    .sort((a, b) => a.decision.flags.length - b.decision.flags.length || b.score - a.score)
    .slice(0, 8);
  return (
    <div className="space-y-6 sm:space-y-8">
      <AsOf snap={snap} />
      <Section
        title="매수 검토"
        description="시장 단계·업종·상대강도·위치 유형(A/B)·보류 사유(제25장)를 순서대로 통과한 종목. 매수 지시가 아니라 손절가·수량을 계산해 볼 후보입니다."
      >
        {picks.length ? (
          <TopPicks stocks={picks} />
        ) : (
          <p className="text-sm text-muted-foreground">오늘은 매수 검토 종목이 없습니다. 관망도 정상적인 결정입니다.</p>
        )}
      </Section>
      {watch.length > 0 && (
        <Section title="관망 — 재검토 대기" description="보류 사유가 적은 순. 재검토 조건이 충족되면 다시 계산합니다 (매수 지시 아님).">
          <TopPicks stocks={watch} />
        </Section>
      )}
      <Movers stocks={snap.stocks} />
    </div>
  );
}
