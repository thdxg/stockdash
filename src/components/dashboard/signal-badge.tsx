import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { DECISION_KO, STAGE_KO, STANCE_KO, type Decision, type MarketStage, type Stance } from "@/lib/analysis";
import type { MaPosition } from "@/lib/ma-position";
import { LEADERSHIP_KO, type Leadership } from "@/lib/chart-facts";

const decisionStyle: Record<Decision, string> = {
  review: "bg-up/15 text-up border-up/30",
  wait: "bg-chart-4/15 text-chart-4 border-chart-4/30",
  exclude: "bg-muted text-muted-foreground",
};

/** 매수 검토 / 관망 / 배제. A decision to examine, not an order. */
export function DecisionBadge({
  decision,
  marketOverride,
  className,
}: {
  decision: Decision;
  marketOverride?: boolean;
  className?: string;
}) {
  return (
    <Badge
      variant="outline"
      className={cn("border-transparent font-medium", decisionStyle[decision], className)}
      title={marketOverride ? "시장 단계가 '신규 매수 보류'라 종목 조건과 무관하게 관망" : "판정 규칙은 가정값·미검증"}
    >
      {DECISION_KO[decision]}
      {marketOverride ? " · 시장" : ""}
    </Badge>
  );
}

const stageStyle: Record<MarketStage, string> = {
  active: "bg-up text-white dark:text-black",
  reduce: "bg-chart-4 text-white dark:text-black",
  hold: "bg-down text-white dark:text-black",
};

export function StageBadge({ stage, className }: { stage: MarketStage; className?: string }) {
  return <Badge className={cn("font-medium", stageStyle[stage], className)}>{STAGE_KO[stage]}</Badge>;
}

const stanceStyle: Record<Stance, string> = {
  Overweight: "bg-up/15 text-up border-up/30",
  Neutral: "bg-muted text-muted-foreground",
  Underweight: "bg-down/15 text-down border-down/30",
};

export function StanceBadge({ stance }: { stance: Stance }) {
  return (
    <Badge variant="outline" className={cn("border-transparent", stanceStyle[stance])} title="업종 점수 순위 기준 (가정값)">
      {STANCE_KO[stance]}
    </Badge>
  );
}

/** The author's A–F position type (SMA 20/60/200, close ≥ SMA = above). */
export function PositionBadge({ position, className, long }: { position: MaPosition; className?: string; long?: boolean }) {
  const short =
    position.code === "watch"
      ? "관찰"
      : position.code === "ignore"
        ? "비관심"
        : position.code === "na"
          ? "판정 불가"
          : `${position.code}유형`;
  const strong = position.code === "A" || position.code === "B";
  const weak = position.code === "F" || position.code === "ignore";
  return (
    <Badge
      variant="outline"
      className={cn(
        "font-mono font-medium",
        strong && "border-up/40 text-up",
        weak && "border-down/40 text-down",
        className,
      )}
      title={`${position.label} — 위치 분류이며 매수 신호나 수익 서열이 아님`}
    >
      {long ? position.label : short}
    </Badge>
  );
}

/** Marks a score/threshold as an unvalidated assumption (ch29). */
export function AssumptionTag({ className, version }: { className?: string; version?: string }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center whitespace-nowrap rounded border border-dashed px-1 py-px text-[10px] font-normal leading-none text-muted-foreground",
        className,
      )}
      title="책의 예시·자체 가정으로 정한 값입니다. 백테스트로 검증되지 않았습니다."
    >
      가정값·미검증{version ? ` ${version.replace("가정값 ", "")}` : ""}
    </span>
  );
}

/** Marks a provisional intraday value (장중 잠정). */
export function ProvisionalTag({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center whitespace-nowrap rounded bg-chart-4/15 px-1 py-px text-[10px] font-medium leading-none text-chart-4",
        className,
      )}
      title="장중 값입니다. 판정·지표는 직전 확정 종가 기준으로 계산됩니다."
    >
      장중 잠정
    </span>
  );
}

/** A 0–100 score with a thin meter (secondary to the decision; 가정값). */
export function ScoreMeter({ score, className }: { score: number; className?: string }) {
  return (
    <div className={cn("flex items-center gap-2", className)} title="참고 점수 (가정값·미검증)">
      <span className="w-7 text-right font-medium tabular-nums">{score}</span>
      <div className="h-1.5 w-16 overflow-hidden rounded-full bg-muted" aria-hidden>
        <div
          className={cn("h-full rounded-full", score >= 60 ? "bg-up-mark" : score >= 45 ? "bg-chart-4" : "bg-down-mark")}
          style={{ width: `${score}%` }}
        />
      </div>
    </div>
  );
}

const leadershipStyle: Record<Leadership, string> = {
  sustained: "bg-up/10 text-up border-up/30",
  eventDriven: "bg-chart-4/10 text-chart-4 border-chart-4/30",
  none: "text-muted-foreground",
  unknown: "text-muted-foreground border-dashed",
};

/** 지속 주도 / 단기 이벤트성 (ch14, ch22): a description of how the strength came, not a rank. */
export function LeadershipBadge({ id, detail, className }: { id: Leadership; detail?: string; className?: string }) {
  return (
    <Badge variant="outline" className={cn("font-normal", leadershipStyle[id], className)} title={detail}>
      {LEADERSHIP_KO[id]}
    </Badge>
  );
}
