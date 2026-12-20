import { Suspense } from "react";
import { AlertTriangle, Info } from "lucide-react";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Section } from "@/components/dashboard/states";
import { AssumptionTag } from "@/components/dashboard/signal-badge";
import { FlagList } from "@/components/dashboard/macro-card";
import { getMacroSafe, type MacroContext } from "@/lib/macro";
import { Assumption } from "@/components/portfolio/assumption";
import { fmtMoney, fmtP, fmtPx, fmtQty } from "@/components/portfolio/fmt";
import { PrivateGate } from "@/components/portfolio/private-gate";
import { STAGE_KO } from "@/lib/analysis";
import { fmtDateTime } from "@/lib/format";
import { IRP_ASSET_CLASSES, IRP_ASSET_LABEL, IRP_ASSUMPTIONS_VERSION } from "@/lib/portfolio-types";
import { DCA_INTERVAL_LABEL, RISK_CLASS_LABEL, STAGE_SHORT, addInterval, holdingValue } from "@/lib/irp/rules";
import { type IrpView, loadIrpView } from "@/lib/irp/state";
import {
  CashForm,
  DcaControls,
  DcaCreateDialog,
  DcaRecordForm,
  DeleteProductButton,
  IrpSettingsForm,
  ProductDialog,
} from "./irp-forms";

export const metadata = { title: "IRP 배분 · StockDash" };

export default function IrpPage({ searchParams }: PageProps<"/irp">) {
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        IRP(퇴직연금) 자산배분: 매수 가능 상품, 위험자산 한도, 목표 배분, 리밸런싱 주문 초안, 분할 투입. 이 화면의 배분 규칙은 「차트로 결정한다」 밖의
        별도 레이어이며 모든 임계값은 가정값({IRP_ASSUMPTIONS_VERSION})입니다. 주문은 증권사에서 직접 실행합니다.
      </p>
      <Suspense fallback={<Skeleton className="h-[700px] w-full" />}>
        <PrivateGate path="/irp">
          <Irp searchParams={searchParams} />
        </PrivateGate>
      </Suspense>
    </div>
  );
}

async function Irp({ searchParams }: { searchParams: PageProps<"/irp">["searchParams"] }) {
  const sp = await searchParams;
  const addRaw = Array.isArray(sp.add) ? sp.add[0] : sp.add;
  const add = Number(String(addRaw ?? "").replace(/,/g, ""));
  const [v, macro] = await Promise.all([loadIrpView({ extraCash: Number.isFinite(add) && add > 0 ? add : 0 }), getMacroSafe()]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
        <Badge variant="outline" className="font-normal">
          잔고: 수동 입력
        </Badge>
        <span>시세 {v.priceTime ? fmtDateTime(v.priceTime) : "—"} 기준 (지연)</span>
        <span>
          규칙 {IRP_ASSUMPTIONS_VERSION} <Assumption />
        </span>
      </div>
      {v.unregistered.length > 0 && (
        <Notice tone="warn">잔고에 있지만 목록에 없는 상품: {v.unregistered.join(", ")} — 등록해야 배분에 포함됩니다.</Notice>
      )}

      <Summary v={v} />
      <Targets v={v} macro={macro} />
      <Products v={v} />
      <Rebalance v={v} />
      <Dca v={v} />

      <Section title="IRP 규칙 (가정값)" description="책 밖의 자산배분 규칙입니다. 숫자를 바꾸면 같은 규칙의 개선이 아니라 다른 가설로 봅니다.">
        <Card>
          <CardContent className="pt-4">
            <IrpSettingsForm irp={v.settings.irp} />
          </CardContent>
        </Card>
      </Section>
    </div>
  );
}

function Notice({ tone, children }: { tone: "warn" | "danger" | "info"; children: React.ReactNode }) {
  const cls =
    tone === "danger"
      ? "border-destructive/40 bg-destructive/5 text-destructive"
      : tone === "warn"
        ? "border-amber-500/40 bg-amber-500/10"
        : "border-border bg-muted/40 text-muted-foreground";
  return (
    <p className={cn("flex items-start gap-2 rounded-lg border px-3 py-2 text-sm", cls)}>
      {tone === "info" ? <Info className="mt-0.5 size-4 shrink-0" /> : <AlertTriangle className="mt-0.5 size-4 shrink-0" />}
      <span>{children}</span>
    </p>
  );
}

