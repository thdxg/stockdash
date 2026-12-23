import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ASSUMED, type StockAnalysis, type WaitFlagId } from "@/lib/analysis";

/** ch22 필수: conditions under which a new high is still not a buy right now. */
const NOT_NOW: WaitFlagId[] = ["stopDistance", "extended", "event", "poorRR", "tradingRisk"];
import { fmtPct } from "@/lib/format";
import { Delta } from "./delta";
import { StockTable } from "./stock-table";
import { AssumptionTag, LeadershipBadge } from "./signal-badge";

/** Relative volume worth listing (가정값). */
const RVOL_LIST = 1.5;

function Note({ children }: { children: React.ReactNode }) {
  return <p className="py-2 text-xs text-muted-foreground">{children}</p>;
}

export function Movers({ stocks }: { stocks: StockAnalysis[] }) {
  const by = (f: (s: StockAnalysis) => number | null, dir = -1) =>
    [...stocks].filter((s) => f(s) != null).sort((a, b) => dir * ((f(a) as number) - (f(b) as number)));

  const gainers = by((s) => s.change1d).filter((s) => (s.change1d ?? 0) > 0).slice(0, 8);
  const losers = by((s) => s.change1d, 1).filter((s) => (s.change1d ?? 0) < 0).slice(0, 8);
  const volume = by((s) => s.volumeRatio).filter((s) => (s.volumeRatio ?? 0) >= RVOL_LIST).slice(0, 8);
  // ch21: a prior advance, a measured pullback near SMA20/60 on lighter volume, rising 60-day average.
  const pullbacks = by((s) => s.score).filter((s) => s.pullback?.candidate).slice(0, 8);
  const highs = by((s) => s.score).filter((s) => s.isNewHigh).slice(0, 8);
  const P = ASSUMED.pullback;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          오늘의 관찰 목록 <AssumptionTag />
        </CardTitle>
        <CardDescription>
          확정 종가 기준 등락·거래량·셋업 후보입니다. 목록에 오른 것은 사실 관찰이며 매수 신호가 아닙니다 — 판정 열을 함께 보세요.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Tabs defaultValue="gainers">
          <div className="-mx-1 overflow-x-auto px-1 pb-1">
            <TabsList className="w-max">
              <TabsTrigger value="gainers">상승 종목</TabsTrigger>
              <TabsTrigger value="losers">하락 종목</TabsTrigger>
              <TabsTrigger value="volume">거래량 증가</TabsTrigger>
              <TabsTrigger value="pullbacks">눌림목 후보</TabsTrigger>
              <TabsTrigger value="highs">52주 종가 신고가</TabsTrigger>
            </TabsList>
          </div>
          <TabsContent value="gainers">
            <Note>상승률 순위 ≠ 추세 확인. 200일선 아래 종목(F·E유형 등)의 상승은 일시 반등일 수 있습니다.</Note>
            <StockTable stocks={gainers} extra={{ label: "1주", render: (s) => <Delta value={s.change1w} /> }} />
          </TabsContent>
          <TabsContent value="losers">
            <StockTable stocks={losers} extra={{ label: "1주", render: (s) => <Delta value={s.change1w} /> }} />
          </TabsContent>
          <TabsContent value="volume">
            <Note>
              직전 20일 평균 대비 {RVOL_LIST}배 이상 (오늘 제외, 장중 거래량은 비교하지 않음). 거래량은 참여의 증거일 뿐 매수 신호가
              아닙니다 — 종가 위치와 후속 3일을 확인하세요.
            </Note>
            <StockTable
              stocks={volume}
              extra={{
                label: "평균·중앙값 대비 / 종가 위치",
                render: (s) =>
                  `${s.volumeRatio?.toFixed(1)}× · ${s.volumeRatioMedian?.toFixed(1) ?? "—"}× / ${
                    s.closeLocation == null ? "—" : `${Math.round(s.closeLocation * 100)}%`
                  }`,
              }}
            />
          </TabsContent>
          <TabsContent value="pullbacks">
            <Note>
              선행 상승 {fmtPct(P.minAdvance, 0)} 이상 → 종가 고점 대비 {P.minDepth * 100}~{P.maxDepth * 100}% 조정 → 20·60일선 ±
              {P.nearMa * 100}% 이내 → 조정 중 거래량 감소 → 60일선 상승 → 200일선 위. 반등 확인(예: 전일 고가 위 종가) 전에는
              진입 근거가 아닙니다.
            </Note>
            <StockTable
              stocks={pullbacks}
              extra={{
                label: "고점 대비 / 저점까지",
                render: (s) => `${fmtPct(s.pullback?.depth)} / ${fmtPct(s.pullback?.stopDistance)}`,
              }}
            />
          </TabsContent>
          <TabsContent value="highs">
            <Note>
              오늘 종가 ≥ 직전 252거래일 최고 종가. 신고가 ≠ 주도주: 상대강도·거래대금·업종을 함께 봅니다. 손절 거리 과대·이격 과다·이벤트
              임박이면 신고가여도 지금은 거래 대상이 아닙니다. 거래대금 하한은 없으니 주문액 비중과 호가는 따로 확인하세요.
            </Note>
            <StockTable
              stocks={highs}
              extra={{
                label: "주도성 / 매수하지 않을 조건",
                render: (s) => {
                  const stop = s.decision.flags.filter((f) => NOT_NOW.includes(f.id)).map((f) => f.label);
                  return (
                    <span className="inline-flex flex-wrap items-center justify-end gap-1">
                      <LeadershipBadge id={s.leadership.id} detail={s.leadership.detail} />
                      <span className={stop.length ? "text-xs text-down" : "text-xs text-muted-foreground"}>
                        {stop.length ? stop.join("·") : "해당 없음"}
                      </span>
                    </span>
                  );
                },
              }}
            />
          </TabsContent>
        </Tabs>
      </CardContent>
    </Card>
  );
}
