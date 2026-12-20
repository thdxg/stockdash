import { Suspense } from "react";
import Link from "next/link";
import { ArrowLeft, CheckCircle2, XCircle } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { getStockDetail } from "@/lib/snapshot";
import { SCORE_MAX, type ScoreParts } from "@/lib/analysis";
import { fmtNum, fmtPct, fmtPrice } from "@/lib/format";
import { isKrxCode, primaryLabel, priceDigits, secondaryLabel } from "@/lib/markets";
import { Delta } from "@/components/dashboard/delta";
import { PriceChart } from "@/components/dashboard/price-chart";
import { ScoreMeter, SignalBadge } from "@/components/dashboard/signal-badge";

const PART_LABEL: Record<keyof ScoreParts, string> = {
  trend: "추세 (이동평균)",
  momentum: "벤치마크 대비 모멘텀 (3개월)",
  rsi: "RSI 건전성",
  macd: "MACD",
  highs: "52주 신고가 근접",
  volume: "거래량 확인",
};

export default function StockPage({ params }: PageProps<"/stock/[symbol]">) {
  return (
    <div className="space-y-6">
      <Link href="/" className="hidden items-center gap-1 text-sm text-muted-foreground hover:text-foreground md:inline-flex">
        <ArrowLeft className="size-4" /> 대시보드
      </Link>
      <Suspense
        fallback={
          <div className="space-y-4">
            <Skeleton className="h-10 w-64" />
            <Skeleton className="h-[420px]" />
          </div>
        }
      >
        <StockDetail params={params} />
      </Suspense>
    </div>
  );
}

async function StockDetail({ params }: { params: PageProps<"/stock/[symbol]">["params"] }) {
  const { symbol } = await params;
  const sym = decodeURIComponent(symbol).toUpperCase();
  const detail = await getStockDetail(sym);

  if (!detail) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>“{sym}”에 대한 데이터가 없습니다</CardTitle>
          <CardDescription>티커(예: AAPL, BRK-B)를 확인한 뒤 다시 시도해 주세요.</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const a = detail.analysis;
  const d = priceDigits(detail.currency);
  const stats: [string, React.ReactNode][] = [
    ["1일", <Delta key="1d" value={a.change1d} />],
    ["1주", <Delta key="1w" value={a.change1w} />],
    ["1개월", <Delta key="1m" value={a.change1m} />],
    ["3개월", <Delta key="3m" value={a.change3m} />],
    ["6개월", <Delta key="6m" value={a.change6m} />],
    ["연초 대비", <Delta key="ytd" value={a.changeYtd} />],
    [`${detail.benchmarkLabel} 대비 (3개월)`, <Delta key="rs" value={a.rs3m} />],
    ["RSI (14)", fmtNum(a.rsi, 0)],
    ["MACD 히스토그램", `${fmtNum(a.macdHist, 2)} ${a.macdRising ? "(상승 중)" : "(하락 중)"}`],
    ["20일 이동평균", a.sma20 != null ? fmtPrice(a.sma20, d) : "—"],
    ["50일 이동평균", a.sma50 != null ? fmtPrice(a.sma50, d) : "—"],
    ["200일 이동평균", a.sma200 != null ? fmtPrice(a.sma200, d) : "—"],
    ["52주 범위", `${fmtPrice(a.low52, d)} – ${fmtPrice(a.high52, d)}`],
    ["52주 고점 대비", fmtPct(a.fromHigh)],
    ["변동성 (20일, 연환산)", fmtPct(a.vol20, 0, false)],
    ["20일 평균 대비 거래량", a.volumeRatio != null ? `${a.volumeRatio.toFixed(2)}×` : "—"],
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-3">
            <h1 className={isKrxCode(a.symbol) ? "text-3xl font-semibold" : "font-mono text-3xl font-semibold"}>{primaryLabel(a)}</h1>
            <SignalBadge signal={a.signal} className="text-sm" />
          </div>
          <p className="text-muted-foreground">
            {secondaryLabel(a)} · {detail.exchange}
            {a.sectorName ? ` · ${a.sectorName}` : ""}
          </p>
        </div>
        <div className="text-right">
          <div className="text-3xl font-semibold tabular-nums">
            {fmtPrice(a.price, d)} <span className="text-base text-muted-foreground">{detail.currency}</span>
          </div>
          <Delta value={a.change1d} digits={2} />
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>주가 및 추세</CardTitle>
            <CardDescription>일별 종가와 50일·200일 이동평균선입니다.</CardDescription>
          </CardHeader>
          <CardContent>
            <PriceChart data={detail.chart} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center justify-between">
              추세 점수 <ScoreMeter score={a.score} />
            </CardTitle>
            <CardDescription>
              기술적 점수 {a.technicalScore}/100
              {a.sectorName ? ` — ${a.sectorName} 섹터 점수와 85:15 비율로 합산` : " (추적 중인 섹터에 속하지 않음)"}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            {(Object.keys(SCORE_MAX) as (keyof ScoreParts)[]).map((k) => (
              <div key={k} className="space-y-1">
                <div className="flex justify-between">
                  <span>{PART_LABEL[k]}</span>
                  <span className="tabular-nums text-muted-foreground">
                    {Math.round(a.parts[k])}/{SCORE_MAX[k]}
                  </span>
                </div>
                <Progress value={(a.parts[k] / SCORE_MAX[k]) * 100} aria-label={PART_LABEL[k]} />
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle>긍정 요인</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="space-y-2 text-sm">
              {a.reasons.length ? (
                a.reasons.map((r) => (
                  <li key={r} className="flex gap-2">
                    <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-up" aria-hidden /> {r}
                  </li>
                ))
              ) : (
                <li className="text-muted-foreground">현재 긍정적인 신호가 없습니다.</li>
              )}
            </ul>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>주의할 리스크</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="space-y-2 text-sm">
              {a.risks.length ? (
                a.risks.map((r) => (
                  <li key={r} className="flex gap-2">
                    <XCircle className="mt-0.5 size-4 shrink-0 text-down" aria-hidden /> {r}
                  </li>
                ))
              ) : (
                <li className="text-muted-foreground">현재 기술적 경고 신호가 없습니다.</li>
              )}
            </ul>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>주요 지표</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
              {stats.map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="text-muted-foreground">{k}</dt>
                  <dd className="text-right tabular-nums">{v}</dd>
                </div>
              ))}
            </dl>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