function Summary({ v }: { v: IrpView }) {
  const { alloc: a, settings } = v;
  const irp = settings.irp;
  const used = a.riskPct ?? 0;
  return (
    <div className="grid gap-3 md:grid-cols-3">
      <Card size="sm">
        <CardHeader>
          <CardTitle>IRP 평가금액</CardTitle>
          <CardDescription>보유 상품(수량 × 시세 또는 입력 평가금액) + 현금</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-xl tabular-nums">{fmtMoney(a.total, "KRW")}</p>
          <CashForm cash={v.balance.cash} />
          {a.unpriced.length > 0 && <p className="text-xs text-destructive">시세 없음(합계 제외): {a.unpriced.join(", ")}</p>}
        </CardContent>
      </Card>
      <Card size="sm" className="md:col-span-2">
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2">
            위험자산 비중 vs 한도 <Assumption />
          </CardTitle>
          <CardDescription>상품별 위험/안전 분류 기준 · 현금은 안전자산</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
            <span className="text-xl tabular-nums">{fmtP(a.riskPct, 1)}</span>
            <span className="text-muted-foreground">
              한도 {irp.maxRiskPct}% · 경고 {irp.maxRiskPct - irp.nearLimitPp}%부터
            </span>
          </div>
          <Progress
            value={Math.min(100, (used / Math.max(irp.maxRiskPct, 0.0001)) * 100)}
            className={cn(a.status === "over" && "[&>div]:bg-destructive", a.status === "near" && "[&>div]:bg-amber-500")}
          />
          <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-[11px] text-muted-foreground">위험자산</dt>
              <dd className="tabular-nums">{fmtMoney(a.riskValue, "KRW")}</dd>
            </div>
            <div>
              <dt className="text-[11px] text-muted-foreground">한도까지 여유</dt>
              <dd className={cn("tabular-nums", a.roomKrw < 0 && "text-destructive")}>{fmtMoney(a.roomKrw, "KRW", { signed: true })}</dd>
            </div>
            <div>
              <dt className="text-[11px] text-muted-foreground">단계 반영 위험자산 목표</dt>
              <dd className="tabular-nums">{fmtP(v.targets.riskTargetPct, 1)}</dd>
            </div>
          </dl>
          {a.status === "over" && <Notice tone="danger">위험자산이 한도를 넘었습니다. 위험자산 추가 매수를 멈추고 리밸런싱 초안을 확인하세요.</Notice>}
          {a.status === "near" && <Notice tone="warn">위험자산 비중이 한도에 근접했습니다 (±{irp.nearLimitPp}%p, 가정값). 위험자산 추가 매수 여유를 확인하세요.</Notice>}
          {a.status === "empty" && <Notice tone="info">보유 상품과 현금을 입력하면 비중을 계산합니다.</Notice>}
        </CardContent>
      </Card>
    </div>
  );
}

