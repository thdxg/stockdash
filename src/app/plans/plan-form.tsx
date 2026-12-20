"use client";

import Link from "next/link";
import { useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle } from "lucide-react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { Assumption } from "@/components/portfolio/assumption";
import { Field, NumInput, ResultMessage } from "@/components/portfolio/form-bits";
import { fmtMoney, fmtP, fmtQty } from "@/components/portfolio/fmt";
import { savePlanAction } from "@/app/portfolio-actions";
import { positionSize } from "@/lib/risk";
import { type BudgetBundle, applyBudget } from "@/lib/risk-budget/bundle";
import { budgetQtyCap, budgetWarnings } from "@/lib/risk-budget/rules";
import { BudgetBox } from "@/components/portfolio/budget-box";
import type { PlanPrefill } from "@/lib/plan-prefill";
import {
  ACCOUNT_DESC,
  ACCOUNT_IDS,
  ACCOUNT_LABEL,
  type AccountId,
  CHECK_LABEL,
  DEFAULT_ACCOUNT,
  accountSupports,
  balanceOf,
  CHECKLIST_STEPS,
  type CheckState,
  DECISION_LABEL,
  MARKET_CURRENCY,
  type Plan,
  type PlanDecision,
  STRATEGIES,
  type Settings,
  marketOf,
  normalizeSymbol,
} from "@/lib/portfolio-types";

/** Price rounded like the market quotes it: whole won for ≥ 1,000, cents otherwise. */
const round = (x: number, ref: number) => (ref >= 1000 ? Math.round(x) : Math.round(x * 100) / 100);

const num = (s: string) => {
  const n = Number(s.replace(/,/g, ""));
  return s.trim() === "" || !Number.isFinite(n) ? null : n;
};

