"use client";

import { useActionState, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ListPlus, RefreshCw, ShieldCheck, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Assumption } from "@/components/portfolio/assumption";
import { Field, NumInput, ResultMessage, useDialogAction } from "@/components/portfolio/form-bits";
import {
  addExceptionAction,
  clearManualLookThroughAction,
  refreshLookThroughAction,
  removeExceptionAction,
  saveManualLookThroughAction,
  savePortfolioLimitsAction,
} from "@/app/exposure-actions";
import type { ConcentrationKind, PortfolioLimits } from "@/lib/exposure/settings";

const OUTSIDE = "책 밖 포트폴리오 레이어의 가정값입니다. 검증된 최적값이 아니며 이 화면에서 바꿀 수 있습니다.";
const A = () => <Assumption title={OUTSIDE} />;

export function LimitsForm({ limits }: { limits: PortfolioLimits }) {
  const [state, action, pending] = useActionState(savePortfolioLimitsAction, null);
  return (
    <form action={action} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-5">
        <Field label={<span className="flex items-center gap-1">단일 종목 % <A /></span>} hint="직접 + ETF 경유 실질 비중">
          <NumInput name="maxStockPct" defaultValue={String(limits.maxStockPct)} />
        </Field>
        <Field label={<span className="flex items-center gap-1">단일 섹터 % <A /></span>} hint="채권·현금·미분류 제외">
          <NumInput name="maxSectorPct" defaultValue={String(limits.maxSectorPct)} />
        </Field>
        <Field label={<span className="flex items-center gap-1">단일 외화 % <A /></span>} hint="환노출 기준 (환헤지 ETF는 원화)">
          <NumInput name="maxForeignCurrencyPct" defaultValue={String(limits.maxForeignCurrencyPct)} />
        </Field>
        <Field label={<span className="flex items-center gap-1">원화 % <A /></span>} hint="100 = 한도 없음">
          <NumInput name="maxHomeCurrencyPct" defaultValue={String(limits.maxHomeCurrencyPct)} />
        </Field>
        <Field label={<span className="flex items-center gap-1">근접 기준 <A /></span>} hint="0.8 = 한도의 80%부터 근접 경고">
          <NumInput name="nearRatio" defaultValue={String(limits.nearRatio)} />
        </Field>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? "저장 중…" : "한도 저장"}
        </Button>
        <ResultMessage state={state} okText="저장했습니다." />
      </div>
    </form>
  );
}

