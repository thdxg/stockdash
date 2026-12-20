import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { StockAnalysis } from "@/lib/analysis";
import { fmtPct } from "@/lib/format";
import { Delta } from "./delta";
import { StockTable } from "./stock-table";

export function Movers({ stocks }: { stocks: StockAnalysis[] }) {
  const by = (f: (s: StockAnalysis) => number | null, dir = -1) =>
    [...stocks].filter((s) => f(s) != null).sort((a, b) => dir * ((f(a) as number) - (f(b) as number)));

  const gainers = by((s) => s.change1d).filter((s) => (s.change1d ?? 0) > 0).slice(0, 8);
  const losers = by((s) => s.change1d, 1).filter((s) => (s.change1d ?? 0) < 0).slice(0, 8);
  const volume = by((s) => s.volumeRatio).filter((s) => (s.volumeRatio ?? 0) > 1.3).slice(0, 8);
  // Pullbacks inside long-term uptrends: classic buy-the-dip setups.
  const pullbacks = by((s) => s.rsi, 1)
    .filter((s) => s.sma200 != null && s.price > s.sma200 && (s.rsi ?? 100) < 45)
    .slice(0, 8);
  const highs = by((s) => s.fromHigh).filter((s) => s.fromHigh >= -0.03).slice(0, 8);

  return (
    <Card>
      <CardHeader>
        <CardTitle>오늘의 매매 포인트</CardTitle>
        <CardDescription>추적 종목 전체의 등락 상위 종목과 기술적 매매 신호입니다.</CardDescription>
      </CardHeader>
      <CardContent>
        <Tabs defaultValue="gainers">
          <div className="-mx-1 overflow-x-auto px-1 pb-1">
          <TabsList className="w-max">
            <TabsTrigger value="gainers">상승 종목</TabsTrigger>
            <TabsTrigger value="losers">하락 종목</TabsTrigger>
            <TabsTrigger value="volume">거래량 급증</TabsTrigger>
            <TabsTrigger value="pullbacks">상승 추세 속 눌림목</TabsTrigger>
            <TabsTrigger value="highs">52주 신고가 근접</TabsTrigger>
          </TabsList>
          </div>
          <TabsContent value="gainers">
            <StockTable stocks={gainers} extra={{ label: "1주", render: (s) => <Delta value={s.change1w} /> }} />
          </TabsContent>
          <TabsContent value="losers">
            <StockTable stocks={losers} extra={{ label: "1주", render: (s) => <Delta value={s.change1w} /> }} />
          </TabsContent>
          <TabsContent value="volume">
            <StockTable stocks={volume} extra={{ label: "평균 대비 거래량", render: (s) => `${s.volumeRatio?.toFixed(1)}×` }} />
          </TabsContent>
          <TabsContent value="pullbacks">
            <StockTable stocks={pullbacks} extra={{ label: "고점 대비", render: (s) => fmtPct(s.fromHigh) }} />
          </TabsContent>
          <TabsContent value="highs">
            <StockTable stocks={highs} extra={{ label: "고점 대비", render: (s) => fmtPct(s.fromHigh) }} />
          </TabsContent>
        </Tabs>
      </CardContent>
    </Card>
  );
}
