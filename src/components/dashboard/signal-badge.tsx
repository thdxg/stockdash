import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { SIGNAL_KO, STANCE_KO, type Signal, type Stance } from "@/lib/analysis";

const signalStyle: Record<Signal, string> = {
  "Strong Buy": "bg-up text-white dark:text-black",
  Buy: "bg-up/15 text-up border-up/30",
  Hold: "bg-muted text-muted-foreground",
  Reduce: "bg-down/15 text-down border-down/30",
  Avoid: "bg-down text-white dark:text-black",
};

export function SignalBadge({ signal, className }: { signal: Signal; className?: string }) {
  return (
    <Badge variant="outline" className={cn("border-transparent font-medium", signalStyle[signal], className)}>
      {SIGNAL_KO[signal]}
    </Badge>
  );
}

const stanceStyle: Record<Stance, string> = {
  Overweight: "bg-up/15 text-up border-up/30",
  Neutral: "bg-muted text-muted-foreground",
  Underweight: "bg-down/15 text-down border-down/30",
};

export function StanceBadge({ stance }: { stance: Stance }) {
  return (
    <Badge variant="outline" className={cn("border-transparent", stanceStyle[stance])}>
      {STANCE_KO[stance]}
    </Badge>
  );
}

/** A 0–100 score with a thin meter. */
export function ScoreMeter({ score, className }: { score: number; className?: string }) {
  return (
    <div className={cn("flex items-center gap-2", className)}>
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
