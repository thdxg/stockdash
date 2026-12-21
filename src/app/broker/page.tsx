import { Suspense } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, ShieldOff } from "lucide-react";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Section } from "@/components/dashboard/states";
import { Assumption } from "@/components/portfolio/assumption";
import { fmtMoney, fmtPx, fmtQty } from "@/components/portfolio/fmt";
import { PrivateGate } from "@/components/portfolio/private-gate";
import { BROKER_ALERT_KO, type BrokerAlert } from "@/lib/alerts/broker-alerts";
import { BROKER_ASSUMED, BROKER_ASSUMPTIONS_VERSION, RECONCILE_KO, SYNC_KIND_KO, krCode, type SyncKind } from "@/lib/broker/rules";
import { krSnapshotFor } from "@/lib/broker/store";
import { type BrokerView, loadBrokerView } from "@/lib/broker/view";
import { BROKER_MODE_LABEL, type BrokerMode } from "@/lib/portfolio-types";
import { CleanupMockButton, CopyButton, RequestSyncButton } from "./broker-controls";

export const metadata = { title: "키움 연동 · StockDash" };

const V = BROKER_ASSUMPTIONS_VERSION;
const OUTSIDE = `책 밖 연동 레이어의 가정값(${V})입니다. 검증된 값이 아닙니다.`;
const A = () => <Assumption title={OUTSIDE} />;

const fmtTime = (d: Date | null | undefined) =>
  d
    ? new Date(d).toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "Asia/Seoul" })
    : "—";

export default function BrokerPage() {
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        일반-시스템 계좌의 키움 REST 동기화 상태. 잔고·예수금·당일 체결은 고정 IP 서버의 워커가 읽어 DB에 반영하고, 이 화면은 그 결과만 봅니다 (웹앱에는 키움 키가 없습니다).
        주문은 자동으로 실행하지 않습니다: 주문 초안을 복사해 직접 입력하세요. 연동 규칙은 「차트로 결정한다」 밖의 레이어이며 임계값은 가정값({V})입니다.
      </p>
      <Suspense fallback={<Skeleton className="h-[900px] w-full" />}>
        <PrivateGate path="/broker">
          <Broker />
        </PrivateGate>
      </Suspense>
    </div>
  );
}

function ModeBadge({ mode }: { mode: BrokerMode | null }) {
  if (!mode) return <Badge variant="outline">모드 미확인</Badge>;
  return (
    <Badge className={cn(mode === "real" ? "bg-destructive text-white" : "bg-sky-600 text-white")}>
      {mode === "real" ? "실전" : "모의투자"}
    </Badge>
  );
}

const HEALTH: Record<BrokerView["health"]["status"], { label: string; cls: string }> = {
  ok: { label: "정상", cls: "border-emerald-500/40 bg-emerald-500/5" },
  failing: { label: "마지막 실행 실패", cls: "border-amber-500/50 bg-amber-500/5" },
  stale: { label: "동기화 멈춤", cls: "border-destructive/50 bg-destructive/5" },
  never: { label: "기록 없음", cls: "border-border" },
};