export function PlanForm({
  plan,
  settings,
  initialSymbol,
  budget,
  prefill,
}: {
  plan: Plan | null;
  settings: Settings;
  initialSymbol?: string;
  /** Draft from the stock page's decision card (chart layer); the owner edits before saving. */
  prefill?: PlanPrefill | null;
  /** Risk budget (outside the book); null when it could not be loaded. */
  budget: BudgetBundle | null;
}) {
  const [state, action, pending] = useActionState(savePlanAction, null);
  const router = useRouter();
  useEffect(() => {
    if (state?.ok) router.push(`/plans#plan-${state.data.id}`);
  }, [state, router]);

  const pf = plan ? null : prefill ?? null;
  const [symbol, setSymbol] = useState(plan?.symbol ?? pf?.symbol ?? initialSymbol ?? "");
  const [entry, setEntry] = useState(plan?.entry != null ? String(plan.entry) : pf ? String(pf.entry) : "");
  const [stop, setStop] = useState(plan?.stop != null ? String(plan.stop) : pf?.stop != null ? String(round(pf.stop, pf.entry)) : "");
  const [stopReason, setStopReason] = useState(plan?.stopReason ?? pf?.stopReason ?? "");
  const [targets, setTargets] = useState(plan?.targets.join(", ") ?? pf?.targets.map((t) => String(round(t, pf.entry))).join(", ") ?? "");
  const [qty, setQty] = useState(plan?.qty != null ? String(plan.qty) : "");
  // With a chart draft, the quantity follows the risk-budget calculation until the owner types one.
  const [qtyTouched, setQtyTouched] = useState(plan != null);
  const [decision, setDecision] = useState<PlanDecision>(plan?.decision ?? "watch");
  const [checks, setChecks] = useState<Record<string, CheckState>>(() =>
    Object.fromEntries(CHECKLIST_STEPS.map((s) => [s.key, plan?.checklist[s.key]?.state ?? "unknown"])),
  );

  const [account, setAccount] = useState<AccountId>(plan?.accountId ?? DEFAULT_ACCOUNT);
  const market = marketOf(normalizeSymbol(symbol || "X"));
  const currency = MARKET_CURRENCY[market];
  const rules = settings.accounts[account].rules;
  const bal = balanceOf(settings, account, market);
  const accountOk = accountSupports(account, market);
  const e = num(entry);
  const st = num(stop);
  const t1 = num(targets.split(/[\s,/]+/)[0] ?? "");
  // 일반-시스템: the per-trade risk is the account rule × the risk budget multiple (outside the book).
  const applied = symbol.trim() ? applyBudget(budget, normalizeSymbol(symbol), account, rules) : null;
  const riskPct = applied?.mode === "enforce" ? applied.limits.riskPerTradePct : rules.riskPerTradePct;
  const size =
    e != null && st != null
      ? positionSize({
          equity: bal.equity,
          riskPct,
          entry: e,
          stop: st,
          cash: bal.cash || null,
          maxWeightPct: rules.maxPositionWeightPct,
          maxStopDistancePct: rules.maxStopDistancePct,
          fractional: market === "us" && settings.fractionalUs,
          target: t1,
        })
      : null;
  const upperUnmet = CHECKLIST_STEPS.slice(0, 5).filter((s) => checks[s.key] === "unmet");
  const unknown = CHECKLIST_STEPS.filter((s) => checks[s.key] === "unknown");
  const autoQty = pf && !qtyTouched && size?.ok ? String(size.qty) : null;
  const qtyValue = autoQty ?? qty;
  const q = num(qtyValue);
  const planQty = q ?? (size?.ok ? size.qty : null);
  const budgetWarn =
    applied && e != null && st != null && planQty != null && planQty > 0 && e > st
      ? budgetWarnings({
          equity: bal.equity,
          plannedLoss: (e - st) * planQty,
          positionValue: e * planQty,
          usage: applied.usage,
          limits: applied.limits,
          levelLabel: applied.index.budget.label,
        })
      : [];
  const qtyCap =
    applied && e != null && st != null && e > st
      ? budgetQtyCap({ equity: bal.equity, entry: e, perShareRisk: e - st, usage: applied.usage, limits: applied.limits, fractional: market === "us" && settings.fractionalUs })
      : null;

  return (
    <form action={action} className="space-y-4">
      {plan && <input type="hidden" name="id" value={plan.id} />}
      {pf && (
        <Card size="sm" className="border-dashed">
          <CardContent className="space-y-1 text-xs text-muted-foreground">
            <p>
              <span className="font-medium text-foreground">차트 판정에서 만든 초안</span> · {pf.closeDate} 확정 종가 기준 · {pf.assumptions}
              <Assumption className="ml-1" />
            </p>
            <p>
              진입가 = 확정 종가, 손절 = 구조 후보(직전 스윙 저점·돌파 구간 하단·20/60일선 완충 순, ATR은 비교용), 목표 = 첫 저항
              {pf.target ? ` (${pf.target.label})` : ""}, 수량 = 위험 예산 반영 계산값. 체크리스트 상태는 &lsquo;미확인&rsquo;으로 두었습니다: 직접 확인한 뒤 바꾸세요.
            </p>
          </CardContent>
        </Card>
      )}
      <Card>
        <CardHeader>
          <CardTitle>종목·전략</CardTitle>
          <CardDescription>관찰한 사실, 내가 세운 가설, 실행 계획을 구분해서 적습니다 (ch26).</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-4">
          <Field
            label="계좌"
            className="sm:col-span-4"
            hint={
              accountOk
                ? `${ACCOUNT_DESC[account]} · 위험 예산·한도는 이 계좌의 ${currency} 잔고와 규칙으로 계산`
                : `${ACCOUNT_LABEL[account]} 계좌는 ${currency} 종목을 보유할 수 없습니다.`
            }
          >
            <NativeSelect name="accountId" value={account} onChange={(ev) => setAccount(ev.target.value as AccountId)}>
              {ACCOUNT_IDS.map((id) => (
                <option key={id} value={id}>
                  {ACCOUNT_LABEL[id]}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="종목 코드" hint="AAPL, 005930.KS (6자리 숫자는 .KS)">
            <Input name="symbol" value={symbol} onChange={(ev) => setSymbol(ev.target.value)} required />
          </Field>
          <Field label="종목명">
            <Input name="name" defaultValue={plan?.name ?? pf?.name ?? ""} />
          </Field>
          <Field label="전략 (하나만)" className="sm:col-span-2" hint="실패했다고 다른 전략 이름으로 바꿔 부르지 않습니다.">
            <NativeSelect name="strategy" defaultValue={plan?.strategy ?? pf?.strategy ?? ""}>
              <option value="">선택</option>
              {STRATEGIES.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </NativeSelect>
          </Field>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>7단계 점검</CardTitle>
          <CardDescription>
            상위 단계가 부정적이면 종목이 좋아 보여도 신규 매수를 보류·축소합니다. 확인하지 못한 자료는 &lsquo;미확인&rsquo;으로 두고 긍정으로 간주하지 않습니다.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {CHECKLIST_STEPS.map((s, i) => (
            <div key={s.key} className="grid gap-2 border-b pb-3 last:border-0 last:pb-0 sm:grid-cols-[180px_220px_1fr] sm:items-start">
              <div>
                <p className="text-sm font-medium">
                  {i + 1}. {s.label}
                </p>
                <p className="text-[11px] text-muted-foreground">{s.hint}</p>
              </div>
              <div className="flex gap-1" role="radiogroup" aria-label={s.label}>
                {(["met", "unmet", "unknown"] as const).map((v) => (
                  <label
                    key={v}
                    className={cn(
                      "flex-1 cursor-pointer rounded-md border px-2 py-1 text-center text-xs transition-colors",
                      checks[s.key] === v &&
                        (v === "met" ? "border-emerald-500 bg-emerald-500/10" : v === "unmet" ? "border-destructive bg-destructive/10" : "border-primary bg-muted"),
                    )}
                  >
                    <input
                      type="radio"
                      className="sr-only"
                      name={`check.${s.key}`}
                      value={v}
                      checked={checks[s.key] === v}
                      onChange={() => setChecks((c) => ({ ...c, [s.key]: v }))}
                    />
                    {CHECK_LABEL[v]}
                  </label>
                ))}
              </div>
              <Input name={`note.${s.key}`} defaultValue={plan?.checklist[s.key]?.note ?? pf?.notes[s.key] ?? ""} placeholder="관찰 사실 (예: 코스피 종가 ≥ SMA60, B60 55%)" />
            </div>
          ))}
          {upperUnmet.length > 0 && (
            <p className="flex items-center gap-1.5 text-sm text-destructive">
              <AlertTriangle className="size-4" /> 상위 단계 미충족({upperUnmet.map((s) => s.label).join("·")}) — 신규 매수 보류가 종목 판단보다 우선합니다.
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>진입·손절·수량</CardTitle>
          <CardDescription>첫 질문은 &ldquo;얼마를 잃기 싫은가&rdquo;가 아니라 &ldquo;어떤 가격 움직임이 매수 이유를 부정하는가&rdquo;입니다.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-4">
            <Field label={`계획 진입가 (${currency})`}>
              <NumInput name="entry" value={entry} onChange={(ev) => setEntry(ev.target.value)} />
            </Field>
            <Field label="허용 최대 진입가" hint="이 가격을 넘으면 주문하지 않음 (추격 방지)">
              <NumInput name="maxEntry" defaultValue={plan?.maxEntry ?? ""} />
            </Field>
            <Field label="손절가 (무효화 가격)">
              <NumInput name="stop" value={stop} onChange={(ev) => setStop(ev.target.value)} />
            </Field>
            <Field label="목표가 (쉼표로 여러 개)" hint="이전 고점·저항 근거. 오른 뒤 무제한으로 늘리지 않음">
              <Input name="targets" value={targets} onChange={(ev) => setTargets(ev.target.value)} />
            </Field>
            <Field label="손절 근거 (차트 구조)" className="sm:col-span-2">
              <Input name="stopReason" value={stopReason} onChange={(ev) => setStopReason(ev.target.value)} placeholder="예: 돌파한 박스 상단 재이탈(종가 기준)" />
            </Field>
            <Field label="수량">
              <NumInput
                name="qty"
                value={qtyValue}
                onChange={(ev) => {
                  setQtyTouched(true);
                  setQty(ev.target.value);
                }}
              />
            </Field>
            <div className="flex items-end">
              <Button type="button" variant="secondary" className="w-full" disabled={!size?.ok} onClick={() => {
                  if (!size) return;
                  setQtyTouched(true);
                  setQty(String(size.qty));
                }}>
                계산 수량 적용 {size?.ok ? `(${fmtQty(size.qty)})` : ""}
              </Button>
            </div>
          </div>
          {pf && pf.stopOptions.length > 0 && (
            <div className="space-y-1">
              <p className="text-[11px] text-muted-foreground">손절 후보 (차트 구조 · {pf.closeDate} 종가 기준) — 눌러서 적용</p>
              <div className="flex flex-wrap gap-1.5">
                {pf.stopOptions.map((c) => {
                  const v = String(round(c.price, pf.entry));
                  return (
                    <button
                      key={c.id + c.label}
                      type="button"
                      onClick={() => {
                        setStop(v);
                        setStopReason(`${c.label}: ${c.basis}`);
                      }}
                      title={c.basis}
                      className={cn(
                        "rounded-md border px-2 py-1 text-xs tabular-nums transition-colors hover:bg-muted",
                        stop === v && "border-primary bg-primary/5",
                        c.comparisonOnly && "border-dashed text-muted-foreground",
                      )}
                    >
                      {c.label} {Number(v).toLocaleString("ko-KR")} ({(c.distPct * 100).toFixed(1)}%)
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {size && (
            <div className="rounded-lg bg-muted/60 p-3 text-sm">
              {size.refusal ? (
                <p className="text-destructive">{size.refusal}</p>
              ) : (
                <dl className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                  <Kv
                    k={
                      <>
                        위험 예산 ({riskPct}%{riskPct !== rules.riskPerTradePct ? ` = ${rules.riskPerTradePct}% × ${applied?.limits.riskMult}` : ""}) <Assumption />
                      </>
                    }
                    v={fmtMoney(size.riskBudget, currency)}
                  />
                  <Kv k="계산 수량 (최솟값)" v={`${fmtQty(size.qty)}주 · ${size.binding === "risk" ? "위험" : size.binding === "cash" ? "현금" : "비중"} 기준`} />
                  <Kv k="손절 거리" v={fmtP(size.stopDistancePct)} />
                  <Kv k="손익비 (첫 목표)" v={size.rr != null ? `${size.rr.toFixed(2)} : 1` : "—"} />
                  <Kv k="입력 수량의 계획 손실" v={q != null && e != null && st != null ? fmtMoney((e - st) * q, currency) : "—"} />
                </dl>
              )}
              {size.warnings.map((w) => (
                <p key={w} className="mt-1 text-xs text-amber-700 dark:text-amber-400">
                  {w}
                </p>
              ))}
              {q != null && size.ok && q > size.qty && (
                <p className="mt-1 text-xs text-destructive">입력 수량이 계산 수량({fmtQty(size.qty)})보다 많습니다 — 위험 예산 초과.</p>
              )}
            </div>
          )}
          {accountOk && symbol.trim() && (
            <BudgetBox
              applied={applied}
              bundle={budget}
              account={account}
              currency={currency}
              equity={bal.equity}
              warnings={budgetWarn}
              qtyCap={qtyCap}
            />
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>무효화·시나리오·취소 조건</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2">
          <Field label="무효화·재검토 조건" hint="가설이 맞다면 무엇을 보게 되고, 무엇이 나오면 버리는가" className="sm:col-span-2">
            <Textarea name="invalidation" defaultValue={plan?.invalidation ?? pf?.invalidation ?? ""} />
          </Field>
          <Field label="주문 취소·보류 조건" className="sm:col-span-2">
            <Textarea name="cancelConditions" defaultValue={plan?.cancelConditions ?? ""} placeholder="예: 시초가가 허용 최대 진입가 위, 시장 60일선 이탈, 실적 발표 전" />
          </Field>
          <Field label="상승 시나리오">
            <Textarea name="scenario.up" defaultValue={plan?.scenarios.up ?? ""} placeholder="보유, 목표 구간, 추적 손절 재검토" />
          </Field>
          <Field label="횡보 시나리오">
            <Textarea name="scenario.side" defaultValue={plan?.scenarios.side ?? ""} placeholder="재평가 시점과 이유 (물타기 금지)" />
          </Field>
          <Field label="하락 시나리오">
            <Textarea name="scenario.down" defaultValue={plan?.scenarios.down ?? ""} placeholder="계획된 체결, 갭·거래정지 시 대응" />
          </Field>
          <Field label="메모">
            <Textarea name="notes" defaultValue={plan?.notes ?? ""} />
          </Field>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>결정</CardTitle>
          <CardDescription>결정은 세 가지입니다. 관망은 사유와 재검토 조건을 남기는 정상적인 결정입니다.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-3">
          <Field label="결정">
            <NativeSelect name="decision" value={decision} onChange={(ev) => setDecision(ev.target.value as PlanDecision)}>
              {(Object.keys(DECISION_LABEL) as PlanDecision[]).map((d) => (
                <option key={d} value={d}>
                  {DECISION_LABEL[d]}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="상태" hint="'실행 대기'는 필수 항목이 모두 채워져야 저장됩니다">
            <NativeSelect name="status" defaultValue={plan?.status === "active" ? "active" : plan?.status === "cancelled" ? "cancelled" : "draft"}>
              <option value="draft">초안</option>
              <option value="active">실행 대기</option>
              <option value="cancelled">취소</option>
            </NativeSelect>
          </Field>
          <div className="text-xs text-muted-foreground sm:pt-5">
            {decision === "buy" && unknown.length > 0 && <p className="text-amber-700 dark:text-amber-400">미확인 단계 {unknown.length}개: 실행 대기 불가</p>}
            {decision === "buy" && upperUnmet.length > 0 && <p className="text-destructive">상위 단계 미충족인데 매수 검토입니다. 근거를 다시 보세요.</p>}
          </div>
        </CardContent>
      </Card>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? "저장 중…" : "계획 저장"}
        </Button>
        <Button asChild variant="ghost">
          <Link href="/plans">취소</Link>
        </Button>
        <ResultMessage state={state} />
      </div>
    </form>
  );
}

function Kv({ k, v }: { k: React.ReactNode; v: React.ReactNode }) {
  return (
    <div>
      <dt className="text-[11px] text-muted-foreground">{k}</dt>
      <dd className="tabular-nums">{v}</dd>
    </div>
  );
}
