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
import { StrongCompact } from "@/components/dashboard/strong-section";
import { MacroCard } from "@/components/dashboard/macro-card";
import { PremarketCard } from "@/components/dashboard/premarket-card";
import { getMacroSafe } from "@/lib/macro";
import { strongForDisplay } from "@/lib/strong/view";
import { getPremarket } from "@/lib/premarket";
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
  // Already sorted: 매수 검토 first, then by the (가정값) score.
  const picks = snap.stocks.filter((s) => s.decision.decision === "review").slice(0, 4);
  // Up to four from each size tier; the rest is on /strong.
  const strong = ((await strongForDisplay(snap))?.picks ?? []).filter((p) => p.rank <= 4);
  const blockedByMarket = snap.stocks.filter((s) => s.decision.marketOverride).length;

  return (
    <div className="space-y-4 sm:space-y-5">
      <AsOf snap={snap} />
      {marketId === "kr" && (
        <Suspense fallback={<Skeleton className="h-48" />}>
          <Premarket />
        </Suspense>
      )}
      <MarketOverview tiles={snap.market} />
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <RegimeCard regime={snap.regime} sectors={snap.sectors} stocks={snap.stocks} approx={snap.universe.origin === "curated"} />
        <InsightsPanel
          insights={insights}
          sectorNames={Object.fromEntries(snap.sectors.map((s) => [s.id, s.name]))}
          stockNames={Object.fromEntries(snap.stocks.map((s) => [s.symbol, s.name]))}
        />
      </div>
      <Suspense fallback={<Skeleton className="h-80" />}>
        <Macro />
      </Suspense>
      {marketId === "kr" && (
        <Suspense fallback={<Skeleton className="h-40" />}>
          <ForeignSummary />
        </Suspense>
      )}
      <Section
        title="매수 검토 종목"
        description="시장 → 업종 → 종목 → 위치 순서로 보류 사유가 없는 종목 (확정 종가 기준, 판정 규칙은 가정값·미검증)"
        href="/picks"
      >
        {picks.length ? (
          <TopPicks stocks={picks} />
        ) : (
          <p className="text-sm text-muted-foreground">
            오늘은 매수 검토 종목이 없습니다
            {blockedByMarket ? ` (시장 단계 '신규 매수 보류'로 관망 처리된 종목 ${blockedByMarket}개)` : ""}. 관망도 정상적인 결정입니다.
          </p>
        )}
      </Section>
      {marketId === "kr" && (
        <Section
          title="강한종목발굴"
          description="시장보다 강하고 거래대금이 늘며 20일 최고 종가를 넘은 종목 (위 판정과 별개, 가정값·미검증)"
          href="/strong"
        >
          {strong.length ? (
            <StrongCompact picks={strong} />
          ) : (
            <p className="text-sm text-muted-foreground">
              {snap.strong ? "오늘은 필수 조건 5개를 모두 채운 종목이 없습니다." : "아직 계산된 목록이 없습니다. 다음 분석부터 표시됩니다."}
            </p>
          )}
        </Section>
      )}
      <Section title="상위 업종" description="업종 점수(가정값) 상위 3개와 업종 내 종목의 판정" href="/sectors">
        <SectorRecs sectors={snap.sectors} stocks={snap.stocks} />
      </Section>
      <p className="text-xs text-muted-foreground md:hidden">
        데이터 출처: 한국 네이버 증권(KRX 종가), 미국 Yahoo Finance, 선물·수급 네이버 증권 (지연될 수 있음). 판정·점수는 검증되지 않은 가정값 규칙이며 투자 권유가 아닙니다.
      </p>
    </div>
  );
}

async function Macro() {
  return <MacroCard macro={await getMacroSafe()} />;
}

async function Premarket() {
  const p = await getPremarket().catch(() => null);
  if (!p) return <p className="text-xs text-muted-foreground">장전 3문장: 미국·한국 업종 데이터를 불러오지 못했습니다.</p>;
  return <PremarketCard p={p} />;
}
