"use client";

import { useActionState, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowRightLeft, Play, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Field, NumInput, ResultMessage } from "@/components/portfolio/form-bits";
import { fmtMoney, fmtPx, fmtQty } from "@/components/portfolio/fmt";
import { convertPlanAction, deletePlanAction, setPlanStatusAction } from "@/app/portfolio-actions";
import type { Plan, PlanStatus } from "@/lib/portfolio-types";

export function PlanStatusButtons({ plan }: { plan: Plan }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();
  const run = (fn: () => Promise<{ ok: boolean; error?: string }>) =>
    start(async () => {
      setError(null);
      const r = await fn();
      if (!r.ok) setError(r.error ?? "실패");
      router.refresh();
    });
  const set = (s: PlanStatus) => run(() => setPlanStatusAction(plan.id, s));
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {plan.status === "draft" && (
        <Button size="xs" variant="outline" disabled={pending} onClick={() => set("active")}>
          <Play /> 실행 대기로
        </Button>
      )}
      {(plan.status === "draft" || plan.status === "active") && (
        <Button size="xs" variant="ghost" disabled={pending} onClick={() => set("cancelled")}>
          <X /> 취소
        </Button>
      )}
      {plan.status === "cancelled" && (
        <Button size="xs" variant="ghost" disabled={pending} onClick={() => set("draft")}>
          초안으로 복귀
        </Button>
      )}
      {plan.status !== "executed" && (
        <Button
          size="icon-xs"
          variant="ghost"
          title="삭제"
          disabled={pending}
          onClick={() => confirm("이 계획을 삭제할까요?") && run(() => deletePlanAction(plan.id))}
        >
          <Trash2 />
        </Button>
      )}
      {error && <p className="w-full text-xs text-destructive">{error}</p>}
    </div>
  );
}

export function ConvertDialog({ plan, price }: { plan: Plan; price: number | null }) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(convertPlanAction, null);
  const [fill, setFill] = useState(String(plan.entry ?? price ?? ""));
  const [qty, setQty] = useState(String(plan.qty ?? ""));
  const router = useRouter();
  const f = Number(fill);
  const q = Number(qty);
  const stop = plan.stop ?? 0;
  const plannedRisk = (plan.entry ?? 0) - stop > 0 && plan.qty ? ((plan.entry ?? 0) - stop) * plan.qty : null;
  const actualRisk = f > stop && q > 0 ? (f - stop) * q : null;
  const done = state?.ok ? state.data : null;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="xs">
          <ArrowRightLeft /> 포지션으로 전환
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>체결 기록 · {plan.name || plan.symbol}</DialogTitle>
          <DialogDescription>
            실제 체결가와 수량을 입력합니다. 체결이 불리하면 위험이 커지므로 수량을 다시 계산하거나 진입을 취소하세요 (ch30).
          </DialogDescription>
        </DialogHeader>
        {done ? (
          <div className="space-y-3 text-sm">
            <p>포지션을 만들었습니다.</p>
            {done.warnings.map((w) => (
              <p key={w} className="text-amber-700 dark:text-amber-400">
                {w}
              </p>
            ))}
            <DialogFooter>
              <Button onClick={() => router.push("/portfolio")}>포트폴리오로</Button>
            </DialogFooter>
          </div>
        ) : (
          <form action={action} className="grid grid-cols-2 gap-3">
            <input type="hidden" name="planId" value={plan.id} />
            <Field label="체결일">
              <Input type="date" name="date" defaultValue={new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Seoul" })} />
            </Field>
            <Field label="체결가">
              <NumInput name="fillPrice" value={fill} onChange={(e) => setFill(e.target.value)} required />
            </Field>
            <Field label="체결 수량">
              <NumInput name="qty" value={qty} onChange={(e) => setQty(e.target.value)} required />
            </Field>
            <Field label="매수 비용" hint="비우면 설정 비용률로 추정">
              <NumInput name="fees" placeholder="자동" />
            </Field>
            <div className="col-span-2 rounded-md bg-muted/60 p-2.5 text-xs tabular-nums">
              손절 {fmtPx(plan.stop, plan.currency)} 기준 계획 위험 {fmtMoney(plannedRisk, plan.currency)} → 이 체결의 위험{" "}
              <b className={actualRisk != null && plannedRisk != null && actualRisk > plannedRisk ? "text-destructive" : ""}>{fmtMoney(actualRisk, plan.currency)}</b>
              {plan.maxEntry != null && f > plan.maxEntry && (
                <p className="mt-1 text-destructive">허용 최대 진입가 {fmtPx(plan.maxEntry, plan.currency)} 초과 — 계획상 주문하지 않는 가격입니다.</p>
              )}
              {plan.qty != null && q > plan.qty && <p className="mt-1 text-destructive">계획 수량 {fmtQty(plan.qty)}보다 많습니다.</p>}
            </div>
            <div className="col-span-2">
              <ResultMessage state={state} />
            </div>
            <DialogFooter className="col-span-2">
              <Button type="submit" disabled={pending}>
                {pending ? "기록 중…" : "포지션 만들기"}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
