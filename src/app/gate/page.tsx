import { Suspense } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, CircleDashed, Info, XCircle } from "lucide-react";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Section } from "@/components/dashboard/states";
import { Assumption } from "@/components/portfolio/assumption";
import { fmtMoney, fmtR, tone } from "@/components/portfolio/fmt";
import { PrivateGate } from "@/components/portfolio/private-gate";
import { ACCOUNT_LABEL } from "@/lib/portfolio-types";
import { CASH_FLOW_KO, CONDITION_KO, type Condition, type ConditionId } from "@/lib/gate/rules";
import { GATE_ASSUMPTIONS_VERSION, krwShort } from "@/lib/gate/settings";
import { type GateView, loadGateView } from "@/lib/gate/state";
import { CashFlowForm, DeleteFlowButton, GateSettingsForm, RecordNowButton } from "./gate-forms";

export const metadata = { title: "전업 전환 게이트 · StockDash" };

const V = GATE_ASSUMPTIONS_VERSION;
const OUTSIDE = `책 밖 레이어의 가정값입니다 (${V}). 검증된 기준이 아니며 이 화면의 설정에서 바꿀 수 있습니다.`;
const A = () => <Assumption title={OUTSIDE} />;

export default function GatePage() {
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        전업 전환을 판단하는 기준표입니다. 세 계좌 합계의 수익 목표(입출금 제외)와, 시스템 계좌(일반-시스템)가 실력으로 수익을 내는지 보는 네 가지 조건을 따로 봅니다.
        「차트로 결정한다」 밖의 레이어이며 모든 임계값은 가정값({V})입니다. 조건이 충족돼도 자동으로 바뀌는 것은 없습니다.
      </p>
      <Suspense fallback={<Skeleton className="h-[1100px] w-full" />}>
        <PrivateGate path="/gate">
          <Gate />
        </PrivateGate>
      </Suspense>
    </div>
  );
}

const KRW = (n: number | null | undefined, signed = false) => fmtMoney(n, "KRW", { signed });
const pct = (x: number | null | undefined, d = 1, signed = false) => (x == null || !Number.isFinite(x) ? "—" : `${signed && x > 0 ? "+" : ""}${(x * 100).toFixed(d)}%`);
const p1 = (x: number | null | undefined) => (x == null || !Number.isFinite(x) ? "—" : `${x.toFixed(1)}%`);

function Notice({ children, tone: t = "info" }: { children: React.ReactNode; tone?: "info" | "warn" }) {
  return (
    <p
      className={cn(
        "flex items-start gap-2 rounded-lg border px-3 py-2 text-sm",
        t === "warn" ? "border-amber-500/40 bg-amber-500/10" : "border-border bg-muted/40 text-muted-foreground",
      )}
    >
      {t === "warn" ? <AlertTriangle className="mt-0.5 size-4 shrink-0" /> : <Info className="mt-0.5 size-4 shrink-0" />}
      <span>{children}</span>
    </p>
  );
}

function Met({ m }: { m: boolean | null }) {
  if (m === true)
    return (
      <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
        <CheckCircle2 className="size-4" /> 충족
      </span>
    );
  if (m === false)
    return (
      <span className="inline-flex items-center gap-1 text-red-600 dark:text-red-400">
        <XCircle className="size-4" /> 미충족
      </span>
    );
  return (
    <span className="inline-flex items-center gap-1 text-muted-foreground">
      <CircleDashed className="size-4" /> 판단 불가
    </span>
  );
}

async function Gate() {
  const v = await loadGateView();
  return (
    <div className="space-y-6">
      {v.notes.map((n) => (
        <Notice key={n} tone="warn">
          {n}
        </Notice>
      ))}
      <ProfitSection v={v} />
      <SystemSection v={v} />
      <StageSection v={v} />
      <HistorySection v={v} />
      <FlowsSection v={v} />
      <Section title="게이트 설정" description="시작일·시작 순자산·목표·시스템 조건·자본 단계. 숫자를 바꾸면 기준이 바뀌므로 이력에는 그날의 판단이 남습니다.">
        <Card>
          <CardContent className="py-4">
            <GateSettingsForm gate={v.settings.gate} nowByAccount={v.equity.byAccount} />
          </CardContent>
        </Card>
      </Section>
    </div>
  );
}

