"use client";

import { useActionState, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Assumption } from "@/components/portfolio/assumption";
import { Field, NumInput, ResultMessage, useDialogAction } from "@/components/portfolio/form-bits";
import {
  createDcaPlanAction,
  deleteDcaPlanAction,
  deleteIrpProductAction,
  recordDcaExecutionAction,
  saveIrpCashAction,
  saveIrpProductAction,
  saveIrpSettingsAction,
  setDcaStatusAction,
} from "@/app/irp-actions";
import { IRP_ASSET_CLASSES, IRP_ASSET_LABEL, type IrpAssetClass, type IrpSettings } from "@/lib/portfolio-types";
import {
  DCA_INTERVAL_LABEL,
  type DcaPlan,
  type IrpProduct,
  RISK_CLASS_LABEL,
  STRUCTURE_LABEL,
  type ProductStructure,
  type RiskClass,
  STAGE_SHORT,
  defaultRiskClass,
} from "@/lib/irp/rules";

const todayKst = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Seoul" });

export function ProductDialog({ product }: { product?: IrpProduct }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        {product ? (
          <Button variant="ghost" size="icon-xs" title="수정">
            <Pencil />
          </Button>
        ) : (
          <Button variant="outline" size="sm">
            <Plus /> 상품 등록
          </Button>
        )}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{product ? `상품 수정 · ${product.name}` : "매수 가능 상품 등록"}</DialogTitle>
          <DialogDescription>
            레버리지·인버스·선물형 상품은 등록할 수 없습니다 (상품명에 해당 표시가 있어도 차단). 위험/안전 분류는 연금 규정상 분류를 본인이 확인해
            정합니다.
          </DialogDescription>
        </DialogHeader>
        {/* Mounted per opening, so a previous attempt's choices never carry over. */}
        {open && <ProductForm product={product} onDone={() => setOpen(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function ProductForm({ product, onDone }: { product?: IrpProduct; onDone: () => void }) {
  const [state, action, pending] = useDialogAction(saveIrpProductAction, onDone);
  const [assetClass, setAssetClass] = useState<IrpAssetClass>(product?.assetClass ?? "usEquity");
  const [riskClass, setRiskClass] = useState<RiskClass>(product?.riskClass ?? defaultRiskClass(product?.assetClass ?? "usEquity"));
  const [structure, setStructure] = useState<ProductStructure>("plain");
  return (
    <form action={action} className="grid grid-cols-2 gap-3">
      {product && <input type="hidden" name="id" value={product.id} />}
      <Field label="종목 코드 (국내 상장)" hint="예: 360750. 예금·비상장 펀드는 비워 두고 평가금액 입력">
        <Input name="symbol" defaultValue={product?.symbol?.replace(/\.(KS|KQ)$/, "") ?? ""} />
      </Field>
      <Field label="상품명" hint="비우면 코드로 조회">
        <Input name="name" defaultValue={product?.name ?? ""} />
      </Field>
      <Field label="상품 구조" className="col-span-2">
        <NativeSelect name="structure" value={structure} onChange={(e) => setStructure(e.target.value as ProductStructure)}>
          {(Object.keys(STRUCTURE_LABEL) as ProductStructure[]).map((k) => (
            <option key={k} value={k}>
              {STRUCTURE_LABEL[k]}
              {k !== "plain" ? " — 등록 불가" : ""}
            </option>
          ))}
        </NativeSelect>
      </Field>
      {structure !== "plain" && (
        <p className="col-span-2 rounded-md border border-destructive/40 bg-destructive/5 p-2 text-xs text-destructive">
          {STRUCTURE_LABEL[structure]} 상품은 IRP 매수 목록에 넣지 않습니다.
        </p>
      )}
      <Field label="자산군 (목표 배분용)">
        <NativeSelect
          name="assetClass"
          value={assetClass}
          onChange={(e) => {
            const c = e.target.value as IrpAssetClass;
            setAssetClass(c);
            setRiskClass(defaultRiskClass(c));
          }}
        >
          {IRP_ASSET_CLASSES.map((c) => (
            <option key={c} value={c}>
              {IRP_ASSET_LABEL[c]}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field label="위험/안전 분류 (한도 계산용)" hint="채권혼합형·TDF 등은 규정상 분류를 확인">
        <NativeSelect name="riskClass" value={riskClass} onChange={(e) => setRiskClass(e.target.value as RiskClass)}>
          {(["risk", "safe"] as const).map((r) => (
            <option key={r} value={r}>
              {RISK_CLASS_LABEL[r]}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field label="보유 수량 (주)" hint="잔고 수동 입력">
        <NumInput name="qty" defaultValue={product ? String(product.qty) : "0"} />
      </Field>
      <Field label="평가금액 (원, 비상장만)" hint="입력하면 수량×시세 대신 사용">
        <NumInput name="manualValue" defaultValue={product?.manualValue != null ? String(product.manualValue) : ""} />
      </Field>
      <Field label="메모" className="col-span-2">
        <Input name="note" defaultValue={product?.note ?? ""} />
      </Field>
      <div className="col-span-2">
        <ResultMessage state={state} />
      </div>
      <DialogFooter className="col-span-2">
        <Button type="submit" disabled={pending || structure !== "plain"}>
          {pending ? "저장 중…" : "저장"}
        </Button>
      </DialogFooter>
    </form>
  );
}

function ConfirmButton({ title, confirmText, run }: { title: string; confirmText: string; run: () => Promise<unknown> }) {
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      title={title}
      disabled={pending}
      onClick={() => {
        if (!confirm(confirmText)) return;
        start(async () => {
          await run();
          router.refresh();
        });
      }}
    >
      <Trash2 />
    </Button>
  );
}

export function DeleteProductButton({ id, name }: { id: string; name: string }) {
  return <ConfirmButton title="삭제" confirmText={`${name}을(를) 목록에서 지울까요? 보유 수량 입력도 함께 지워집니다.`} run={() => deleteIrpProductAction(id)} />;
}

export function CashForm({ cash }: { cash: number }) {
  const [state, action, pending] = useActionState(saveIrpCashAction, null);
  return (
    <form action={action} className="flex flex-wrap items-end gap-2">
      <Field label="IRP 현금 (원, 수동 입력)">
        <NumInput name="cash" defaultValue={String(cash)} className="w-44" />
      </Field>
      <Button type="submit" size="sm" variant="secondary" disabled={pending}>
        {pending ? "저장 중…" : "현금 저장"}
      </Button>
      <ResultMessage state={state} okText="저장했습니다." />
    </form>
  );
}

export function IrpSettingsForm({ irp }: { irp: IrpSettings }) {
  const [state, action, pending] = useActionState(saveIrpSettingsAction, null);
  const [mix, setMix] = useState<Record<IrpAssetClass, string>>(
    () => Object.fromEntries(IRP_ASSET_CLASSES.map((c) => [c, String(irp.mix[c])])) as Record<IrpAssetClass, string>,
  );
  const sum = IRP_ASSET_CLASSES.reduce((a, c) => a + (Number(mix[c]) || 0), 0);
  return (
    <form action={action} className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-4">
        {IRP_ASSET_CLASSES.map((c) => (
          <Field key={c} label={`전략 배분: ${IRP_ASSET_LABEL[c]} %`}>
            <NumInput name={`mix.${c}`} value={mix[c]} onChange={(e) => setMix({ ...mix, [c]: e.target.value })} />
          </Field>
        ))}
        <p className={`text-xs sm:col-span-4 ${Math.abs(sum - 100) > 0.01 ? "text-destructive" : "text-muted-foreground"}`}>
          합계 {sum}% (100%여야 저장). 시장 단계가 위험자산 총비중을 정하고, 국내/미국·채권/안전자산 사이 비율은 이 배분을 따릅니다.
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-4">
        <Field label={<span className="flex items-center gap-1">위험자산 한도 % <Assumption /></span>} hint="퇴직연금 위험자산 한도(일반적으로 70%), 본인 상품 약관 확인">
          <NumInput name="maxRiskPct" defaultValue={String(irp.maxRiskPct)} />
        </Field>
        <Field label={<span className="flex items-center gap-1">한도 근접 경고 %p <Assumption /></span>}>
          <NumInput name="nearLimitPp" defaultValue={String(irp.nearLimitPp)} />
        </Field>
        <Field label={<span className="flex items-center gap-1">리밸런싱 허용 범위 ±%p <Assumption /></span>} hint="목표와 이만큼 이내면 주문하지 않음">
          <NumInput name="rebalanceBandPp" defaultValue={String(irp.rebalanceBandPp)} />
        </Field>
        <Field label={<span className="flex items-center gap-1">최소 주문 금액 (원) <Assumption /></span>}>
          <NumInput name="minOrderKrw" defaultValue={String(irp.minOrderKrw)} />
        </Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        {(["active", "reduce", "hold"] as const).map((k) => (
          <Field key={k} label={<span className="flex items-center gap-1">{STAGE_SHORT[k]} 단계 → 위험자산 목표 % <Assumption /></span>}>
            <NumInput name={`stage.${k}`} defaultValue={String(irp.stageRiskPct[k])} />
          </Field>
        ))}
        {(["active", "reduce", "hold"] as const).map((k) => (
          <Field
            key={`s-${k}`}
            label={<span className="flex items-center gap-1">{STAGE_SHORT[k]} 단계 → 분할 투입 속도 <Assumption /></span>}
            hint="1 = 회차 기본 금액 전부, 0.5 = 절반 (나머지는 뒤 회차로 이월)"
          >
            <NumInput name={`speed.${k}`} defaultValue={String(irp.dcaSpeed[k])} />
          </Field>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? "저장 중…" : "IRP 규칙 저장"}
        </Button>
        <ResultMessage state={state} okText="저장했습니다." />
      </div>
    </form>
  );
}

export function DcaCreateDialog() {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useDialogAction(createDcaPlanAction, () => setOpen(false));
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          <Plus /> 분할 투입 계획
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>분할 투입 계획</DialogTitle>
          <DialogDescription>
            회차 기본 금액 = 총액 ÷ 회차. 매 회차 금액은 그때의 시장 단계에 따른 속도(가정값)를 곱해 제안하고, 덜 넣은 금액은 뒤 회차로 이월됩니다.
          </DialogDescription>
        </DialogHeader>
        <form action={action} className="grid grid-cols-2 gap-3">
          <Field label="이름" className="col-span-2">
            <Input name="name" placeholder="예: 2027 IRP 신규 납입" />
          </Field>
          <Field label="총 투입액 (원)">
            <NumInput name="totalAmount" required />
          </Field>
          <Field label="회차">
            <NumInput name="rounds" defaultValue="12" required />
          </Field>
          <Field label="시작일">
            <Input type="date" name="startDate" defaultValue={todayKst()} required />
          </Field>
          <Field label="간격">
            <NativeSelect name="interval" defaultValue="monthly">
              {(Object.keys(DCA_INTERVAL_LABEL) as (keyof typeof DCA_INTERVAL_LABEL)[]).map((k) => (
                <option key={k} value={k}>
                  {DCA_INTERVAL_LABEL[k]}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="메모" className="col-span-2">
            <Input name="note" />
          </Field>
          <div className="col-span-2">
            <ResultMessage state={state} />
          </div>
          <DialogFooter className="col-span-2">
            <Button type="submit" disabled={pending}>
              {pending ? "저장 중…" : "만들기"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function DcaRecordForm({ plan, suggested, speed }: { plan: DcaPlan; suggested: number; speed: number }) {
  const [state, action, pending] = useActionState(recordDcaExecutionAction, null);
  return (
    <form action={action} className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="id" value={plan.id} />
      <input type="hidden" name="speed" value={String(speed)} />
      <Field label="투입일">
        <Input type="date" name="date" defaultValue={todayKst()} className="w-36" />
      </Field>
      <Field label="실제 투입 금액 (원)">
        <NumInput name="amount" defaultValue={String(suggested)} className="w-36" />
      </Field>
      <Button type="submit" size="sm" variant="secondary" disabled={pending}>
        {pending ? "기록 중…" : "회차 기록"}
      </Button>
      <ResultMessage state={state} />
    </form>
  );
}

export function DcaControls({ plan }: { plan: DcaPlan }) {
  const [pending, start] = useTransition();
  const router = useRouter();
  const set = (s: DcaPlan["status"]) =>
    start(async () => {
      await setDcaStatusAction(plan.id, s);
      router.refresh();
    });
  return (
    <div className="flex items-center gap-1">
      {plan.status === "active" ? (
        <Button size="xs" variant="ghost" disabled={pending} onClick={() => set("cancelled")}>
          중단
        </Button>
      ) : (
        <Button size="xs" variant="ghost" disabled={pending} onClick={() => set("active")}>
          재개
        </Button>
      )}
      <ConfirmButton title="삭제" confirmText={`'${plan.name}' 계획과 투입 기록을 지울까요?`} run={() => deleteDcaPlanAction(plan.id)} />
    </div>
  );
}
