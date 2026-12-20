import { Suspense } from "react";
import { AlertTriangle } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Section } from "@/components/dashboard/states";
import { FlowChart } from "@/components/derivatives/flow-chart";
import {
  ExpiryCard,
  ForeignFlowCards,
  InvestorTable,
  ProgramBreadthCard,
  ReadingCard,
  RecentTable,
  SpotFuturesCard,
} from "@/components/derivatives/panels";
import { getDerivatives } from "@/lib/derivatives";
import { fmtDateTime } from "@/lib/format";

export const metadata = { title: "선물·옵션·외국인 수급 · StockDash" };

export default function DerivativesPage() {
  return (
    <Suspense fallback={<DerivativesSkeleton />}>
      <Derivatives />
    </Suspense>
  );
}

async function Derivatives() {
  const snap = await getDerivatives();
  if (snap.rows.length === 0) {
    return (
      <Alert variant="destructive">
        <AlertTriangle />
        <AlertTitle>선물·수급 데이터를 불러올 수 없습니다</AlertTitle>
        <AlertDescription>
          제공처(네이버 증권)에서 데이터를 가져오지 못했습니다. 잠시 후 새로고침해 주세요.
          {snap.errors[0] && <span className="block font-mono text-xs">{snap.errors[0]}</span>}
        </AlertDescription>
      </Alert>
    );
  }

  return (
    <div className="space-y-6 sm:space-y-8">
      <p className="text-xs text-muted-foreground sm:text-sm">
        🇰🇷 코스피200 선물·옵션 · 수급 기준일 {snap.asOfDate}
        {snap.provisional ? " (장중 잠정)" : " (장 마감 후 집계)"} · {fmtDateTime(Math.floor(snap.generatedAt / 1000))} 조회 ·
        출처 네이버 증권 (선물 20분 지연)
        {snap.errors.length > 0 && <span title={snap.errors.join("\n")}> · 일부 항목 불러오기 실패 {snap.errors.length}건</span>}
      </p>

      <Section
        title="외국인 동향"
        description="선물과 현물의 외국인 순매수: 연속 일수, 누적 규모, 하루 집중도를 함께 봅니다"
      >
        <ForeignFlowCards snap={snap} />
      </Section>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">외국인 순매수와 지수 (최근 {snap.rows.length}거래일)</CardTitle>
          <CardDescription>순매수 부호보다 지수의 가격 구조가 먼저입니다. 누적선으로 다음 날 순매수를 예측하지 않습니다.</CardDescription>
        </CardHeader>
        <CardContent>
          <FlowChart rows={snap.rows} />
        </CardContent>
      </Card>

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <ReadingCard snap={snap} />
        <SpotFuturesCard snap={snap} />
      </div>

      <Section title="최근 10거래일" description="코스피200 등락, 외국인 현물·선물, 종가 차이를 같은 날짜로 맞춰 봅니다">
        <Card>
          <CardContent className="pt-0">
            <RecentTable rows={snap.rows} />
          </CardContent>
        </Card>
      </Section>

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <InvestorTable title="코스피200 선물 투자자별 순매수" flows={snap.futFlows} unit="계약 (가정)" />
        <InvestorTable title="코스피 현물 투자자별 순매수" flows={snap.spotFlows} unit="억원" />
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <ProgramBreadthCard snap={snap} />
        <ExpiryCard snap={snap} />
      </div>

      <p className="text-xs text-muted-foreground">
        코스피200 선물·옵션 정보는 코스피200 대형주에 관한 것입니다. 코스닥 중소형주에 같은 결론을 옮기지 않습니다. 이 페이지는 파생 거래
        권유가 아니라 현물 투자자가 지수 움직임의 배경을 확인하는 보조 자료입니다.
      </p>
    </div>
  );
}

function DerivativesSkeleton() {
  return (
    <div className="space-y-6">
      <Skeleton className="h-4 w-72 max-w-full" />
      <div className="grid gap-4 md:grid-cols-2">
        <Skeleton className="h-64" />
        <Skeleton className="h-64" />
      </div>
      <Skeleton className="h-96" />
      <p className="text-center text-sm text-muted-foreground">코스피200 선물과 투자자별 수급을 불러오는 중…</p>
    </div>
  );
}