function Targets({ v, macro }: { v: IrpView; macro: MacroContext }) {
  const { targets: t, alloc: a, settings } = v;
  return (
    <Section
      title="목표 배분"
      description="시장 단계(책의 1단계: 지수 위치·기울기)를 위험자산 목표로 옮기는 규칙은 책 밖의 가정값입니다. 단계는 사후 예측이 아니라 오늘까지의 확정 종가 기준입니다."
    >
      <Card size="sm">
        <CardContent className="space-y-3 pt-4">
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
            {t.parts.map((p) => (
              <span key={p.market}>
                {p.market === "kr" ? `🇰🇷 ${v.stages.labels.kr ?? "한국"}` : `🇺🇸 ${v.stages.labels.us ?? "미국"}`}:{" "}
                <span className="font-medium">{p.assumed ? "미확인 → 보류로 간주" : STAGE_KO[p.stage]}</span> → {p.pct}% × 주식 내 비중{" "}
                {fmtP(p.share * 100, 0)}
              </span>
            ))}
            <span className="text-muted-foreground">
              = 위험자산 목표 {fmtP(t.riskTargetPct, 1)} (한도 {settings.irp.maxRiskPct}%) <Assumption />
            </span>
          </div>
          {t.notes.map((n) => (
            <p key={n} className="text-xs text-amber-700 dark:text-amber-400">
              {n}
            </p>
          ))}
          <div className="space-y-1.5 rounded-md border border-dashed p-2">
            <p className="flex flex-wrap items-center gap-2 text-xs font-medium">
              맥락 플래그 (참고) <AssumptionTag version={macro.version} />
              <span className="font-normal text-muted-foreground">
                위 목표 계산에는 쓰지 않습니다. 켜진 플래그가 있으면 분할 투입·리밸런싱 실행 전에 한 번 더 확인하세요.
              </span>
            </p>
            <FlagList flags={macro.flags} compact />
          </div>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>자산군</TableHead>
                <TableHead className="text-right">전략 배분</TableHead>
                <TableHead className="text-right">단계 반영 목표</TableHead>
                <TableHead className="text-right">현재</TableHead>
                <TableHead className="text-right">차이</TableHead>
                <TableHead className="text-right">현재 금액</TableHead>
                <TableHead className="text-right">목표 금액</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {IRP_ASSET_CLASSES.map((c) => {
                const cur = a.pctByClass[c];
                const diff = cur != null ? cur - t.targets[c] : null;
                return (
                  <TableRow key={c}>
                    <TableCell>
                      {IRP_ASSET_LABEL[c]}
                      {c === "safe" && <span className="ml-1 text-[11px] text-muted-foreground">(현금 포함)</span>}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{fmtP(settings.irp.mix[c], 0)}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmtP(t.targets[c], 1)}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmtP(cur, 1)}</TableCell>
                    <TableCell
                      className={cn(
                        "text-right tabular-nums",
                        diff != null && Math.abs(diff) >= settings.irp.rebalanceBandPp && "font-medium text-amber-700 dark:text-amber-400",
                      )}
                    >
                      {diff != null ? `${diff > 0 ? "+" : ""}${diff.toFixed(1)}%p` : "—"}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{fmtMoney(a.byClass[c], "KRW")}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmtMoney((a.total * t.targets[c]) / 100, "KRW")}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </Section>
  );
}

function Products({ v }: { v: IrpView }) {
  const total = v.alloc.total;
  return (
    <Section title="매수 가능 상품 · 보유 잔고" description="국내 상장 현물형 ETF와 비상장 상품(예금·펀드). 레버리지·인버스·선물형은 등록·매수 차단.">
      <div className="flex justify-end">
        <ProductDialog />
      </div>
      {v.holdings.length === 0 ? (
        <Card>
          <CardContent className="py-6 text-center text-sm text-muted-foreground">등록된 상품이 없습니다. 매수 가능한 ETF·예금을 등록하고 보유 수량을 입력하세요.</CardContent>
        </Card>
      ) : (
        <Card className="py-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>상품</TableHead>
                <TableHead>자산군 · 분류</TableHead>
                <TableHead className="text-right">수량</TableHead>
                <TableHead className="text-right">현재가</TableHead>
                <TableHead className="text-right">평가금액</TableHead>
                <TableHead className="text-right">비중</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {v.holdings.map((h) => {
                const val = holdingValue(h);
                const original = v.products.find((p) => p.id === h.product.id) ?? h.product;
                return (
                  <TableRow key={h.product.id}>
                    <TableCell>
                      <div className="font-medium">{h.product.name}</div>
                      <div className="text-[11px] text-muted-foreground">
                        {h.product.symbol ?? "비상장"}
                        {h.product.note && ` · ${h.product.note}`}
                      </div>
                    </TableCell>
                    <TableCell className="text-xs">
                      {IRP_ASSET_LABEL[h.product.assetClass]} ·{" "}
                      <span className={h.product.riskClass === "risk" ? "text-up" : "text-muted-foreground"}>{RISK_CLASS_LABEL[h.product.riskClass]}</span>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{h.product.manualValue != null ? "—" : fmtQty(h.product.qty)}</TableCell>
                    <TableCell className="text-right tabular-nums">{h.product.symbol ? fmtPx(h.price, "KRW") : "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {val != null ? fmtMoney(val, "KRW") : <span className="text-destructive">시세 없음</span>}
                      {h.product.manualValue != null && <div className="text-[11px] text-muted-foreground">입력값</div>}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{val != null && total > 0 ? fmtP((val / total) * 100, 1) : "—"}</TableCell>
                    <TableCell>
                      <div className="flex justify-end gap-1">
                        <ProductDialog product={original} />
                        <DeleteProductButton id={h.product.id} name={h.product.name} />
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </Card>
      )}
    </Section>
  );
}

function Rebalance({ v }: { v: IrpView }) {
  const d = v.draft;
  const irp = v.settings.irp;
  return (
    <Section
      title="리밸런싱 주문 초안"
      description={`단계 반영 목표와 ±${irp.rebalanceBandPp}%p 이상 벌어진 자산군만. 매도 먼저, 위험자산 매수는 한도 안에서만. 실행은 증권사에서 직접 하세요.`}
    >
      <Card size="sm">
        <CardContent className="space-y-3 pt-4">
          <form className="flex flex-wrap items-end gap-2" action="/irp">
            <label className="space-y-1 text-xs text-muted-foreground">
              <span>추가 납입·투입액 (원, 선택)</span>
              <input
                name="add"
                defaultValue={v.extraCash ? String(v.extraCash) : ""}
                inputMode="decimal"
                className="block h-8 w-44 rounded-lg border border-input bg-transparent px-2.5 text-sm tabular-nums"
              />
            </label>
            <button type="submit" className="h-8 rounded-lg bg-primary px-3 text-sm text-primary-foreground">
              초안 다시 계산
            </button>
          </form>
          {d.warnings.map((w) => (
            <p key={w} className="flex items-start gap-1 text-xs text-amber-700 dark:text-amber-400">
              <AlertTriangle className="mt-px size-3 shrink-0" /> {w}
            </p>
          ))}
          {d.orders.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {v.alloc.total <= 0
                ? "잔고가 없어 초안을 만들 수 없습니다."
                : d.warnings.length
                  ? "주문 없음 — 위 경고를 확인하세요."
                  : "모든 자산군이 허용 범위 안입니다. 주문 없음."}
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>구분</TableHead>
                  <TableHead>상품</TableHead>
                  <TableHead>자산군</TableHead>
                  <TableHead className="text-right">수량</TableHead>
                  <TableHead className="text-right">기준가</TableHead>
                  <TableHead className="text-right">금액</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {d.orders.map((o, i) => (
                  <TableRow key={i}>
                    <TableCell className={o.side === "buy" ? "text-up" : "text-down"}>{o.side === "buy" ? "매수" : "매도"}</TableCell>
                    <TableCell>
                      {o.name}
                      <span className="ml-1 text-[11px] text-muted-foreground">{o.symbol ?? "금액 주문"}</span>
                    </TableCell>
                    <TableCell className="text-xs">{IRP_ASSET_LABEL[o.assetClass]}</TableCell>
                    <TableCell className="text-right tabular-nums">{o.qty != null ? `${fmtQty(o.qty)}주` : "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmtPx(o.price, "KRW")}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmtMoney(o.amount, "KRW")}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
          <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
            <div>
              <dt className="text-[11px] text-muted-foreground">초안 실행 후 위험자산 비중</dt>
              <dd className="tabular-nums">{fmtP(d.riskPctAfter, 1)}</dd>
            </div>
            <div>
              <dt className="text-[11px] text-muted-foreground">남는 현금</dt>
              <dd className="tabular-nums">{fmtMoney(d.cashAfter, "KRW")}</dd>
            </div>
            {IRP_ASSET_CLASSES.map((c) => (
              <div key={c} className="hidden sm:block">
                <dt className="text-[11px] text-muted-foreground">실행 후 {IRP_ASSET_LABEL[c]}</dt>
                <dd className="tabular-nums">{v.alloc.total > 0 ? fmtP((d.byClassAfter[c] / (v.alloc.total + v.extraCash)) * 100, 1) : "—"}</dd>
              </div>
            ))}
          </dl>
          <p className="text-xs text-muted-foreground">
            기준가는 마지막 시세(지연)이며 실제 체결가·보수·호가 단위는 다릅니다. 수량은 정수 주로 내림. 비상장 상품은 금액 주문(1천 원 단위 내림).
          </p>
        </CardContent>
      </Card>
    </Section>
  );
}

function Dca({ v }: { v: IrpView }) {
  const speedPct = Math.round(v.targets.speed * 100);
  return (
    <Section
      title="분할 투입 계획"
      description={`이번 회차 속도 ${speedPct}% = 시장 단계별 속도(적극 ${v.settings.irp.dcaSpeed.active} / 축소 ${v.settings.irp.dcaSpeed.reduce} / 보류 ${v.settings.irp.dcaSpeed.hold}, 가정값)를 주식 배분 비율로 가중. 덜 넣은 금액은 이월되어 기간이 늘어납니다.`}
    >
      <div className="flex justify-end">
        <DcaCreateDialog />
      </div>
      {v.dca.length === 0 ? (
        <Card>
          <CardContent className="py-6 text-center text-sm text-muted-foreground">분할 투입 계획이 없습니다.</CardContent>
        </Card>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {v.dca.map(({ plan: p, status: s }) => (
            <Card key={p.id} size="sm">
              <CardHeader>
                <CardTitle className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-2">
                    {p.name}
                    <Badge variant="secondary" className="font-normal">
                      {p.status === "active" ? "진행 중" : p.status === "done" ? "완료" : "중단"}
                    </Badge>
                  </span>
                  <DcaControls plan={p} />
                </CardTitle>
                <CardDescription>
                  총 {fmtMoney(p.totalAmount, "KRW")} · {p.rounds}회 {DCA_INTERVAL_LABEL[p.interval]} · {p.startDate} 시작 · 계획 종료{" "}
                  {addInterval(p.startDate, p.interval, p.rounds - 1)}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <Progress value={p.totalAmount > 0 ? (s.invested / p.totalAmount) * 100 : 0} />
                <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
                  <div>
                    <dt className="text-[11px] text-muted-foreground">투입 / 남은 금액</dt>
                    <dd className="tabular-nums">
                      {fmtMoney(s.invested, "KRW")} / {fmtMoney(s.remaining, "KRW")}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-muted-foreground">회차 기본 금액</dt>
                    <dd className="tabular-nums">{fmtMoney(s.base, "KRW")}</dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-muted-foreground">균등 일정 대비</dt>
                    <dd className={cn("tabular-nums", s.behind > 0 && "text-amber-700 dark:text-amber-400")}>
                      {s.behind > 0 ? `${fmtMoney(s.behind, "KRW")} 이월` : "일정대로"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-muted-foreground">현재 속도로 남은 회차</dt>
                    <dd className="tabular-nums">{s.finished ? "—" : Number.isFinite(s.roundsLeftAtSpeed) ? `${s.roundsLeftAtSpeed}회` : "—"}</dd>
                  </div>
                </dl>
                {!s.finished && (
                  <div className="space-y-2 rounded-lg bg-muted/50 p-3">
                    <p className="text-sm">
                      {s.nextRound}회차 ({s.nextDate}) 제안 금액 <span className="font-medium tabular-nums">{fmtMoney(s.suggested, "KRW")}</span>{" "}
                      <span className="text-xs text-muted-foreground">
                        = 기본 {fmtMoney(s.base, "KRW")} × 속도 {speedPct}% <Assumption />
                      </span>
                    </p>
                    <p className="text-xs text-muted-foreground">
                      투입 후 상품 배분은 위 리밸런싱 초안의 &lsquo;추가 투입액&rsquo;에 이 금액을 넣어 확인하세요.
                    </p>
                    <DcaRecordForm plan={p} suggested={s.suggested} speed={s.speed} />
                  </div>
                )}
                {p.executions.length > 0 && (
                  <details className="text-xs">
                    <summary className="cursor-pointer text-muted-foreground">투입 기록 {p.executions.length}회</summary>
                    <ul className="mt-1 space-y-0.5 tabular-nums">
                      {p.executions.map((e, i) => (
                        <li key={i}>
                          {i + 1}회차 {e.date}: {fmtMoney(e.amount, "KRW")}
                          {e.speed != null && ` (속도 ${Math.round(e.speed * 100)}%)`}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        단계 표기: {(["active", "reduce", "hold"] as const).map((k) => `${STAGE_SHORT[k]} = ${STAGE_KO[k]}`).join(" · ")}
      </p>
    </Section>
  );
}
