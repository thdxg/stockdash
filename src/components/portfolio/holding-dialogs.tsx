"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CalendarCheck, ClipboardList, Route } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { Field, NumInput, ResultMessage, useDialogAction } from "@/components/portfolio/form-bits";
import { markHoldReviewedAction, saveHoldCardAction, updateExitPlanAction } from "@/app/portfolio-actions";
import { EXIT_ASSUMED, TRAIL_KO, type TrailMode } from "@/lib/exits/rules";
import { HOLD_ASSUMED, HOLD_ASSUMPTIONS_VERSION, HOLD_CONDITIONS } from "@/lib/hold/rules";
import type { Position } from "@/lib/portfolio-types";

/** Exit criteria (ch27): trailing mode, time review, invalidation. No order is ever placed. */
export function ExitPlanDialog({ p }: { p: Position }) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useDialogAction(updateExitPlanAction, () => setOpen(false));
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="xs">
          <Route /> 청산 기준
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>청산 기준 · {p.name || p.symbol}</DialogTitle>
          <DialogDescription>
            매도는 매수의 반대 버튼이 아니라 계획한 무효화·추적·시간 기준이 충족됐는지의 판단입니다 (제27장). 판정은 확정 종가 기준이며 자동 주문은
            없습니다. 어떤 방식도 검증 없이 우월하다고 할 수 없습니다.
          </DialogDescription>
        </DialogHeader>
        <form action={action} className="space-y-3">
          <input type="hidden" name="id" value={p.id} />
          <Field
            label="추적 방식"
            hint="스윙 저점 추적: 진입 후 확정된 스윙 저점(좌우 N봉) 중 최고값, 내려가지 않음. 이평 방식: 종가가 그 선 아래면 기준 도달. ATR 기준선은 비교용으로만 표시됩니다."
          >
            <NativeSelect name="trail" defaultValue={p.exitPlan.trail}>
              {(Object.keys(TRAIL_KO) as TrailMode[]).map((k) => (
                <option key={k} value={k}>
                  {TRAIL_KO[k]}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field
            label="시간 기준 재검토 (거래일, 진입일부터)"
            hint={`비우면 사용 안 함. 예시값 ${EXIT_ASSUMED.reviewDayOptions.join("·")}거래일 (가정값·미검증). 단기 돌파는 짧게, 장기 추세는 길게.`}
          >
            <NumInput name="reviewDays" defaultValue={p.exitPlan.reviewDays ?? ""} placeholder="예: 20" />
          </Field>
          <Field label="무효화 조건 (문장)" hint="어떤 가격 움직임이 매수 이유를 부정하는가. 계획서에서 가져온 값을 고칠 수 있습니다.">
            <Textarea name="invalidation" defaultValue={p.exitPlan.invalidation} />
          </Field>
          <ResultMessage state={state} />
          <DialogFooter>
            <Button type="submit" disabled={pending}>
              {pending ? "저장 중…" : "저장"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** 보유 판단 카드 (outside the book): the owner's own reasoning, kept apart from chart facts. */
export function HoldCardDialog({ p }: { p: Position }) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useDialogAction(saveHoldCardAction, () => setOpen(false));
  const c = p.holdCard;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="xs">
          <ClipboardList /> {c ? "보유 판단 수정" : "보유 판단 카드"}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>보유 판단 카드 · {p.name || p.symbol}</DialogTitle>
          <DialogDescription>
            책 밖 레이어({HOLD_ASSUMPTIONS_VERSION}). 내 판단(이유·다시 판단할 기준)과 차트 관찰 조건을 따로 적습니다. 조건 충족은 &lsquo;다시 판단할
            때&rsquo;이지 매도 지시가 아니며, 차트 판정(A~F·관망 플래그)은 바뀌지 않습니다.
          </DialogDescription>
        </DialogHeader>
        <form action={action} className="space-y-3">
          <input type="hidden" name="id" value={p.id} />
          <Field label="보유 이유">
            <Textarea name="reason" defaultValue={c?.reason ?? ""} required placeholder="예: 바이오시밀러 미국 매출 확대, 장기 보유" />
          </Field>
          <Field label="무엇이 깨지면 다시 판단할지 (한 문장)">
            <Textarea name="breakIf" defaultValue={c?.breakIf ?? ""} required placeholder="예: 200일선 아래 종가가 이어지고 다음 분기 미국 매출이 줄면" />
          </Field>
          <Field label="점검 주기 (일)" hint={`예시값 ${HOLD_ASSUMED.cycleOptions.join("·")}일 (가정값). 다음 점검일 = 마지막 점검일 + 주기`}>
            <NumInput name="cycleDays" defaultValue={c?.cycleDays ?? HOLD_ASSUMED.defaultCycleDays} required />
          </Field>
          <fieldset className="space-y-1.5">
            <legend className="text-xs text-muted-foreground">차트 조건 (선택, 확정 종가 기준 관찰 사실)</legend>
            {HOLD_CONDITIONS.map((h) => (
              <label key={h.id} className="flex items-start gap-2 text-sm">
                <input type="checkbox" name="conditions" value={h.id} defaultChecked={c?.conditions.includes(h.id) ?? false} className="mt-1" />
                <span>
                  {h.label} <span className="text-xs text-muted-foreground">— {h.hint}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="reviewed" value="1" defaultChecked={!c} /> 오늘 점검한 것으로 기록
          </label>
          <ResultMessage state={state} />
          <DialogFooter className="gap-2">
            {c && (
              <Button type="submit" name="remove" value="1" variant="ghost" formNoValidate disabled={pending}>
                카드 삭제
              </Button>
            )}
            <Button type="submit" disabled={pending}>
              {pending ? "저장 중…" : "저장"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function HoldReviewedButton({ id }: { id: string }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();
  return (
    <span className="inline-flex items-center gap-2">
      <Button
        variant="outline"
        size="xs"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const r = await markHoldReviewedAction(id);
            if (!r.ok) setError(r.error);
            else router.refresh();
          })
        }
      >
        <CalendarCheck /> 오늘 점검함
      </Button>
      {error && <span className="text-xs text-destructive">{error}</span>}
    </span>
  );
}
