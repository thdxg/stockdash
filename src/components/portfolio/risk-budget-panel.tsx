import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { cn } from "cn";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { AssumptionTag, StageBadge } from "@/components/dashboard/signal-badge";
import { FlagList } from "@/components/dashboard/macro-card";
import { fmtMoney } from "@/components/portfolio/fmt";
import { ACCOUNT_LABEL, type AccountId, type Market } from "@/lib/portfolio-types";
import { ACCOUNT_BUDGET_MODE, BUDGET_ASSUMED, STAGE_SHORT, accountLimits, budgetMatrix } from "@/lib/risk-budget/rules";
import { primaryBudget, type RiskBudgetContext } from "@/lib/risk-budget/state";

export type BudgetAccountRow = {
  account: AccountId;
  market: Market;
  currency: string;
  equity: number;
  /** Current market value of open positions (cost where no quote). */
  invested: number;
  openRisk: number;
  unknownRisk: number;
  rules: { riskPerTradePct: number; maxOpenRiskPct: number };
};

const LEVEL_CLS = ["", "text-amber-700 dark:text-amber-400", "text-destructive"];

/** The connection table: stage × raised context flags → level, plus the volatility step. */
export function BudgetRuleTable({ version }: { version: string }) {
  const m = budgetMatrix();
  const a = BUDGET_ASSUMED;
  return (
    <div className="space-y-2">
      <div className="overflow-x-auto rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>시장 단계 \ 맥락 플래그</TableHead>
              {m[0].cells.map((c) => (
                <TableHead key={c.flags}>{c.flags}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {m.map((r) => (
              <TableRow key={r.stage}>
                <TableCell className="font-medium">{STAGE_SHORT[r.stage]}</TableCell>
                {r.cells.map((c) => (
                  <TableCell key={c.flags} className={cn("tabular-nums", LEVEL_CLS[c.def.level])}>
                    {c.def.label}: 노출 {c.def.exposurePct}% · 위험 {c.def.riskMult.toFixed(1)}배
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-muted-foreground">
        <li>
          고변동성(VIX ≥ {a.highVix}, 한국은 벤치마크 20일 실현변동성 연 {a.highRealizedVolPct}% 이상)이면 한 단계 더 낮춥니다. 가장 낮은 단계는 &lsquo;
          {a.levels[2].label}&rsquo;입니다.
        </li>
        <li>시장 단계를 불러오지 못하면 &lsquo;{a.levels[a.unknownStageLevel].label}&rsquo;으로 봅니다. 미확인 플래그는 세지 않지만 &lsquo;꺼짐&rsquo;으로 보지도 않습니다.</li>
        <li>
          출력: 최대 총노출 = 계좌·통화별 평가금액 대비 %, 거래당 위험 = 계좌 규칙 × 배수, 열린 위험 한도 = 계좌 규칙 × 배수. 종목은 자기 지수(코스닥 종목은 코스닥)의
          예산을 따릅니다.
        </li>
        <li>
          모든 숫자는 자체 가정값입니다 <AssumptionTag version={version} />. 책의 규칙이 아니며 차트 판정(A~F·관망 플래그·매수 검토/관망/배제)은 바꾸지 않습니다.
        </li>
      </ul>
    </div>
  );
}

export function RiskBudgetPanel({ ctx, rows }: { ctx: RiskBudgetContext; rows: BudgetAccountRow[] }) {
  return (
    <div className="space-y-3">
      <div className="grid gap-2 md:grid-cols-3">
        {ctx.indexes.map((ib) => (
          <Card key={ib.symbol} size="sm">
            <CardContent className="space-y-1 pt-3 text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-medium">
                  {ib.market === "kr" ? "🇰🇷" : "🇺🇸"} {ib.label}
                </span>
                {ib.budget.stage ? <StageBadge stage={ib.budget.stage} className="text-[10px]" /> : <span className="text-muted-foreground">단계 미확인</span>}
              </div>
              <p className={cn("text-sm font-semibold", LEVEL_CLS[ib.budget.level])}>
                {ib.budget.label} · 노출 ≤{ib.budget.exposurePct}% · 위험 {ib.budget.riskMult.toFixed(1)}배
              </p>
              <ol className="list-decimal space-y-0.5 pl-4 text-muted-foreground">
                {ib.budget.steps.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ol>
              <p className="text-[11px] text-muted-foreground">{ib.budget.volText}</p>
            </CardContent>
          </Card>
        ))}
      </div>
      <FlagList flags={ctx.macro.flags} compact />

      <div className="overflow-x-auto rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>계좌</TableHead>
              <TableHead>기준 예산</TableHead>
              <TableHead className="text-right">총노출 (현재 / 최대)</TableHead>
              <TableHead className="text-right">거래당 위험</TableHead>
              <TableHead className="text-right">열린 위험 (현재 / 한도)</TableHead>
              <TableHead>적용</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => {
              const ib = primaryBudget(ctx, r.market);
              const lim = accountLimits(r.rules, ib.budget);
              const exp = r.equity > 0 ? (r.invested / r.equity) * 100 : null;
              const open = r.equity > 0 ? (r.openRisk / r.equity) * 100 : null;
              const mode = ACCOUNT_BUDGET_MODE[r.account];
              const expOver = exp != null && exp > lim.maxExposurePct;
              const openOver = open != null && open > lim.maxOpenRiskPct;
              const warnCls = mode.mode === "enforce" ? "text-destructive" : "text-amber-700 dark:text-amber-400";
              return (
                <TableRow key={`${r.account}-${r.market}`}>
                  <TableCell className="whitespace-nowrap font-medium">
                    {ACCOUNT_LABEL[r.account]} <span className="text-xs text-muted-foreground">{r.currency}</span>
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-xs">
                    {ib.label}: <span className={LEVEL_CLS[ib.budget.level]}>{ib.budget.label}</span>
                  </TableCell>
                  <TableCell className={cn("num text-right", expOver && warnCls)}>
                    {exp == null ? "—" : `${exp.toFixed(1)}%`} / {lim.maxExposurePct}%
                    <div className="text-[10px] text-muted-foreground">{fmtMoney(r.invested, r.currency)}</div>
                  </TableCell>
                  <TableCell className="num text-right">
                    {lim.riskPerTradePct}%<div className="text-[10px] text-muted-foreground">{lim.base.riskPerTradePct}% × {lim.riskMult}</div>
                  </TableCell>
                  <TableCell className={cn("num text-right", openOver && warnCls)}>
                    {open == null ? "—" : `${open.toFixed(2)}%`} / {lim.maxOpenRiskPct}%
                    {r.unknownRisk > 0 && <div className="text-[10px] text-warning">손절 없음 {r.unknownRisk}개</div>}
                  </TableCell>
                  <TableCell className="max-w-[260px] whitespace-normal text-xs">
                    {(expOver || openOver) && (
                      <span className={cn("mr-1 inline-flex items-center gap-1 font-medium", warnCls)}>
                        <AlertTriangle className="size-3" aria-hidden /> {mode.mode === "enforce" ? "예산 초과: 신규 진입 전 축소 검토" : "예산보다 큼 (비교용)"}
                      </span>
                    )}
                    <span className="text-muted-foreground">{mode.text}</span>
                  </TableCell>
                </TableRow>
              );
            })}
            <TableRow>
              <TableCell className="font-medium">{ACCOUNT_LABEL.irp}</TableCell>
              <TableCell colSpan={5} className="text-xs text-muted-foreground">
                {ACCOUNT_BUDGET_MODE.irp.text} — <Link href="/irp" className="underline">IRP 배분</Link>
              </TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </div>
      {ctx.failed.length > 0 && (
        <p className="text-xs text-warning">{ctx.failed.map((m) => (m === "kr" ? "한국" : "미국")).join(", ")} 시장 데이터를 불러오지 못해 단계 미확인(방어)으로 계산했습니다.</p>
      )}
      <BudgetRuleTable version={ctx.version} />
    </div>
  );
}
