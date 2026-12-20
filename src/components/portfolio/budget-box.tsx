import { AlertTriangle, Gauge } from "lucide-react";
import { cn } from "cn";
import { AssumptionTag } from "@/components/dashboard/signal-badge";
import { fmtMoney, fmtQty } from "@/components/portfolio/fmt";
import { ACCOUNT_LABEL, type AccountId } from "@/lib/portfolio-types";
import type { AppliedBudget, BudgetBundle } from "@/lib/risk-budget/bundle";
import { ACCOUNT_BUDGET_MODE } from "@/lib/risk-budget/rules";

/**
 * Risk budget (outside the book) next to a trade: the multiple applied to the
 * account's per-trade risk, the open-risk and exposure ceilings, and warnings
 * when the trade would exceed them. Enforced (warnings) only for 일반-시스템.
 */
export function BudgetBox({
  applied,
  bundle,
  account,
  currency,
  equity,
  warnings,
  qtyCap,
}: {
  applied: AppliedBudget | null;
  bundle: BudgetBundle | null | undefined;
  account: AccountId;
  currency: string;
  equity: number;
  warnings: string[];
  qtyCap: number | null;
}) {
  if (!applied || !bundle) {
    return (
      <p className="rounded-md bg-muted px-2.5 py-1.5 text-xs text-muted-foreground">
        위험 예산을 불러오지 못했습니다 (시장 단계·매크로 데이터). 기본 규칙만 적용됩니다.
      </p>
    );
  }
  const { index, limits, usage, mode } = applied;
  const b = index.budget;
  const raised = bundle.flags.filter((f) => f.status === "raised");
  const pct = (x: number) => (equity > 0 ? `${((x / equity) * 100).toFixed(1)}%` : "—");
  return (
    <div
      className={cn(
        "space-y-1.5 rounded-lg border p-3 text-xs",
        mode === "enforce" && warnings.length ? "border-destructive/40 bg-destructive/5" : "bg-muted/40",
      )}
    >
      <p className="flex flex-wrap items-center gap-1.5 font-medium">
        <Gauge className="size-3.5" aria-hidden /> 위험 예산 · {ACCOUNT_LABEL[account]} · {index.label} 기준:{" "}
        <span className={cn(b.level === 0 ? "text-foreground" : "text-amber-700 dark:text-amber-400")}>{b.label}</span>
        <span className="font-normal text-muted-foreground">
          (노출 ≤{b.exposurePct}%, 거래당 위험 {b.riskMult}배)
        </span>
        <AssumptionTag version={bundle.version} className="ml-auto" />
      </p>
      <p className="text-muted-foreground">{b.steps.join(" · ")}</p>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-0.5 tabular-nums sm:grid-cols-4">
        <div>
          <dt className="text-muted-foreground">거래당 위험</dt>
          <dd>
            {limits.riskPerTradePct}% <span className="text-muted-foreground">(기본 {limits.base.riskPerTradePct}%)</span>
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">열린 위험 한도</dt>
          <dd>
            {limits.maxOpenRiskPct}% <span className="text-muted-foreground">(현재 {pct(usage.openRisk)})</span>
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">최대 총노출</dt>
          <dd>
            {limits.maxExposurePct}% <span className="text-muted-foreground">(현재 {pct(usage.invested)}, 매입가)</span>
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">예산 내 최대 수량</dt>
          <dd>{qtyCap == null ? "—" : `${fmtQty(qtyCap)}주`}</dd>
        </div>
      </dl>
      {raised.length > 0 && <p className="text-amber-700 dark:text-amber-400">맥락 플래그: {raised.map((f) => f.label).join(", ")}</p>}
      {mode === "enforce" ? (
        warnings.length > 0 ? (
          <ul className="space-y-0.5 text-destructive">
            {warnings.map((w) => (
              <li key={w} className="flex gap-1.5">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden /> {w}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">이 수량은 위험 예산 안입니다.</p>
        )
      ) : (
        <p className="text-muted-foreground">
          {ACCOUNT_BUDGET_MODE[account].text}.{warnings.length > 0 && ` 참고: ${warnings.join(" / ")}`}
        </p>
      )}
      <p className="text-[10px] text-muted-foreground">
        책 밖 레이어: 차트 판정(매수 검토/관망/배제·A~F·관망 플래그)은 바꾸지 않고 수량·노출 한도만 줄입니다. 현재 노출 {fmtMoney(usage.invested, currency)} · 열린 위험{" "}
        {fmtMoney(usage.openRisk, currency)}
        {usage.unknownRisk > 0 && ` · 손절가 없는 보유 ${usage.unknownRisk}개`}
      </p>
    </div>
  );
}