/** Mark one over/near bucket as 사용자 예외 (kept visible, never hidden). */
export function ExceptionDialog({ kind, keyId, label }: { kind: ConcentrationKind; keyId: string; label: string }) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useDialogAction(addExceptionAction, () => setOpen(false));
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="xs">
          <ShieldCheck /> 예외로 표시
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>사용자 예외: {label}</DialogTitle>
          <DialogDescription>
            한도를 넘는 것을 알고 의도적으로 보유한다는 표시입니다. 경고는 사라지지 않고 &ldquo;사용자 예외&rdquo;로 계속 표시되며, 알림 등급만 한 단계 낮아집니다.
          </DialogDescription>
        </DialogHeader>
        <form action={action} className="space-y-3">
          <input type="hidden" name="kind" value={kind} />
          <input type="hidden" name="key" value={keyId} />
          <input type="hidden" name="label" value={label} />
          <Field label="사유 (필수)" hint="예: 장기 보유 의도, 재검토 시점·조건">
            <Input name="note" maxLength={200} required />
          </Field>
          <ResultMessage state={state} />
          <DialogFooter>
            <Button type="submit" disabled={pending}>
              {pending ? "저장 중…" : "예외로 저장"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RunButton({ title, confirmText, run, children }: { title: string; confirmText?: string; run: () => Promise<{ ok: boolean; error?: string }>; children: React.ReactNode }) {
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const router = useRouter();
  return (
    <span className="inline-flex items-center gap-1">
      <Button
        variant="ghost"
        size="xs"
        title={title}
        disabled={pending}
        onClick={() => {
          if (confirmText && !confirm(confirmText)) return;
          start(async () => {
            const r = await run();
            setErr(r.ok ? null : (r.error ?? "실패"));
            router.refresh();
          });
        }}
      >
        {children}
      </Button>
      {err && <span className="text-[11px] text-destructive">{err}</span>}
    </span>
  );
}

export function RemoveExceptionButton({ kind, keyId, label }: { kind: string; keyId: string; label: string }) {
  return (
    <RunButton title="예외 해제" confirmText={`${label}의 사용자 예외를 해제할까요?`} run={() => removeExceptionAction(kind, keyId)}>
      <Trash2 /> 해제
    </RunButton>
  );
}

export function RefreshLookThroughButton({ symbol }: { symbol: string }) {
  return (
    <RunButton title="네이버 ETF 분석 다시 조회" run={() => refreshLookThroughAction(symbol)}>
      <RefreshCw /> 다시 조회
    </RunButton>
  );
}

export function ClearManualButton({ symbol, name }: { symbol: string; name: string }) {
  return (
    <RunButton title="수동 입력 삭제" confirmText={`${name}의 수동 구성종목을 지우고 자동 데이터로 돌아갈까요?`} run={() => clearManualLookThroughAction(symbol)}>
      <Trash2 /> 수동 삭제
    </RunButton>
  );
}

export type ManualRow = { symbol: string; name: string; weight: string };

/** Top 10 by hand with a 기준일 (prefilled with the current list). */
export function ManualLookThroughDialog({
  symbol,
  name,
  initial,
  asOf,
  hedged,
  note,
}: {
  symbol: string;
  name: string;
  initial: ManualRow[];
  asOf: string;
  hedged: boolean | null;
  note: string;
}) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useDialogAction(saveManualLookThroughAction, () => setOpen(false));
  const rows = Array.from({ length: 10 }, (_, i) => initial[i] ?? { symbol: "", name: "", weight: "" });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="xs">
          <ListPlus /> 상위 10 수동 입력
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>구성종목 수동 입력: {name}</DialogTitle>
          <DialogDescription>
            운용사 홈페이지의 PDF(구성종목) 등에서 상위 10개 종목과 비중을 옮겨 적고 기준일을 남깁니다. 저장하면 자동 목록 대신 이 목록으로 실질 노출을 계산하고, 국가·섹터·자산 구성은
            네이버 자동 데이터가 있으면 그대로 씁니다.
          </DialogDescription>
        </DialogHeader>
        <form action={action} className="space-y-3">
          <input type="hidden" name="symbol" value={symbol} />
          <input type="hidden" name="name" value={name} />
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="기준일 (필수)">
              <Input name="asOf" type="date" defaultValue={asOf} required />
            </Field>
            <Field label="환헤지" hint="해외 자산을 원화로 볼지">
              <NativeSelect name="hedged" defaultValue={hedged == null ? "" : hedged ? "yes" : "no"}>
                <option value="">자동 (이름의 (H))</option>
                <option value="yes">환헤지</option>
                <option value="no">환노출</option>
              </NativeSelect>
            </Field>
            <Field label="메모">
              <Input name="note" defaultValue={note} maxLength={200} />
            </Field>
          </div>
          <div className="space-y-1.5">
            <div className="grid grid-cols-[1fr_2fr_1fr] gap-2 text-[11px] text-muted-foreground">
              <span>코드 (국내 6자리·미국 티커, 선택)</span>
              <span>종목명</span>
              <span>비중 %</span>
            </div>
            {rows.map((r, i) => (
              <div key={i} className="grid grid-cols-[1fr_2fr_1fr] gap-2">
                <Input name={`c${i}.symbol`} defaultValue={r.symbol} placeholder={i === 0 ? "005930" : ""} />
                <Input name={`c${i}.name`} defaultValue={r.name} placeholder={i === 0 ? "삼성전자" : ""} />
                <NumInput name={`c${i}.weight`} defaultValue={r.weight} placeholder={i === 0 ? "25.3" : ""} />
              </div>
            ))}
          </div>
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
