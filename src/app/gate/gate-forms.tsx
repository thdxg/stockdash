"use client";

import { useActionState, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Camera, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { Assumption } from "@/components/portfolio/assumption";
import { Field, NumInput, ResultMessage } from "@/components/portfolio/form-bits";
import { addCashFlowAction, deleteCashFlowAction, recordGateNowAction, saveGateSettingsAction } from "@/app/gate-actions";
import { type GateSettings, GATE_ASSUMPTIONS_VERSION, krwShort } from "@/lib/gate/settings";

const ACCOUNTS = [
  { id: "irp", label: "IRP" },
  { id: "general-long", label: "일반-장기" },
  { id: "general-system", label: "일반-시스템" },
] as const;

const OUTSIDE = `책 밖 레이어의 가정값입니다 (${GATE_ASSUMPTIONS_VERSION}). 검증된 기준이 아니며 여기서 바꿀 수 있습니다.`;
const A = () => <Assumption title={OUTSIDE} />;
const L = ({ children }: { children: React.ReactNode }) => (
  <span className="flex items-center gap-1">
    {children} <A />
  </span>
);

export function GateSettingsForm({ gate, nowByAccount }: { gate: GateSettings; nowByAccount: Record<string, number> }) {
  const [state, action, pending] = useActionState(saveGateSettingsAction, null);
  return (
    <form action={action} className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-4">
        <Field label="파일럿 시작일" hint="수익·수익률은 이 날부터. 시작 순자산은 이 날 입출금 전 평가액">
          <Input type="date" name="startDate" defaultValue={gate.startDate ?? ""} />
        </Field>
        {ACCOUNTS.map((a) => (
          <Field key={a.id} label={`${a.label} 시작 순자산 (원)`} hint={`현재 ${Math.round(nowByAccount[a.id] ?? 0).toLocaleString("ko-KR")}원`}>
            <NumInput name={`start.${a.id}`} defaultValue={String(gate.startEquity[a.id])} />
          </Field>
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-4">
        <Field label={<L>전체 수익 목표 (원)</L>} hint="세 계좌 합계 기준 (기본 3억)">
          <NumInput name="profitTargetKrw" defaultValue={String(gate.profitTargetKrw)} />
        </Field>
        <Field label={<L>최소 실전 거래</L>} hint="일반-시스템, 모의 제외">
          <NumInput name="minTrades" defaultValue={String(gate.system.minTrades)} />
        </Field>
        <Field label={<L>최대낙폭 한도 %</L>} hint="시스템 계좌 순자산, 입출금 보정">
          <NumInput name="maxDrawdownPct" defaultValue={String(gate.system.maxDrawdownPct)} />
        </Field>
        <Field label={<L>규칙 준수율 %</L>} hint="4개 규칙 모두 지킨 거래 비율">
          <NumInput name="minCompliancePct" defaultValue={String(gate.system.minCompliancePct)} />
        </Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-[1fr_12rem]">
        <Field label={<L>자본 단계 (자본:최소 거래)</L>} hint="쉼표 또는 줄바꿈으로 구분. 예: 1억:30, 3억:60, 6억:100, 10억:150">
          <Textarea name="stages" rows={2} defaultValue={gate.stages.map((s) => `${krwShort(s.capitalKrw)}:${s.minTrades}`).join(", ")} />
        </Field>
        <Field label="현재 단계" hint="직접 바꿀 때만 바뀝니다 (자동 증액 없음)">
          <NativeSelect name="stageIndex" defaultValue={String(gate.stageIndex)}>
            {gate.stages.map((s, i) => (
              <option key={i} value={i}>
                {i + 1}단계 · {krwShort(s.capitalKrw)}
              </option>
            ))}
          </NativeSelect>
        </Field>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? "저장 중…" : "게이트 설정 저장"}
        </Button>
        <ResultMessage state={state} okText="저장했습니다." />
      </div>
    </form>
  );
}

export function CashFlowForm({ today }: { today: string }) {
  const [state, action, pending] = useActionState(addCashFlowAction, null);
  const [kind, setKind] = useState("deposit");
  return (
    <form action={action} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-6">
        <Field label="날짜">
          <Input type="date" name="date" defaultValue={today} required />
        </Field>
        <Field label="계좌">
          <NativeSelect name="account" defaultValue="irp">
            {ACCOUNTS.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="구분">
          <NativeSelect name="kind" value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="deposit">입금 (외부 유입)</option>
            <option value="withdrawal">출금 (외부 유출)</option>
            <option value="transfer">계좌 간 이체</option>
          </NativeSelect>
        </Field>
        {kind === "transfer" ? (
          <Field label="받는 계좌">
            <NativeSelect name="toAccount" defaultValue="general-system">
              {ACCOUNTS.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label}
                </option>
              ))}
            </NativeSelect>
          </Field>
        ) : (
          <input type="hidden" name="toAccount" value="" />
        )}
        <Field label="금액 (원)" hint="출금도 양수">
          <NumInput name="amountKrw" required />
        </Field>
        <Field label="메모" className={kind === "transfer" ? "" : "sm:col-span-2"}>
          <Input name="memo" maxLength={200} placeholder="예: 퇴직금 IRP 입금" />
        </Field>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? "저장 중…" : "입출금 추가"}
        </Button>
        <ResultMessage state={state} okText="추가했습니다." />
      </div>
    </form>
  );
}

function Run({ run, children, confirmText, label }: { run: () => Promise<{ ok: boolean; error?: string }>; children: React.ReactNode; confirmText?: string; label?: string }) {
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const router = useRouter();
  return (
    <span className="inline-flex items-center gap-1">
      <Button
        variant={label ? "outline" : "ghost"}
        size="xs"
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
        {pending && label ? " …" : ""}
      </Button>
      {err && <span className="text-[11px] text-destructive">{err}</span>}
    </span>
  );
}

export function DeleteFlowButton({ id, text }: { id: string; text: string }) {
  return (
    <Run run={() => deleteCashFlowAction(id)} confirmText={`${text} 기록을 지울까요?`}>
      <Trash2 />
    </Run>
  );
}

export function RecordNowButton() {
  return (
    <Run run={recordGateNowAction} label="record">
      <Camera /> 오늘 순자산·게이트 기록
    </Run>
  );
}
