"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { LogOut, Plus, ShieldAlert, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { Field, NumInput, ResultMessage, useDialogAction } from "@/components/portfolio/form-bits";
import { fmtMoney, fmtPx, fmtQty } from "@/components/portfolio/fmt";
import { addPositionAction, closePositionAction, deletePositionAction, updateStopAction } from "@/app/portfolio-actions";
import { ACCOUNT_DESC, ACCOUNT_IDS, ACCOUNT_LABEL, DEFAULT_ACCOUNT, EXIT_TYPES, STRATEGIES, type Position } from "@/lib/portfolio-types";

const todayKst = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Seoul" });

export function StopDialog({ p }: { p: Position }) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useDialogAction(updateStopAction, () => setOpen(false));
  const [to, setTo] = useState(p.stop != null ? String(p.stop) : "");
  const n = Number(to);
  const widening = p.stop != null && Number.isFinite(n) && to !== "" && n < p.stop;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="xs">
          <ShieldAlert /> 손절
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>손절가 변경 · {p.name || p.symbol}</DialogTitle>
          <DialogDescription>
            현재 {fmtPx(p.stop, p.currency)} · 최초 {fmtPx(p.initialStop, p.currency)}. 손절선은 올리는 것(추적)만 원칙입니다. 낮추면 위험이
            커지고 변경 이력에 남습니다.
          </DialogDescription>
        </DialogHeader>
        <form action={action} className="space-y-3">
          <input type="hidden" name="id" value={p.id} />
          <Field label="새 손절가">
            <NumInput name="stop" value={to} onChange={(e) => setTo(e.target.value)} required />
          </Field>
          {widening && (
            <p className="rounded-md border border-destructive/40 bg-destructive/5 p-2 text-xs text-destructive">
              위험 확대: 주당 {fmtPx(p.entryPrice - (p.stop ?? 0), p.currency)} → {fmtPx(p.entryPrice - n, p.currency)}, 계획 손실{" "}
              {fmtMoney((p.entryPrice - (p.stop ?? 0)) * p.qty, p.currency)} → {fmtMoney((p.entryPrice - n) * p.qty, p.currency)}. 근거 없이 넓히지
              마세요.
            </p>
          )}
          <Field label={widening ? "근거 (필수)" : "근거"}>
            <Input name="reason" placeholder="예: 새 스윙 저점 위로 추적" required={widening} />
          </Field>
          {p.stopHistory.length > 0 && (
            <div className="text-xs text-muted-foreground">
              <p className="font-medium">변경 이력</p>
              <ul className="tabular-nums">
                {p.stopHistory.map((h, i) => (
                  <li key={i}>
                    {h.date}: {h.from != null ? `${fmtPx(h.from, p.currency)} → ` : ""}
                    {fmtPx(h.to, p.currency)} {h.reason && `· ${h.reason}`}
                  </li>
                ))}
              </ul>
            </div>
          )}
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

export function CloseDialog({ p, price }: { p: Position; price: number | null }) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useDialogAction(closePositionAction, () => setOpen(false));
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="xs">
          <LogOut /> 청산
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>청산 · {p.name || p.symbol}</DialogTitle>
          <DialogDescription>
            보유 {fmtQty(p.qty)}주 · 진입 {fmtPx(p.entryPrice, p.currency)}. 일부만 청산하면 잔여 수량이 남고, 청산분은 매매일지에 한 건으로 기록됩니다.
          </DialogDescription>
        </DialogHeader>
        <form action={action} className="grid grid-cols-2 gap-3">
          <input type="hidden" name="id" value={p.id} />
          <Field label="청산일">
            <Input type="date" name="exitDate" defaultValue={todayKst()} required />
          </Field>
          <Field label="청산가 (실제 체결)">
            <NumInput name="exitPrice" defaultValue={price != null ? String(price) : ""} required />
          </Field>
          <Field label="청산 수량">
            <NumInput name="qty" defaultValue={String(p.qty)} required />
          </Field>
          <Field label="청산 비용" hint="비우면 설정의 수수료·세금·슬리피지로 추정">
            <NumInput name="fees" placeholder="자동" />
          </Field>
          <Field label="청산 유형" className="col-span-2">
            <NativeSelect name="exitType" defaultValue={EXIT_TYPES[0]}>
              {EXIT_TYPES.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="청산 사유 (관찰한 사실)" className="col-span-2">
            <Textarea name="exitReason" placeholder="예: 종가가 돌파 구간 아래로 재이탈" />
          </Field>
          <div className="col-span-2">
            <ResultMessage state={state} />
          </div>
          <DialogFooter className="col-span-2">
            <Button type="submit" disabled={pending}>
              {pending ? "기록 중…" : "청산 기록"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function DeletePositionButton({ id }: { id: string }) {
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      title="포지션 삭제 (잘못 입력한 경우만)"
      disabled={pending}
      onClick={() => {
        if (!confirm("이 포지션을 삭제할까요? 청산 기록이 아니라 입력 자체를 지웁니다.")) return;
        start(async () => {
          await deletePositionAction(id);
          router.refresh();
        });
      }}
    >
      <Trash2 />
    </Button>
  );
}

export function AddPositionDialog() {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useDialogAction(addPositionAction, () => setOpen(false));
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          <Plus /> 직접 등록
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>보유 포지션 직접 등록</DialogTitle>
          <DialogDescription>
            가능하면 매매계획에서 &lsquo;포지션으로 전환&rsquo;을 쓰세요. 직접 등록한 포지션은 &lsquo;계획 없이 진입&rsquo;으로 표시됩니다.
          </DialogDescription>
        </DialogHeader>
        <form action={action} className="grid grid-cols-2 gap-3">
          <Field label="계좌" className="col-span-2" hint="IRP는 원화(국내 상장) 종목만. 위험 한도는 계좌별로 계산합니다.">
            <NativeSelect name="accountId" defaultValue={DEFAULT_ACCOUNT}>
              {ACCOUNT_IDS.map((id) => (
                <option key={id} value={id}>
                  {ACCOUNT_LABEL[id]} — {ACCOUNT_DESC[id]}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="종목 코드" hint="예: AAPL, 005930.KS (6자리는 .KS로 처리)">
            <Input name="symbol" required />
          </Field>
          <Field label="종목명">
            <Input name="name" />
          </Field>
          <Field label="진입일">
            <Input type="date" name="entryDate" defaultValue={todayKst()} required />
          </Field>
          <Field label="진입가">
            <NumInput name="entryPrice" required />
          </Field>
          <Field label="수량">
            <NumInput name="qty" required />
          </Field>
          <Field label="손절가">
            <NumInput name="stop" />
          </Field>
          <Field label="손절 근거">
            <Input name="stopReason" />
          </Field>
          <Field label="목표가 (쉼표로 여러 개)">
            <Input name="targets" />
          </Field>
          <Field label="전략" className="col-span-2">
            <NativeSelect name="strategy" defaultValue="">
              <option value="">선택 안 함</option>
              {STRATEGIES.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="진입 근거" className="col-span-2">
            <Textarea name="entryReason" />
          </Field>
          <div className="col-span-2">
            <ResultMessage state={state} />
          </div>
          <DialogFooter className="col-span-2">
            <Button type="submit" disabled={pending}>
              {pending ? "저장 중…" : "등록"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