function ProfitSection({ v }: { v: GateView }) {
  const p = v.profit;
  const g = v.settings.gate;
  if (!p)
    return (
      <Section title="전체 수익 목표" description={`목표 ${krwShort(g.profitTargetKrw)} (세 계좌 합계)`}>
        <Notice>아래 게이트 설정에서 파일럿 시작일과 계좌별 시작 순자산을 입력하세요.</Notice>
      </Section>
    );
  const prog = p.progress ?? 0;
  return (
    <Section title="전체 수익 목표" description={`${p.startDate} ~ ${p.endDate} (${p.days}일). 수익 = 현재 순자산 − 시작 순자산 − 순유입(입금 − 출금). 외부 입금은 수익이 아닙니다.`}>
      <Card>
        <CardContent className="space-y-3 py-4">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <p className="text-xs text-muted-foreground">
                수익 / 목표 <A />
              </p>
              <p className="text-2xl font-semibold tabular-nums">
                <span className={tone(p.total.profit)}>{KRW(p.total.profit, true)}</span>
                <span className="text-base font-normal text-muted-foreground"> / {KRW(p.targetKrw)}</span>
              </p>
            </div>
            <p className="text-3xl font-semibold tabular-nums">{pct(p.progress)}</p>
          </div>
          <Progress value={Math.max(0, Math.min(100, prog * 100))} />
          <div className="flex justify-between text-[11px] text-muted-foreground tabular-nums">
            {[0, 25, 50, 75, 100].map((b) => (
              <span key={b} className={cn(prog * 100 >= b && b > 0 && "font-medium text-foreground")}>
                {b}%
              </span>
            ))}
          </div>
          <div className="grid gap-3 text-sm sm:grid-cols-4">
            <Stat label="시작 순자산" value={KRW(p.total.start)} />
            <Stat label="순유입 (입금 − 출금)" value={KRW(p.total.netFlow, true)} sub="계좌 간 이체는 합계에서 상쇄" />
            <Stat label="현재 순자산" value={KRW(p.total.now)} />
            <Stat label="기간 수익률 (수정 Dietz)" value={<span className={tone(p.total.returnMd)}>{pct(p.total.returnMd, 2, true)}</span>} sub={p.method} />
          </div>
        </CardContent>
      </Card>

      <Card className="py-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>계좌별 기여</TableHead>
              <TableHead className="text-right">시작</TableHead>
              <TableHead className="text-right">순유입</TableHead>
              <TableHead className="text-right">현재</TableHead>
              <TableHead className="text-right">수익</TableHead>
              <TableHead className="text-right">수익 기여</TableHead>
              <TableHead className="text-right">수정 Dietz</TableHead>
              <TableHead>평가 기준</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {p.byAccount.map((r) => (
              <TableRow key={r.account}>
                <TableCell className="font-medium">{ACCOUNT_LABEL[r.account]}</TableCell>
                <TableCell className="text-right tabular-nums">{KRW(r.start)}</TableCell>
                <TableCell className="text-right tabular-nums">{KRW(r.netFlow, true)}</TableCell>
                <TableCell className="text-right tabular-nums">{KRW(r.now)}</TableCell>
                <TableCell className={cn("text-right tabular-nums", tone(r.profit))}>{KRW(r.profit, true)}</TableCell>
                <TableCell className="text-right tabular-nums">{pct(r.shareOfProfit)}</TableCell>
                <TableCell className={cn("text-right tabular-nums", tone(r.returnMd))}>{pct(r.returnMd, 2, true)}</TableCell>
                <TableCell className="text-[11px] whitespace-normal text-muted-foreground">{v.equity.sources[r.account]}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
      <p className="text-xs text-muted-foreground">
        계좌별로 나눠 보는 이유: 일반-장기(셀트리온 등)와 IRP의 수익은 시장·보유 종목 영향이고, 시스템 실력의 증거는 일반-시스템 계좌만입니다. 목표 달성이 시스템 조건
        충족을 뜻하지 않습니다. 수익 기여는 전체 수익 대비 비율(손실 계좌는 음수)입니다.
      </p>
    </Section>
  );
}

function Stat({ label, value, sub }: { label: string; value: React.ReactNode; sub?: string }) {
  return (
    <div className="space-y-0.5">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="font-medium tabular-nums">{value}</p>
      {sub && <p className="text-[11px] leading-snug text-muted-foreground">{sub}</p>}
    </div>
  );
}

function condValue(c: Condition, x: number | null): string {
  if (x == null) return "—";
  if (c.id === "trades") return `${x}건`;
  if (c.id === "expectancy") return `${KRW(x, true)}/거래`;
  return p1(x);
}

function SystemSection({ v }: { v: GateView }) {
  const s = v.system;
  const g = v.settings.gate.system;
  return (
    <Section
      title="시스템 계좌 조건 (일반-시스템)"
      description={`실전 거래만 (키움 모의투자 ${v.mockExcluded}건 제외). 일부 청산은 매매일지와 같이 각각 1건. 손익은 비용 차감 후, 미국 거래는 설정 환율로 원화 환산.`}
    >
      {s.smallSample && (
        <Notice tone="warn">
          표본 {s.n}건 &lt; {g.minTrades}건 <A /> — 기대값과 승률은 우연의 영향이 큽니다. 아래 범위가 0을 포함하면 실력과 우연을 구분할 수 없습니다.
        </Notice>
      )}
      <Card className="py-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>조건</TableHead>
              <TableHead className="text-right">현재값</TableHead>
              <TableHead>기준</TableHead>
              <TableHead>충족</TableHead>
              <TableHead className="text-right">최근 {g.recentN}건</TableHead>
              <TableHead className="text-right">전체</TableHead>
              <TableHead>근거</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {s.conditions.map((c) => (
              <TableRow key={c.id}>
                <TableCell className="font-medium">{c.label}</TableCell>
                <TableCell className={cn("text-right tabular-nums", c.id === "expectancy" && tone(c.value))}>{condValue(c, c.value)}</TableCell>
                <TableCell className="whitespace-nowrap">
                  {c.threshold} <A />
                </TableCell>
                <TableCell>
                  <Met m={c.met} />
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {c.id === "trades" ? "—" : condValue(c, c.recent)}
                  {c.id !== "trades" && <Trend c={c} />}
                </TableCell>
                <TableCell className="text-right tabular-nums">{condValue(c, c.all)}</TableCell>
                <TableCell className="max-w-[22rem] text-[11px] whitespace-normal text-muted-foreground">{c.note}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted-foreground">게이트 (네 조건 모두):</span>
        {s.allMet ? <Badge className="bg-emerald-600 text-white">충족</Badge> : <Badge variant="outline">미충족</Badge>}
        {v.profit?.progress != null && v.profit.progress >= 1 && s.allMet && (
          <Badge variant="outline" className="border-emerald-500/50 text-emerald-700 dark:text-emerald-400">
            수익 목표 + 시스템 조건 충족: 전업 전환 검토 가능 (표시만)
          </Badge>
        )}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Card>
          <CardContent className="space-y-1.5 py-3 text-sm">
            <p className="font-medium">기대값 (비용 차감 후)</p>
            <p>
              E = <span className={tone(s.expectancy)}>{KRW(s.expectancy, true)}</span>/거래 · R 기준 <span className={tone(s.expectancyR)}>{fmtR(s.expectancyR)}</span>{" "}
              <span className="text-xs text-muted-foreground">(R은 초기 손절이 있는 {s.nR}건)</span>
            </p>
            <p className="text-xs text-muted-foreground">
              부트스트랩 {Math.round(g.ciLevel * 100)}% 범위 (재표본 {g.bootstrapIters.toLocaleString("ko-KR")}회, 고정 시드):{" "}
              {s.boot ? `${KRW(s.boot.lo, true)} ~ ${KRW(s.boot.hi, true)}` : "—"}
            </p>
            <p className="text-xs text-muted-foreground">
              정규 근사 {Math.round(g.ciLevel * 100)}% 신뢰구간: {s.ci ? `${KRW(s.ci.lo, true)} ~ ${KRW(s.ci.hi, true)}` : "—"} (표본이 작으면 둘 다 거칠다)
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="space-y-1.5 py-3 text-sm">
            <p className="font-medium">
              규칙 준수 {s.compliance.ok}/{s.compliance.items}건 ({p1(s.compliance.pct)})
            </p>
            <ul className="space-y-0.5 text-xs">
              {s.compliance.byRule.map((r) => (
                <li key={r.key} className="flex justify-between gap-2">
                  <span className="text-muted-foreground">{r.label}</span>
                  <span className={cn("tabular-nums", r.violations > 0 && "text-red-600 dark:text-red-400")}>위반 {r.violations}건</span>
                </li>
              ))}
            </ul>
            <p className="text-[11px] text-muted-foreground">
              계획 = 매매계획서에서 진입 · 손절 = 진입 시 초기 손절가 · 하향 = 사유 없이 손절가를 내린 기록 · 기록 = 매매일지 복기에서 실수 분류와 과정 점수 4개 입력.
              {s.compliance.brokerUnplanned > 0 && ` 키움 실전 잔고 대조의 '계획 없는 매수' ${s.compliance.brokerUnplanned}건을 위반으로 포함.`}{" "}
              <Link href="/journal?account=general-system" className="underline">
                매매일지
              </Link>
            </p>
          </CardContent>
        </Card>
      </div>
    </Section>
  );
}

function Trend({ c }: { c: Condition }) {
  if (c.recent == null || c.all == null || c.recent === c.all) return null;
  // Higher is better except for the drawdown.
  const better = c.id === "drawdown" ? c.recent < c.all : c.recent > c.all;
  return <span className={cn("ml-1 text-[11px]", better ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400")}>{better ? "▲" : "▼"}</span>;
}

function StageSection({ v }: { v: GateView }) {
  const st = v.stages;
  return (
    <Section title="자본 단계 (일반-시스템)" description="다음 단계 조건(최소 거래 수 + 나머지 세 조건)을 채우면 '증액 검토 가능'으로 표시만 합니다. 단계는 게이트 설정에서 직접 바꿉니다.">
      <Card className="py-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>단계</TableHead>
              <TableHead className="text-right">
                자본 <A />
              </TableHead>
              <TableHead className="text-right">최소 실전 거래</TableHead>
              <TableHead>상태</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {st.stages.map((s) => (
              <TableRow key={s.index} className={cn(s.current && "bg-muted/50")}>
                <TableCell className="font-medium">{s.index + 1}단계</TableCell>
                <TableCell className="text-right tabular-nums">{krwShort(s.capitalKrw)}</TableCell>
                <TableCell className="text-right tabular-nums">{s.minTrades}건</TableCell>
                <TableCell className="text-xs whitespace-normal">
                  {s.current && <Badge variant="secondary">현재 단계</Badge>}
                  {s.index === v.settings.gate.stageIndex + 1 &&
                    (s.nextReady ? (
                      <Badge className="bg-emerald-600 text-white">증액 검토 가능</Badge>
                    ) : (
                      <span className="text-muted-foreground">다음 단계: {s.missing.join(" · ")}</span>
                    ))}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
    </Section>
  );
}

const CONDS: ConditionId[] = ["trades", "expectancy", "drawdown", "compliance"];

function HistorySection({ v }: { v: GateView }) {
  const mark = (m: boolean | null | undefined) => (m === true ? "✓" : m === false ? "✗" : "·");
  const sys = v.snapshots.filter((s) => s.account === "general-system").slice(-5);
  return (
    <Section title="게이트 이력" description="매일 장 마감 후(16:45 KST, /api/cron/gate) 계좌별 순자산과 게이트 상태를 기록합니다. 알림은 오늘 상태를 직전 기록과 비교합니다.">
      <div className="flex flex-wrap items-center gap-3">
        <RecordNowButton />
        <span className="text-xs text-muted-foreground">
          최근 기록된 일반-시스템 순자산: {sys.length ? sys.map((s) => `${s.date.slice(5)} ${krwShort(s.equityKrw)}`).join(" · ") : "없음"}
        </span>
      </div>
      <Card className="py-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>날짜</TableHead>
              {CONDS.map((c) => (
                <TableHead key={c} className="text-center text-xs">
                  {CONDITION_KO[c]}
                </TableHead>
              ))}
              <TableHead className="text-center">전체</TableHead>
              <TableHead className="text-right">목표 진행률</TableHead>
              <TableHead>단계</TableHead>
              <TableHead>버전</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {v.history.length === 0 ? (
              <TableRow>
                <TableCell colSpan={9} className="py-6 text-center text-muted-foreground">
                  아직 기록이 없습니다. 크론이 돌거나 위 버튼을 누르면 쌓입니다.
                </TableCell>
              </TableRow>
            ) : (
              v.history.map((h) => (
                <TableRow key={h.date}>
                  <TableCell className="tabular-nums">{h.date}</TableCell>
                  {CONDS.map((c) => (
                    <TableCell key={c} className="text-center">
                      {mark(h.conditions[c])}
                    </TableCell>
                  ))}
                  <TableCell className="text-center">{h.allMet ? "충족" : "—"}</TableCell>
                  <TableCell className="text-right tabular-nums">{h.progressPct == null ? "—" : `${h.progressPct.toFixed(1)}%`}</TableCell>
                  <TableCell className="text-xs">
                    {h.stageIndex + 1}단계{h.nextStageReady ? " · 증액 검토 가능" : ""}
                  </TableCell>
                  <TableCell className="text-[11px] text-muted-foreground">{h.version}</TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </Card>
    </Section>
  );
}

function FlowsSection({ v }: { v: GateView }) {
  return (
    <Section title="입출금·이체" description="외부에서 들어온 돈(퇴직금 IRP 입금 등)과 나간 돈은 수익에서 뺍니다. 계좌 간 이체는 보낸 계좌 −, 받은 계좌 +, 합계 0. 금액은 원화로 입력합니다.">
      <Card>
        <CardContent className="py-4">
          <CashFlowForm today={v.today} />
        </CardContent>
      </Card>
      {v.flows.length > 0 && (
        <Card className="py-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>날짜</TableHead>
                <TableHead>계좌</TableHead>
                <TableHead>구분</TableHead>
                <TableHead className="text-right">금액</TableHead>
                <TableHead>메모</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {v.flows.map((f) => {
                const sign = f.kind === "withdrawal" ? -1 : 1;
                const before = v.settings.gate.startDate != null && f.date < v.settings.gate.startDate;
                return (
                  <TableRow key={f.id} className={cn(before && "opacity-50")}>
                    <TableCell className="tabular-nums">{f.date}</TableCell>
                    <TableCell>
                      {ACCOUNT_LABEL[f.account]}
                      {f.toAccount && ` → ${ACCOUNT_LABEL[f.toAccount]}`}
                    </TableCell>
                    <TableCell>
                      {CASH_FLOW_KO[f.kind]}
                      {before && <span className="ml-1 text-[11px] text-muted-foreground">(시작일 이전: 미반영)</span>}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{f.kind === "transfer" ? KRW(f.amountKrw) : KRW(sign * f.amountKrw, true)}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{f.memo}</TableCell>
                    <TableCell className="text-right">
                      <DeleteFlowButton id={f.id} text={`${f.date} ${CASH_FLOW_KO[f.kind]}`} />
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
