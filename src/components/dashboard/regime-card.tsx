import { AlertTriangle } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { primaryLabel } from "@/lib/markets";
import type { BreadthValue, MarketStage, Regime, SectorAnalysis, StockAnalysis } from "@/lib/analysis";
import { AssumptionTag, PositionBadge, StageBadge } from "./signal-badge";
import { MA_SHORT, type MaPositionCode } from "@/lib/ma-position";

const TYPE_ORDER: MaPositionCode[] = ["A", "B", "C", "D", "E", "F", "watch", "ignore", "na"];

// ch10 table: what to examine in each stage, and the failure path to watch.
const POSTURE: Record<MarketStage, { todo: string; fail: string }> = {
  active: { todo: "주도 업종·돌파·눌림 후보를 검토합니다.", fail: "이격 과대·상승 말기 추격" },
  reduce: { todo: "확인 조건을 명시하고 노출 위험을 줄여 검토합니다.", fail: "단일 신호로 전환을 확정하는 것" },
  hold: { todo: "신규 매수를 보류하고 반등 매매와 추세 매매를 엄격히 구분합니다.", fail: "반등을 상승 전환으로 오인하는 것" },
};

function BreadthCell({ name, b }: { name: string; b: BreadthValue }) {
  const ch = b.change5;
  return (
    <div className="rounded-md border p-2">
      <div className="text-xs text-muted-foreground">{name}</div>
      <div className="text-base font-semibold num">{b.value == null ? "—" : `${Math.round(b.value * 100)}%`}</div>
      <div
        className={cn(
          "text-xs tabular-nums",
          ch == null ? "text-muted-foreground" : ch > 0 ? "text-up" : ch < 0 ? "text-down" : "text-muted-foreground",
        )}
      >
        5일 {ch == null ? "—" : `${ch > 0 ? "+" : ""}${(ch * 100).toFixed(0)}%p`}
      </div>
      <div className="text-[10px] text-muted-foreground">
        N={b.n}
        {b.excluded ? ` (제외 ${b.excluded})` : ""}
      </div>
    </div>
  );
}

export function RegimeCard({
  regime,
  sectors,
  stocks,
  approx = false,
}: {
  regime: Regime;
  sectors: SectorAnalysis[];
  stocks: StockAnalysis[];
  /** The population is the core stocks only (no stored prices). */
  approx?: boolean;
}) {
  const leaders = sectors.filter((s) => s.stance === "Overweight").map((s) => s.name);
  const laggards = sectors.filter((s) => s.stance === "Underweight").map((s) => s.name);
  const review = stocks.filter((s) => s.decision.decision === "review").slice(0, 3);
  const posture = POSTURE[regime.stage];
  const br = regime.breadth;

  return (
    <Card>
      <CardHeader>
        <CardDescription className="flex items-center justify-between gap-2">
          <span>1단계 · 시장 환경</span>
          <AssumptionTag />
        </CardDescription>
        <CardTitle className="flex flex-wrap items-center gap-2 text-base">
          <StageBadge stage={regime.stage} className="text-sm" />
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <p>
          {posture.todo} <span className="text-muted-foreground">주의할 실패 경로: {posture.fail}.</span>
        </p>

        <div className="space-y-3">
          {regime.indexes.map((ix) => (
            <div key={ix.symbol} className="space-y-1.5 rounded-md border p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{ix.label}</span>
                <PositionBadge position={ix.position} />
                {regime.indexes.length > 1 && <StageBadge stage={ix.stage} className="text-[11px]" />}
              </div>
              <ul className="list-disc space-y-0.5 pl-4 text-xs text-muted-foreground">
                {ix.facts.slice(1).map((f) => (
                  <li key={f}>{f}</li>
                ))}
                {ix.swingText && <li>{ix.swingText}</li>}
              </ul>
            </div>
          ))}
        </div>

        <div className="space-y-2">
          <div className="text-xs font-medium text-muted-foreground">
            시장 폭 — 추적 유니버스 {br.universe}종목 기준 ({approx ? "기본 종목으로 근사, " : ""}지수 전체 아님, 종가 ≥ 이동평균)
          </div>
          <div className="grid grid-cols-3 gap-2">
            <BreadthCell name="B20 (20일선 위)" b={br.b20} />
            <BreadthCell name="B60 (60일선 위)" b={br.b60} />
            <BreadthCell name="B200 (200일선 위)" b={br.b200} />
          </div>
          <p className="text-xs text-muted-foreground tabular-nums">
            상승 {br.advancers} · 하락 {br.decliners} · 보합 {br.unchanged} · 52주 종가 신고가 {br.newHighs} · 신저가{" "}
            {br.newLows}
            {br.highLowEligible < br.universe ? ` (신고·신저 판정 가능 ${br.highLowEligible}종목)` : ""}
          </p>
          {br.types && (
            <p className="text-xs text-muted-foreground tabular-nums" title="종목별 저자의 A~F 위치 유형 분포 (20·60·200일선, 종가 ≥ 이평 = 위). 분포이며 점수가 아님 (제13장)">
              A~F 분포:{" "}
              {TYPE_ORDER.filter((k) => br.types?.[k])
                .map((k) => `${MA_SHORT[k]} ${br.types?.[k]}`)
                .join(" · ")}
            </p>
          )}
        </div>

        {regime.volatility && <p className="text-xs text-muted-foreground">{regime.volatility.text}</p>}

        {regime.warnings.length > 0 && (
          <ul className="space-y-1">
            {regime.warnings.map((w) => (
              <li key={w} className="flex items-start gap-2 text-xs">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-chart-4" aria-hidden /> {w}
              </li>
            ))}
          </ul>
        )}

        <div className="space-y-1 border-t pt-3 text-[13px]">
          <p>
            <span className="text-muted-foreground">상위 업종: </span>
            {leaders.length ? leaders.join(", ") : "두드러진 업종 없음"}
          </p>
          {laggards.length > 0 && (
            <p>
              <span className="text-muted-foreground">하위 업종: </span>
              {laggards.join(", ")}
            </p>
          )}
          <p>
            <span className="text-muted-foreground">매수 검토 종목: </span>
            {review.length ? review.map((p) => primaryLabel(p)).join(", ") : "없음"}
          </p>
        </div>
      </CardContent>
    </Card>
  );
}
