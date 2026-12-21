import { Suspense } from "react";
import { CheckCircle2, XCircle } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { getStockDetail } from "@/lib/snapshot";
import { SCORE_MAX, type ScoreParts } from "@/lib/analysis";
import { fmtNum, fmtPct, fmtPrice } from "@/lib/format";
import { DecisionCard } from "@/components/analysis/decision-card";
import { EventCard } from "@/components/analysis/event-card";
import { TypeHistoryCard } from "@/components/analysis/type-history-card";
import { BreakoutCard, CandleCard, ConflictsCard, StrengthCard, VolumeDaysCard } from "@/components/analysis/chart-facts-cards";
import { durationLabel } from "@/lib/ma-position";
import { EventBadges } from "@/components/analysis/event-badges";
import { WatchToggle } from "@/components/analysis/watch-toggle";
import { PositionCalculator } from "@/components/portfolio/position-calculator";
import { RsTable } from "@/components/analysis/rs-table";
import { isKrxCode, primaryLabel, priceDigits, secondaryLabel } from "@/lib/markets";
import { Delta } from "@/components/dashboard/delta";
import { PriceChart } from "@/components/dashboard/price-chart";
import { AssumptionTag, DecisionBadge, PositionBadge, ProvisionalTag, ScoreMeter } from "@/components/dashboard/signal-badge";
import { getAccess } from "@/lib/portfolio-session";
import { getSettings, listPositions, today } from "@/lib/portfolio-store";
import { evaluateHoldings, type HoldingEval } from "@/lib/holdings";
import { loadBudgetBundle } from "@/lib/risk-budget/account";
import { ExitPanel, GapRiskNote, HoldCardPanel, holdingOverlay } from "@/components/portfolio/holding-panels";

const PART_LABEL: Record<keyof ScoreParts, string> = {
  structure: "가격 구조 (A~F 위치 + 60·200일선 기울기)",
  relative: "상대강도 (60·20거래일 초과수익)",
  momentum: "MACD 히스토그램 부호 (1회만 반영)",
  participation: "거래량 동반 저항 돌파 / 지지 이탈",
  sector: "업종 점수",
};