async function Broker() {
  const v = await loadBrokerView();
  const { state, health } = v;
  const kr = krSnapshotFor(state);
  const snapMode = state.snapshot?.mode ?? null;
  const h = HEALTH[health.status];
  const appQty = new Map<string, number>();
  for (const p of v.positions) appQty.set(krCode(p.symbol), (appQty.get(krCode(p.symbol)) ?? 0) + p.qty);
  const codes = [...new Set([...(kr?.holdings.map((x) => x.code) ?? []), ...appQty.keys()])];

  return (
    <div className="space-y-5">
      <Section title="동기화 상태" description={`장중 ${state.intervalMin ?? BROKER_ASSUMED.intervalMin}분 간격 + 장 마감 후 15:45·18:15 (KST). 장중 ${BROKER_ASSUMED.staleIntradayMin}분, 마감 동기화 후 ${BROKER_ASSUMED.closeGraceMin}분, 워커 신호 ${BROKER_ASSUMED.heartbeatStaleMin}분이 지나면 멈춤으로 봅니다.`}>
        <div className="grid gap-3 lg:grid-cols-3">
          <Card className={cn("lg:col-span-2", h.cls)}>
            <CardHeader className="pb-2">
              <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                <ModeBadge mode={state.mode} />
                {health.status === "ok" ? <CheckCircle2 className="size-4 text-emerald-600" /> : <AlertTriangle className="size-4 text-destructive" />}
                {h.label}
                <A />
              </CardTitle>
              <CardDescription>
                계좌 {state.accountMasked || "—"} · 워커 {state.workerHost || "—"} · {V}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-4">
                <Fact k="마지막 동기화" v={fmtTime(state.lastRunAt)} />
                <Fact k="마지막 성공" v={fmtTime(state.lastOkAt)} />
                <Fact k="워커 신호" v={fmtTime(state.heartbeatAt)} />
                <Fact k="성공 기준 시각" v={fmtTime(health.expectedBy)} />
              </dl>
              {health.reasons.length > 0 && (
                <ul className="space-y-0.5 text-xs text-muted-foreground">
                  {health.reasons.map((r) => (
                    <li key={r}>· {r}</li>
                  ))}
                </ul>
              )}
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <RequestSyncButton />
                {state.syncRequestedAt && (!state.lastRunAt || state.syncRequestedAt > state.lastRunAt) && (
                  <span className="text-xs text-muted-foreground">요청됨 {fmtTime(state.syncRequestedAt)}: 워커가 30초 안에 실행합니다.</span>
                )}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-base">
                <ShieldOff className="size-4" /> 주문 실행
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              <p>
                {state.orderExecutionEnabled ? (
                  <span className="font-medium text-destructive">워커 설정 ORDER_EXECUTION_ENABLED=true</span>
                ) : (
                  <span className="font-medium">꺼짐 (ORDER_EXECUTION_ENABLED=false)</span>
                )}
              </p>
              <p className="text-xs text-muted-foreground">
                주문 API 코드는 워커에 있지만 동기화는 주문을 보내지 않습니다. 이번 단계에서는 켜지 않습니다. 주문은 아래 초안을 복사해 HTS/MTS에서 직접 넣습니다.
              </p>
              <p className="text-xs text-muted-foreground">
                미국 주식: {state.snapshot?.us.message ?? "동기화 기록 없음"}
              </p>
            </CardContent>
          </Card>
        </div>
      </Section>

      <Section title="알림 이벤트" description="알림 단계에서 보낼 이벤트 (src/lib/alerts: 동기화 멈춤·실패, 잔고 대조).">
        <AlertList alerts={v.alerts} />
      </Section>

      <Section
        title="잔고 대조 (일반-시스템 · 원화)"
        description={`키움 잔고 vs 앱 포지션${snapMode ? ` · ${BROKER_MODE_LABEL[snapMode]} 기준 ${fmtTime(kr ? new Date(kr.asOf) : null)}` : ""}. ${snapMode === "mock" ? "모의 동기화로 생긴 포지션만 대조합니다." : "수기 입력 포지션도 대조합니다."}`}
      >
        {!kr ? (
          <Card>
            <CardContent className="py-6 text-center text-sm text-muted-foreground">아직 키움 잔고를 받지 못했습니다. 워커를 실행하세요 (worker/README.md).</CardContent>
          </Card>
        ) : (
          <div className="space-y-3">
            <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-5">
              <Fact k="추정예탁자산" v={fmtMoney(kr.equity, "KRW")} />
              <Fact k="예수금" v={fmtMoney(kr.cash.deposit, "KRW")} />
              <Fact k="D+2 추정예수금" v={fmtMoney(kr.cash.d2, "KRW")} />
              <Fact k="주문가능금액" v={fmtMoney(kr.cash.orderable, "KRW")} />
              <Fact k="앱 반영 (설정)" v={`${fmtMoney(v.settings.accounts["general-system"].balances.KRW.equity, "KRW")} / 현금 ${fmtMoney(v.settings.accounts["general-system"].balances.KRW.cash, "KRW")}`} />
            </dl>
            <Card>
              <CardContent className="px-0 py-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>종목</TableHead>
                      <TableHead className="text-right">키움 수량</TableHead>
                      <TableHead className="text-right">앱 수량</TableHead>
                      <TableHead className="text-right">키움 매입가</TableHead>
                      <TableHead className="text-right">현재가</TableHead>
                      <TableHead>앱 손절가 · 계획</TableHead>
                      <TableHead>대조</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {codes.map((c) => {
                      const bh = kr.holdings.find((x) => x.code === c);
                      const ps = v.positions.filter((p) => krCode(p.symbol) === c);
                      const iss = v.issues.filter((i) => i.code === c);
                      return (
                        <TableRow key={c}>
                          <TableCell>
                            <span className="font-medium">{bh?.name || ps[0]?.name || c}</span> <span className="text-xs text-muted-foreground">{c}</span>
                          </TableCell>
                          <TableCell className="text-right tabular-nums">{bh ? fmtQty(bh.qty) : "—"}</TableCell>
                          <TableCell className="text-right tabular-nums">{appQty.has(c) ? fmtQty(appQty.get(c)) : "—"}</TableCell>
                          <TableCell className="text-right tabular-nums">{fmtPx(bh?.avgPrice, "KRW")}</TableCell>
                          <TableCell className="text-right tabular-nums">{fmtPx(bh?.lastPrice, "KRW")}</TableCell>
                          <TableCell className="text-xs">
                            {ps.length
                              ? ps.map((p) => (
                                  <span key={p.id} className="block">
                                    {p.stop != null ? fmtPx(p.stop, "KRW") : <span className="text-destructive">손절가 없음</span>} · {p.planId ? <Link className="underline" href={`/plans/${p.planId}`}>계획서</Link> : <span className="text-amber-700 dark:text-amber-400">계획 없음</span>}
                                  </span>
                                ))
                              : "—"}
                          </TableCell>
                          <TableCell className="text-xs">
                            {iss.length ? (
                              iss.map((i) => (
                                <Badge key={i.kind} variant={i.severity === "high" ? "destructive" : "outline"} className="mr-1">
                                  {RECONCILE_KO[i.kind]}
                                </Badge>
                              ))
                            ) : (
                              <span className="text-muted-foreground">일치</span>
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                    {!codes.length && (
                      <TableRow>
                        <TableCell colSpan={7} className="text-center text-sm text-muted-foreground">
                          보유 종목 없음
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </div>
        )}
      </Section>

      <Section title="주문 초안" description="실행 대기 계획서(일반-시스템)마다: 위험 예산·계좌 한도 검사를 모두 통과해야 초안이 만들어집니다. 복사해서 직접 주문하세요. 워커는 주문을 보내지 않습니다.">
        {v.budgetError && <p className="text-xs text-destructive">위험 예산을 불러오지 못했습니다: {v.budgetError}</p>}
        {!v.drafts.length ? (
          <Card>
            <CardContent className="py-6 text-center text-sm text-muted-foreground">
              실행 대기 계획서가 없습니다. <Link href="/plans" className="underline">매매계획</Link>에서 계획서를 실행 대기로 만드세요.
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {v.drafts.map((d) =>
              d.ok ? (
                <Card key={d.draft.planId} className="border-emerald-500/40">
                  <CardHeader className="pb-2">
                    <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                      {d.draft.name} <span className="text-xs font-normal text-muted-foreground">{d.draft.code}</span>
                      <Badge variant="outline">매수 {fmtQty(d.draft.qty)}주</Badge>
                    </CardTitle>
                    <CardDescription>
                      지정가 {fmtPx(d.draft.limitPrice, "KRW")} · 금액 {fmtMoney(d.draft.amount, "KRW")} · 1R {fmtMoney(d.draft.plannedLoss, "KRW")} ({d.draft.accountRiskPct.toFixed(2)}%) · 비중 {d.draft.weightPct.toFixed(1)}%
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-2 text-sm">
                    <p className="text-xs">
                      <span className="font-medium">손절 예약</span> <A />: {d.draft.stop.text}
                    </p>
                    <pre className="max-h-48 overflow-auto rounded bg-muted p-2 text-[11px] whitespace-pre-wrap">{d.draft.text}</pre>
                    <ul className="text-xs text-muted-foreground">
                      {d.draft.checks.map((c) => (
                        <li key={c}>✓ {c}</li>
                      ))}
                    </ul>
                    <div className="flex flex-wrap gap-2">
                      <CopyButton text={d.draft.text} label="초안 복사" />
                      <CopyButton text={JSON.stringify(d.draft.payloads, null, 2)} label="kt10000·스톱지정가 본문 복사" />
                      <Link href={`/plans/${d.draft.planId}`} className="text-xs underline">
                        계획서
                      </Link>
                    </div>
                  </CardContent>
                </Card>
              ) : (
                <Card key={d.planId} className="border-amber-500/50">
                  <CardHeader className="pb-2">
                    <CardTitle className="text-base">
                      {d.name || d.symbol} <span className="text-xs font-normal text-muted-foreground">초안 없음</span>
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-1 text-xs">
                    {d.reasons.map((r) => (
                      <p key={r}>· {r}</p>
                    ))}
                    <Link href={`/plans/${d.planId}`} className="underline">
                      계획서 열기
                    </Link>
                  </CardContent>
                </Card>
              ),
            )}
          </div>
        )}
      </Section>

      <Section title="체결 반영 내역" description="주문별 누적 체결 중 앱에 반영한 부분. 비용은 체결 데이터 기준, 없으면 설정값 추정(추정 표시). 매도 체결은 매매일지에 기록되고 사유·복기는 비어 있습니다.">
        <Card>
          <CardContent className="px-0 py-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>일자 · 주문</TableHead>
                  <TableHead>종목</TableHead>
                  <TableHead>구분</TableHead>
                  <TableHead className="text-right">체결 / 반영</TableHead>
                  <TableHead className="text-right">평균가</TableHead>
                  <TableHead className="text-right">비용</TableHead>
                  <TableHead>결과</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {v.orders.map((o) => (
                  <TableRow key={`${o.mode}:${o.tradeDate}:${o.orderNo}`}>
                    <TableCell className="text-xs">
                      {o.tradeDate} · {o.orderNo} {o.mode === "mock" && <Badge variant="outline">모의</Badge>}
                    </TableCell>
                    <TableCell>{o.name || o.code}</TableCell>
                    <TableCell>{o.side === "buy" ? <span className="text-up">매수</span> : <span className="text-down">매도</span>}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {fmtQty(o.filledQty)} / {fmtQty(o.appliedQty)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{fmtPx(o.avgPrice, "KRW")}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {fmtMoney(o.appliedFees, "KRW")} {o.feeBasis === "추정" && <Badge variant="outline">추정</Badge>}
                    </TableCell>
                    <TableCell className="max-w-[320px] text-xs">
                      {o.side === "sell" ? (
                        <Link href="/journal?account=general-system" className="underline">
                          일지 {o.tradeIds.length}건
                        </Link>
                      ) : o.planId ? (
                        <Link href={`/plans/${o.planId}`} className="underline">
                          계획서 → 포지션
                        </Link>
                      ) : (
                        <Link href="/portfolio" className="underline">
                          포지션
                        </Link>
                      )}
                      {o.notes.filter((n) => !n.includes("반영, 비용")).map((n) => (
                        <span key={n} className="block text-muted-foreground">
                          {n}
                        </span>
                      ))}
                    </TableCell>
                  </TableRow>
                ))}
                {!v.orders.length && (
                  <TableRow>
                    <TableCell colSpan={7} className="text-center text-sm text-muted-foreground">
                      반영한 체결이 없습니다.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </Section>

      <Section title="실패 내역" description="최근 실패한 동기화. 단계별 오류와 소요 시간.">
        {!v.failures.length ? (
          <p className="text-xs text-muted-foreground">실패 기록 없음.</p>
        ) : (
          <ul className="space-y-2">
            {v.failures.map((r) => (
              <li key={r.id} className="rounded-lg border border-destructive/40 bg-destructive/5 p-2 text-xs">
                <p className="font-medium">
                  {fmtTime(r.startedAt)} · {r.kind === "check" ? "점검" : SYNC_KIND_KO[r.kind as SyncKind]} · {BROKER_MODE_LABEL[r.mode]}
                </p>
                <p className="text-destructive">{r.error}</p>
                <p className="text-muted-foreground">{r.steps.map((s) => `${s.ok ? "✓" : "✗"} ${s.step} ${s.ms}ms`).join(" → ")}</p>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="최근 실행" description="동기화 실행 기록 (최근 20건).">
        <Card>
          <CardContent className="px-0 py-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>시작</TableHead>
                  <TableHead>종류</TableHead>
                  <TableHead>모드</TableHead>
                  <TableHead>결과</TableHead>
                  <TableHead>내용</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {v.runs.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="text-xs">{fmtTime(r.startedAt)}</TableCell>
                    <TableCell className="text-xs">{r.kind === "check" ? "점검" : SYNC_KIND_KO[r.kind as SyncKind]}</TableCell>
                    <TableCell className="text-xs">{BROKER_MODE_LABEL[r.mode]}</TableCell>
                    <TableCell className="text-xs">{r.ok == null ? "진행 중" : r.ok ? "성공" : <span className="text-destructive">실패</span>}</TableCell>
                    <TableCell className="max-w-[480px] text-xs text-muted-foreground">
                      {r.ok === false ? r.error : r.steps.filter((s) => s.detail).map((s) => s.detail).slice(-2).join(" · ")}
                    </TableCell>
                  </TableRow>
                ))}
                {!v.runs.length && (
                  <TableRow>
                    <TableCell colSpan={5} className="text-center text-sm text-muted-foreground">
                      실행 기록 없음
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </Section>

      <Section title="모의 데이터" description="모의투자 동기화가 만든 포지션·일지 (실전 전환 전에 정리해야 실전 동기화가 시작됩니다).">
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span>
            주문 {v.mock.orders} · 포지션 {v.mock.positions} · 일지 {v.mock.trades}
          </span>
          {v.mock.orders + v.mock.positions + v.mock.trades > 0 && <CleanupMockButton positions={v.mock.positions} trades={v.mock.trades} />}
        </div>
      </Section>
    </div>
  );
}

function Fact({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{k}</dt>
      <dd className="tabular-nums">{v}</dd>
    </div>
  );
}

const TONE: Record<BrokerAlert["severity"], string> = {
  high: "border-destructive/50 bg-destructive/5",
  medium: "border-amber-500/50 bg-amber-500/5",
  low: "border-border",
};

function AlertList({ alerts }: { alerts: BrokerAlert[] }) {
  if (!alerts.length) return <p className="text-xs text-muted-foreground">이벤트 없음: 동기화 정상, 잔고 대조 일치.</p>;
  return (
    <ul className="grid gap-2 md:grid-cols-2">
      {alerts.map((a) => (
        <li key={a.key} className={cn("rounded-lg border p-2 text-xs", TONE[a.severity])}>
          <p className="font-medium">
            <span className="text-muted-foreground">[{BROKER_ALERT_KO[a.kind]}]</span> {a.title}
          </p>
          <ul className="mt-0.5 text-muted-foreground">
            {a.details.map((d) => (
              <li key={d}>· {d}</li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}
