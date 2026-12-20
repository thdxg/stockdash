import { CheckCircle2, CircleMinus, XCircle } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { primaryLabel } from "@/lib/markets";
import { REGIME_KO, type Regime, type SectorAnalysis, type StockAnalysis } from "@/lib/analysis";

export function RegimeCard({
  regime,
  sectors,
  stocks,
}: {
  regime: Regime;
  sectors: SectorAnalysis[];
  stocks: StockAnalysis[];
}) {
  const leaders = sectors.filter((s) => s.stance === "Overweight").map((s) => s.name);
  const laggards = sectors.filter((s) => s.stance === "Underweight").map((s) => s.name);
  const picks = stocks.filter((s) => s.signal === "Strong Buy" || s.signal === "Buy").slice(0, 3);

  const posture =
    regime.label === "Risk-On"
      ? "투자 비중을 유지하고 주도 섹터·종목에 집중하기 좋은 환경입니다."
      : regime.label === "Risk-Off"
        ? "신중함이 필요한 환경입니다: 비중 축소, 타이트한 손절, 방어 섹터 위주로 대응하세요."
        : "혼조세입니다: 선별적으로 접근하고 가장 강한 셋업 위주로 대응하세요.";

  return (
    <Card>
      <CardHeader>
        <CardDescription>오늘의 시장 진단</CardDescription>
        <CardTitle className="flex items-center gap-2 text-2xl">
          <Badge
            className={cn(
              "text-sm",
              regime.label === "Risk-On" && "bg-up text-white dark:text-black",
              regime.label === "Risk-Off" && "bg-down text-white dark:text-black",
              regime.label === "Neutral" && "bg-muted text-foreground",
            )}
          >
            {REGIME_KO[regime.label]}
          </Badge>
          <span className="text-sm font-normal text-muted-foreground tabular-nums">
            점수 {regime.score > 0 ? "+" : ""}
            {regime.score}
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <p>{posture}</p>
        {regime.label === "Risk-Off" && (
          <p className="text-xs text-muted-foreground">
            현재 매수 신호에는 10점이 추가로 필요합니다 (매수 ≥ 70, 적극 매수 ≥ 85).
          </p>
        )}
        <ul className="space-y-1.5">
          {regime.points.map((p) => {
            const Icon = p.good === true ? CheckCircle2 : p.good === false ? XCircle : CircleMinus;
            return (
              <li key={p.label} className="flex items-start gap-2">
                <Icon
                  className={cn(
                    "mt-0.5 size-4 shrink-0",
                    p.good === true ? "text-up" : p.good === false ? "text-down" : "text-muted-foreground",
                  )}
                  aria-label={p.good === true ? "긍정" : p.good === false ? "부정" : "중립"}
                />
                {p.label}
              </li>
            );
          })}
        </ul>
        <div className="space-y-1 border-t pt-3">
          <p>
            <span className="text-muted-foreground">비중 확대: </span>
            {leaders.length ? leaders.join(", ") : "두드러진 섹터 없음"}
          </p>
          {laggards.length > 0 && (
            <p>
              <span className="text-muted-foreground">회피: </span>
              {laggards.join(", ")}
            </p>
          )}
          {picks.length > 0 && (
            <p>
              <span className="text-muted-foreground">주목 종목: </span>
              {picks.map((p) => primaryLabel(p)).join(", ")}
            </p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