export default function StockPage({ params }: PageProps<"/stock/[symbol]">) {
  return (
    <div className="space-y-4">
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
  // Structural candidates (ch03): swing low, breakout zone, SMA20/60 with a buffer. ATR stays in the calculator's comparison.
  const suggestedStops = detail.stops.filter((c) => !c.comparisonOnly).map((c) => ({ label: c.label, price: c.price }));
  const holdings = await heldPositions(a.symbol);
  const overlay = holdings.flatMap(holdingOverlay);
  const price = (x: number | null) => (x != null ? fmtPrice(x, d) : "—");
  const slope = (x: number | null) => (x == null ? "" : ` (5일 ${fmtPct(x, 2)})`);
  const stats: [string, React.ReactNode][] = [
    ["1일", <Delta key="1d" value={a.change1d} />],
    ["5거래일", <Delta key="1w" value={a.change1w} />],
    ["20거래일", <Delta key="1m" value={a.change1m} />],
    ["60거래일", <Delta key="3m" value={a.change3m} />],
    ["120거래일", <Delta key="6m" value={a.change6m} />],
    ["연초 대비", <Delta key="ytd" value={a.changeYtd} />],
    ["20일선", `${price(a.sma20)}${slope(a.slope20)}`],
    ["60일선", `${price(a.sma60)}${slope(a.slope60)}`],
    ["200일선", `${price(a.sma200)}${slope(a.slope200)}`],
    ["20일선 이격률", fmtPct(a.dist20)],
    ["52주 종가 범위", `${price(a.low52)} – ${price(a.high52)}`],
    ["52주 종가 고점 대비", fmtPct(a.fromHigh)],
    ["52주 종가 신고가", a.isNewHigh == null ? "판정 불가" : a.isNewHigh ? "예" : "아니오"],
    ["RSI (14, 일봉)", fmtNum(a.rsi, 0)],
    ["MACD 히스토그램 (12·26·9)", `${fmtNum(a.macdHist, 2)} ${a.macdRising ? "(증가)" : "(감소)"}`],
    ["ATR (14, Wilder)", a.atr14 != null ? `${price(a.atr14)} (${fmtPct(a.atrPct, 1, false)})` : "—"],
    ["변동성 (20일, 연환산)", fmtPct(a.vol20, 0, false)],
    [
      "상대거래량 (평균 / 중앙값)",
      a.volumeRatio != null ? `${a.volumeRatio.toFixed(2)}× / ${a.volumeRatioMedian?.toFixed(2) ?? "—"}×` : "—",
    ],
    [
      "20일 거래대금 중앙값",
      a.tradingValue20 != null
        ? detail.currency === "KRW"
          ? `${Math.round(a.tradingValue20 / 1e8).toLocaleString("ko-KR")}억 원`
          : `$${(a.tradingValue20 / 1e6).toFixed(0)}M`
        : "—",
    ],
  ];
  const lastClose = new Date(a.closeTime * 1000).toLocaleDateString("ko-KR", {
    month: "long",
    day: "numeric",
    timeZone: detail.currency === "KRW" ? "Asia/Seoul" : "America/New_York",
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-3">
            <h1 className={isKrxCode(a.symbol) ? "text-2xl font-semibold tracking-tight" : "font-mono text-2xl font-semibold tracking-tight"}>{primaryLabel(a)}</h1>
            <PositionBadge position={a.position} className="text-sm" />
            {a.position.code !== "na" && (
              <span className="text-xs text-muted-foreground" title="현재 A~F 유형이 이어진 확정 거래일 수 (관찰, 매매 규칙 아님)">
                {durationLabel(a.typeHistory)}
              </span>
            )}
            <DecisionBadge decision={a.decision.decision} marketOverride={a.decision.marketOverride} className="text-sm" />
            <WatchToggle symbol={a.symbol} name={a.name} />
          </div>
          <EventBadges events={a.events} volWarning={a.volEventWarning} className="mt-1" />
          <p className="text-muted-foreground">
            {secondaryLabel(a)} · {detail.exchange}
            {a.sectorName ? ` · ${a.sectorName}` : ""}
          </p>
        </div>
        <div className="text-right">
          <div className="flex items-center justify-end gap-2 text-2xl font-semibold num">
            {a.provisional && <ProvisionalTag className="text-xs" />}
            {fmtPrice(a.price, d)} <span className="text-base text-muted-foreground">{detail.currency}</span>
          </div>
          <Delta value={a.change1d} digits={2} />
          <div className="text-xs text-muted-foreground">
            판정 기준: {lastClose} 확정 종가 {fmtPrice(a.close, d)}
          </div>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>주가 및 추세</CardTitle>
            <CardDescription>
              일봉과 20·60·200일 이동평균선(확정 종가 기준){a.provisional ? ". 마지막 봉은 장중 잠정입니다" : ""}.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <PriceChart
              data={detail.chart}
              currency={detail.currency}
              swings={detail.swings}
              overlay={overlay}
              volumeDays={detail.volumeDays.map((v) => ({ t: v.t, ratio: v.ratio }))}
            />
          </CardContent>
        </Card>
        <DecisionCard detail={detail} />
      </div>

      {holdings.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>보유 중: 청산 기준</CardTitle>
            <CardDescription>
              차트의 손절가·추적선은 이 포지션의 청산 기준선입니다 (확정 종가 기준). 상태는 계획한 조건의 충족 여부이며 매도 신호가 아니고, 자동 주문은 없습니다.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {holdings.map((ev) => (
              <div key={ev.position.id} className="space-y-3">
                <ExitPanel ev={ev} />
                {(ev.position.holdCard || ev.position.accountId === "general-long") && <HoldCardPanel ev={ev} />}
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      <EventCard detail={detail} />

      <p className="text-xs text-muted-foreground">
        판단(매수 검토·관망·배제와 그 사유)은 위 판정 카드에만 있습니다. 아래 카드는 확정 일봉에서 읽은 관찰 사실이며, 그 자체로 매수·매도
        신호가 아닙니다 (제1·30장).
      </p>

      <div className="grid gap-4 lg:grid-cols-3">
        <TypeHistoryCard h={a.typeHistory} />
        <BreakoutCard detail={detail} />
        <CandleCard c={detail.candle} currency={detail.currency} />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <ConflictsCard a={a} />
        <VolumeDaysCard days={detail.volumeDays} currency={detail.currency} />
        <StrengthCard detail={detail} />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>상대강도 (RS)</CardTitle>
            <CardDescription>5·20·60·120·252거래일, 확정 종가 기준</CardDescription>
          </CardHeader>
          <CardContent>
            <RsTable a={a} inUniverse={detail.inUniverse} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center justify-between">
              <span className="flex items-center gap-2">
                참고 점수 <AssumptionTag version={detail.assumptions} />
              </span>
              <ScoreMeter score={a.score} />
            </CardTitle>
            <CardDescription>
              판정(매수 검토/관망/배제)이 우선이며 점수는 보조입니다. 같은 가격에서 나온 지표는 독립 증거가 아니므로 RSI는 점수에서
              빼고 MACD는 한 번만 반영합니다. 업종 제외 점수 {a.technicalScore}/100.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            {(Object.keys(SCORE_MAX) as (keyof ScoreParts)[]).map((k) => (
              <div key={k} className="space-y-1">
                <div className="flex justify-between gap-2">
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
            <CardTitle>관찰 사실: 지지하는 쪽</CardTitle>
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
                <li className="text-muted-foreground">해당 사항 없음</li>
              )}
            </ul>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>관찰 사실: 주의할 쪽</CardTitle>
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
                <li className="text-muted-foreground">해당 사항 없음</li>
              )}
            </ul>
            {a.pullback && (
              <div className="mt-4 space-y-1 border-t pt-3">
                <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                  눌림목 조건 (제21장) <AssumptionTag />
                </div>
                <ul className="space-y-1 text-xs">
                  {a.pullback.checks.map((c) => (
                    <li key={c.label} className="flex gap-1.5">
                      {c.ok ? (
                        <CheckCircle2 className="mt-px size-3.5 shrink-0 text-up" aria-label="충족" />
                      ) : (
                        <XCircle className="mt-px size-3.5 shrink-0 text-muted-foreground" aria-label="미충족" />
                      )}
                      {c.label}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>주요 지표</CardTitle>
            <CardDescription>확정 일봉 기준 (1일 변화만 현재가 반영)</CardDescription>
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

      <Card>
        <CardHeader>
          <CardTitle>손절·수량 계산</CardTitle>
          <CardDescription>
            손절가를 차트 구조로 먼저 정하고 수량은 그다음에 계산합니다 (제3·26장). ATR은 비교용입니다.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <GapRiskNote gap={detail.gap} trigger={suggestedStops[0]?.price ?? null} currency={detail.currency} krx={isKrxCode(a.symbol)} />
          <PositionCalculator
            symbol={a.symbol}
            name={a.name}
            price={a.price}
            currency={detail.currency}
            atr={a.atr14}
            tradingValue20={a.tradingValue20}
            suggestedStops={suggestedStops}
          />
        </CardContent>
      </Card>
    </div>
  );
}

/** Open positions in this symbol, only for the signed-in owner (the stock page itself is public). */
async function heldPositions(symbol: string): Promise<HoldingEval[]> {
  const access = await getAccess();
  if (!access.ok) return [];
  try {
    const held = (await listPositions("open")).filter((p) => p.symbol === symbol);
    if (!held.length) return [];
    const [settings, budget] = await Promise.all([
      getSettings(),
      held.some((p) => p.holdCard) ? loadBudgetBundle().catch(() => null) : Promise.resolve(null),
    ]);
    return await evaluateHoldings(held, settings, budget, today());
  } catch {
    return [];
  }
}
