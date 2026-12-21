import { Suspense } from "react";
import Link from "next/link";
import { AlertTriangle, Info } from "lucide-react";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Section } from "@/components/dashboard/states";
import { AssumptionTag } from "@/components/dashboard/signal-badge";
import { fmtMoney, fmtP, tone } from "@/components/portfolio/fmt";
import { PrivateGate } from "@/components/portfolio/private-gate";
import { ACCOUNT_IDS, ACCOUNT_LABEL, isAccountId } from "@/lib/portfolio-types";
import {
  type Bucket,
  CONCENTRATION_KIND_KO,
  CURRENCY_KO,
  HOLDING_KIND_KO,
  PORTFOLIO_ASSUMED,
  PORTFOLIO_ASSUMPTIONS_VERSION,
  daysBetween,
  lookthroughStale,
} from "@/lib/exposure/rules";
import { type ExposureScope, type ExposureView, loadExposureView } from "@/lib/exposure/state";
import {
  ClearManualButton,
  ExceptionDialog,
  LimitsForm,
  ManualLookThroughDialog,
  RefreshLookThroughButton,
  RemoveExceptionButton,
} from "./exposure-forms";

export const metadata = { title: "통합 노출 · StockDash" };

const V = PORTFOLIO_ASSUMPTIONS_VERSION;

export default function ExposurePage({ searchParams }: PageProps<"/exposure">) {
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        세 계좌(IRP·일반-장기·일반-시스템)를 합친 실질 노출: 직접 보유와 ETF 경유 보유를 합친 종목·섹터·국가·통화 비중, 집중도 한도, 상관, 전체 위험. 「차트로 결정한다」 밖의
        레이어이며 모든 임계값은 가정값({V})입니다. 차트 판정(A–F 유형, 관망 플래그)은 읽기만 하고 바꾸지 않습니다.
      </p>
      <Suspense fallback={<Skeleton className="h-[900px] w-full" />}>
        <PrivateGate path="/exposure">
          <Exposure searchParams={searchParams} />
        </PrivateGate>
      </Suspense>
    </div>
  );
}

async function Exposure({ searchParams }: { searchParams: PageProps<"/exposure">["searchParams"] }) {
  const sp = await searchParams;
  const raw = Array.isArray(sp.acct) ? sp.acct[0] : sp.acct;
  const scope: ExposureScope = isAccountId(raw) ? raw : "all";
  const v = await loadExposureView(scope);
  const r = v.report;
  return (
    <div className="space-y-6">
      <ScopeToggle v={v} />
      {v.notes.map((n) => (
        <Notice key={n} tone="warn">
          {n}
        </Notice>
      ))}
      {r.totalKrw <= 0 ? (
        <Notice tone="info">
          이 범위에 평가금액이 없습니다. 설정에서 계좌 잔고를, <Link href="/irp" className="underline">IRP</Link>에서 상품을, 포트폴리오에서 포지션을 입력하세요.
        </Notice>
      ) : (
        <>
          <Summary v={v} />
          <Concentration v={v} />
          <ExposureTables v={v} />
          <LookThroughSection v={v} />
          <CorrelationSection v={v} />
          <RiskSection v={v} />
          <HoldingsList v={v} />
        </>
      )}
      <Section title="집중도 한도 (가정값)" description={`책 밖의 포트폴리오 규칙입니다. 숫자를 바꾸면 ${V}의 다음 버전으로 봅니다.`}>
        <Card>
          <CardContent className="space-y-4 pt-4">
            <LimitsForm limits={v.settings.portfolio.limits} />
            <Exceptions v={v} />
          </CardContent>
        </Card>
      </Section>
    </div>
  );
}

// ---------------------------------------------------------------- pieces

function Notice({ tone: t, children }: { tone: "warn" | "danger" | "info"; children: React.ReactNode }) {
  const cls =
    t === "danger" ? "border-destructive/40 bg-destructive/5 text-destructive" : t === "warn" ? "border-amber-500/40 bg-amber-500/10" : "border-border bg-muted/40 text-muted-foreground";
  return (
    <p className={cn("flex items-start gap-2 rounded-lg border px-3 py-2 text-sm", cls)}>
      {t === "info" ? <Info className="mt-0.5 size-4 shrink-0" /> : <AlertTriangle className="mt-0.5 size-4 shrink-0" />}
      <span>{children}</span>
    </p>
  );
}

const krw = (n: number | null | undefined, signed = false) => fmtMoney(n, "KRW", { signed });

function ScopeToggle({ v }: { v: ExposureView }) {
  const items: { id: ExposureScope; label: string; value: number }[] = [
    { id: "all", label: "3개 계좌 합산", value: v.all.totalKrw },
    ...ACCOUNT_IDS.map((a) => ({ id: a as ExposureScope, label: ACCOUNT_LABEL[a], value: v.all.byAccount[a] })),
  ];
  return (
    <div className="flex flex-wrap items-center gap-2">
      {items.map((it) => (
        <Link
          key={it.id}
          href={it.id === "all" ? "/exposure" : `/exposure?acct=${it.id}`}
          className={cn(
            "rounded-md border px-3 py-1.5 text-sm transition-colors",
            v.scope === it.id ? "border-foreground bg-foreground text-background" : "hover:bg-muted",
          )}
        >
          {it.label} <span className="tabular-nums opacity-80">{krw(it.value)}</span>
        </Link>
      ))}
      <span className="text-[11px] text-muted-foreground">
        원화 환산 (USD × 설정 환율 {v.fx.toLocaleString()}원) · 기준일 {v.today}
      </span>
    </div>
  );
}

function Stat({ label, value, sub, className }: { label: React.ReactNode; value: React.ReactNode; sub?: React.ReactNode; className?: string }) {
  return (
    <div className={cn("space-y-0.5", className)}>
      <p className="text-[11px] text-muted-foreground">{label}</p>
      <p className="text-lg leading-tight tabular-nums">{value}</p>
      {sub && <p className="text-[11px] text-muted-foreground">{sub}</p>}
    </div>
  );
}

function Summary({ v }: { v: ExposureView }) {
  const r = v.report;
  const rs = Object.fromEntries(r.riskSafe.map((b) => [b.key, b]));
  const foreign = v.fxScen.foreignKrw;
  const over = v.findings.filter((f) => f.status === "over");
  return (
    <Card size="sm">
      <CardContent className="grid gap-4 pt-4 sm:grid-cols-3 lg:grid-cols-6">
        <Stat label="평가금액 합계" value={krw(r.totalKrw)} sub={v.scope === "all" ? "3개 계좌" : ACCOUNT_LABEL[v.scope]} />
        <Stat label="위험자산" value={fmtP(rs.risk?.pct ?? 0)} sub={krw(rs.risk?.valueKrw ?? 0)} />
        <Stat label="안전자산" value={fmtP(rs.safe?.pct ?? 0)} sub={`${krw(rs.safe?.valueKrw ?? 0)}${rs.unknown ? ` · 미분류 ${fmtP(rs.unknown.pct)}` : ""}`} />
        <Stat label="외화 실질 노출" value={fmtP(r.totalKrw > 0 ? (foreign / r.totalKrw) * 100 : 0)} sub={`원/달러 ±${v.fxScen.shockPct}% → ±${krw(v.fxScen.up)}`} />
        <Stat
          label={<>open risk / 예산</>}
          value={v.openRisk.usePct != null ? fmtP(v.openRisk.usePct) : "—"}
          sub={`${krw(v.openRisk.openRiskKrw)} / ${v.openRisk.budgetKrw != null ? krw(v.openRisk.budgetKrw) : "예산 없음"}`}
          className={cn(v.openRisk.usePct != null && v.openRisk.usePct > 100 && "text-destructive")}
        />
        <Stat
          label={<>최악 {PORTFOLIO_ASSUMED.stressDays}거래일 (추정)</>}
          value={<span className={tone(v.stress.lossKrw)}>{krw(v.stress.lossKrw, true)}</span>}
          sub={v.stress.start ? `${v.stress.start} → ${v.stress.end}` : "이력 부족"}
        />
        <p className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground sm:col-span-3 lg:col-span-6">
          <AssumptionTag version={V} />
          집중도: 한도 초과 {over.length}건 · 근접 {v.findings.length - over.length}건 (사용자 예외 {v.findings.filter((f) => f.exception).length}건 포함)
        </p>
      </CardContent>
    </Card>
  );
}

function Concentration({ v }: { v: ExposureView }) {
  const L = v.settings.portfolio.limits;
  return (
    <Section
      title="집중도 경고"
      description={`한도: 단일 종목 ${L.maxStockPct}% · 단일 섹터 ${L.maxSectorPct}% · 단일 외화 ${L.maxForeignCurrencyPct}%${L.maxHomeCurrencyPct < 100 ? ` · 원화 ${L.maxHomeCurrencyPct}%` : ""} · 한도의 ${Math.round(L.nearRatio * 100)}%부터 근접 (가정값, 실질 비중 기준)`}
    >
      {v.findings.length === 0 ? (
        <Notice tone="info">한도 초과·근접 항목이 없습니다.</Notice>
      ) : (
        <Card size="sm">
          <CardContent className="pt-2">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>구분</TableHead>
                  <TableHead>대상</TableHead>
                  <TableHead className="text-right">실질 비중</TableHead>
                  <TableHead className="text-right">한도</TableHead>
                  <TableHead>상태</TableHead>
                  <TableHead>구성</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {v.findings.map((f) => (
                  <TableRow key={`${f.kind}:${f.key}`}>
                    <TableCell className="text-xs text-muted-foreground">{CONCENTRATION_KIND_KO[f.kind]}</TableCell>
                    <TableCell className="font-medium">{f.label}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmtP(f.pct)}</TableCell>
                    <TableCell className="text-right tabular-nums text-muted-foreground">{f.limitPct}%</TableCell>
                    <TableCell>
                      <div className="flex flex-wrap items-center gap-1">
                        <Badge variant={f.status === "over" ? "destructive" : "outline"} className={cn(f.status === "near" && "border-amber-500/60 text-amber-700 dark:text-amber-400")}>
                          <AlertTriangle /> {f.status === "over" ? "한도 초과" : "근접"}
                        </Badge>
                        {f.exception && (
                          <Badge variant="secondary" title={f.exception.note}>
                            사용자 예외
                          </Badge>
                        )}
                      </div>
                      {f.exception && <p className="mt-0.5 max-w-56 text-[11px] text-muted-foreground">{f.exception.note}</p>}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">{f.detail}</TableCell>
                    <TableCell className="text-right">
                      {f.exception ? (
                        <RemoveExceptionButton kind={f.kind} keyId={f.key} label={f.label} />
                      ) : (
                        <ExceptionDialog kind={f.kind} keyId={f.key} label={f.label} />
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </Section>
  );
}

/** One horizontal share bar: direct (solid) + through ETFs (lighter), with a limit tick. */
function ShareBar({ b, total, limit, axis }: { b: Bucket; total: number; limit?: number; axis: number }) {
  // Widths in % of the axis (the largest share or the limit, whichever is larger), not of 100 %.
  const k = 100 / axis;
  const d = total > 0 ? (b.direct / total) * 100 * k : 0;
  const e = total > 0 ? (b.viaEtf / total) * 100 * k : 0;
  return (
    <div className="relative h-2 w-full min-w-20 rounded-sm bg-muted" title={`직접 ${fmtP(d / k)} · ETF 경유 ${fmtP(e / k)}`}>
      <div className="absolute inset-y-0 left-0 rounded-l-sm bg-foreground/70" style={{ width: `${Math.min(100, d)}%` }} />
      <div className="absolute inset-y-0 rounded-r-sm bg-foreground/30" style={{ left: `calc(${Math.min(100, d)}% + 1px)`, width: `${Math.max(0, Math.min(100 - d, e))}%` }} />
      {limit != null && limit < 100 && <div className="absolute -inset-y-0.5 w-px bg-destructive" style={{ left: `${Math.min(100, limit * k)}%` }} title={`한도 ${limit}%`} />}
    </div>
  );
}

function BucketTable({ rows, total, limitFor, max = 12, note }: { rows: Bucket[]; total: number; limitFor?: (b: Bucket) => number | undefined; max?: number; note?: string }) {
  const shown = rows.slice(0, max);
  const lims = rows.map((b) => limitFor?.(b)).filter((x): x is number => x != null && x < 100);
  const axis = Math.min(100, Math.max(1, ...rows.map((b) => b.pct), ...lims) * 1.1);
  const rest = rows.slice(max);
  return (
    <div className="space-y-1">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>항목</TableHead>
            <TableHead className="w-[35%]">
              비중 (직접 ▮ · ETF 경유 ▯, 축 0–{Math.round(axis)}%)
            </TableHead>
            <TableHead className="text-right">비중</TableHead>
            <TableHead className="text-right">금액</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {shown.map((b) => (
            <TableRow key={b.key}>
              <TableCell>
                <span className="font-medium">{b.label}</span>
                <p className="max-w-64 truncate text-[11px] text-muted-foreground" title={b.sources.map((s) => `${s.name}${s.via === "etf" ? "(ETF)" : ""} ${krw(s.valueKrw)}`).join(", ")}>
                  {b.sources
                    .slice(0, 3)
                    .map((s) => `${s.name}${s.via === "etf" ? " 경유" : ""}`)
                    .join(" · ")}
                  {b.sources.length > 3 ? ` 외 ${b.sources.length - 3}` : ""}
                </p>
              </TableCell>
              <TableCell>
                <ShareBar b={b} total={total} limit={limitFor?.(b)} axis={axis} />
              </TableCell>
              <TableCell className="text-right tabular-nums">{fmtP(b.pct)}</TableCell>
              <TableCell className="text-right text-xs tabular-nums">{krw(b.valueKrw)}</TableCell>
            </TableRow>
          ))}
          {rest.length > 0 && (
            <TableRow>
              <TableCell className="text-xs text-muted-foreground" colSpan={2}>
                그 외 {rest.length}개
              </TableCell>
              <TableCell className="text-right text-xs tabular-nums text-muted-foreground">{fmtP(rest.reduce((a, b) => a + b.pct, 0))}</TableCell>
              <TableCell className="text-right text-xs tabular-nums text-muted-foreground">{krw(rest.reduce((a, b) => a + b.valueKrw, 0))}</TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
      {note && <p className="text-[11px] text-muted-foreground">{note}</p>}
    </div>
  );
}

function ExposureTables({ v }: { v: ExposureView }) {
  const r = v.report;
  const L = v.settings.portfolio.limits;
  const unlisted = r.etfUnlisted.reduce((a, x) => a + x.valueKrw, 0);
  return (
    <Section title="실질 노출" description="직접 보유 + ETF 경유(구성종목 비중 × ETF 평가액). 빨간 세로선은 한도(가정값).">
      <div className="grid gap-3 lg:grid-cols-2">
        <Card size="sm">
          <CardHeader>
            <CardTitle>종목</CardTitle>
            <CardDescription>
              ETF 중 구성종목으로 풀리지 않은 금액 {krw(unlisted)} ({fmtP(r.totalKrw > 0 ? (unlisted / r.totalKrw) * 100 : 0)})은 종목 표에서 빠집니다.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <BucketTable rows={r.stocks} total={r.totalKrw} limitFor={() => L.maxStockPct} max={15} />
          </CardContent>
        </Card>
        <Card size="sm">
          <CardHeader>
            <CardTitle>섹터</CardTitle>
            <CardDescription>GICS 수준 분류 (국내 앱 섹터 → GICS 대응은 가정값). 채권·현금·미분류는 한도 대상 아님.</CardDescription>
          </CardHeader>
          <CardContent>
            <BucketTable rows={r.sectors} total={r.totalKrw} limitFor={(b) => (["BOND", "CASH", "UNCLASSIFIED"].includes(b.key) ? undefined : L.maxSectorPct)} />
          </CardContent>
        </Card>
        <Card size="sm">
          <CardHeader>
            <CardTitle>국가</CardTitle>
            <CardDescription>ETF는 네이버 국가별 구성, 현금은 국가 무관</CardDescription>
          </CardHeader>
          <CardContent>
            <BucketTable rows={r.countries} total={r.totalKrw} />
          </CardContent>
        </Card>
        <Card size="sm">
          <CardHeader>
            <CardTitle>통화</CardTitle>
            <CardDescription>실질 통화: 환노출 해외 ETF의 해외 자산은 그 나라 통화, 환헤지((H))는 원화로 봅니다.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <BucketTable rows={r.currencies} total={r.totalKrw} limitFor={(b) => (b.key === "KRW" ? L.maxHomeCurrencyPct : b.key === "UNKNOWN" ? undefined : L.maxForeignCurrencyPct)} />
            <p className="text-[11px] text-muted-foreground">
              거래 통화(계좌에 표시되는 통화): {v.report.tradingCurrencies.map((b) => `${b.label} ${fmtP(b.pct)}`).join(" · ")}
            </p>
          </CardContent>
        </Card>
        <Card size="sm" className="lg:col-span-2">
          <CardHeader>
            <CardTitle>위험자산 vs 안전자산</CardTitle>
            <CardDescription>주식 = 위험, 현금 = 안전, ETF = 네이버 자산 구성(주식·기타 = 위험, 채권·현금 = 안전), IRP 비상장 상품 = 등록한 분류, 미등록 잔고 = 미분류</CardDescription>
          </CardHeader>
          <CardContent>
            <BucketTable rows={r.riskSafe} total={r.totalKrw} />
          </CardContent>
        </Card>
      </div>
    </Section>
  );
}

function LookThroughSection({ v }: { v: ExposureView }) {
  const r = v.report;
  const unlistedBy = new Map(r.etfUnlisted.map((x) => [x.symbol, x]));
  return (
    <Section
      title="ETF 구성종목 투시"
      description={`자동: 네이버 ETF 분석(국내 상장 ETF 상위 10 + 국가·섹터·자산 구성, 하루 1회 갱신). 해외·채권형은 종목 비중이 없어 운용사 PDF에서 상위 10을 수동 입력합니다. 기준일이 ${PORTFOLIO_ASSUMED.lookthroughStaleDays}일보다 오래되면 경고 (가정값).`}
    >
      {v.etfs.length === 0 ? (
        <Notice tone="info">이 범위에 보유 ETF가 없습니다.</Notice>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {v.etfs.map((e) => {
            const lt = e.effective;
            const stale = lt ? lookthroughStale(lt, v.today) : true;
            const age = lt?.asOf ? daysBetween(lt.asOf, v.today) : null;
            const un = unlistedBy.get(e.symbol);
            const initial = (e.stored?.manual?.constituents ?? lt?.constituents ?? []).map((c) => ({
              symbol: c.symbol ? c.symbol.replace(/\.(KS|KQ)$/, "") : "",
              name: c.name,
              weight: c.weightPct == null ? "" : String(c.weightPct),
            }));
            return (
              <Card size="sm" key={e.symbol}>
                <CardHeader>
                  <CardTitle className="flex flex-wrap items-center gap-2">
                    {e.name}
                    <span className="text-xs font-normal text-muted-foreground">{e.symbol}</span>
                    <span className="text-xs font-normal tabular-nums">{krw(e.valueKrw)}</span>
                  </CardTitle>
                  <CardDescription className="flex flex-wrap items-center gap-2">
                    <Badge variant="outline">{lt ? { naver: "네이버 자동", manual: "수동 입력", "naver+manual": "수동 구성종목 + 네이버 구성비" }[lt.source] : "투시 정보 없음"}</Badge>
                    <span className={cn(stale && "font-medium text-amber-700 dark:text-amber-400")}>
                      기준일 {lt?.asOf ?? "—"}
                      {age != null ? ` (${age}일 전)` : ""}
                      {stale ? " · 오래됨/불명: 수동 갱신 권장" : ""}
                    </span>
                    {lt?.hedged && <Badge variant="secondary">환헤지</Badge>}
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-2 text-sm">
                  {lt ? (
                    <>
                      <p className="text-xs text-muted-foreground">
                        자산: 주식 {fmtP(lt.assets.equity)}
                        {lt.assets.bond > 0 ? ` · 채권 ${fmtP(lt.assets.bond)}` : ""}
                        {lt.assets.cash > 0 ? ` · 현금 ${fmtP(lt.assets.cash)}` : ""}
                        {lt.assets.other > 0 ? ` · 기타 ${fmtP(lt.assets.other)}` : ""}
                        {Object.keys(lt.countries).length > 0 && ` | 국가: ${Object.entries(lt.countries).filter(([, w]) => w >= 0.05).map(([k, w]) => `${k} ${fmtP(w)}`).join(" · ")}`}
                      </p>
                      {lt.constituents.length > 0 && (
                        <ol className="grid grid-cols-2 gap-x-4 text-xs">
                          {lt.constituents.map((c) => (
                            <li key={c.key} className="flex justify-between gap-2 border-b border-dashed py-0.5">
                              <span className="truncate">{c.name}</span>
                              <span className="tabular-nums text-muted-foreground">
                                {c.weightPct == null ? "비중 —" : fmtP(c.weightPct, 2)} {c.weightPct != null && <>· {krw((e.valueKrw * c.weightPct) / 100)}</>}
                              </span>
                            </li>
                          ))}
                        </ol>
                      )}
                      {un && (
                        <p className="text-[11px] text-muted-foreground">
                          종목으로 풀리지 않은 금액 {krw(un.valueKrw)}: {un.reason}
                        </p>
                      )}
                      {lt.notes.map((n) => (
                        <p key={n} className="text-[11px] text-muted-foreground">
                          {n}
                        </p>
                      ))}
                    </>
                  ) : (
                    <p className="text-xs text-amber-700 dark:text-amber-400">
                      구성 정보가 없어 국가·섹터·통화가 미분류로 잡힙니다. {/^[0-9A-Z]{6}\.(KS|KQ)$/.test(e.symbol) ? "다시 조회하거나 " : ""}상위 10을 수동 입력하세요.
                    </p>
                  )}
                  {e.stored?.autoError && <p className="text-[11px] text-destructive">최근 자동 조회 실패: {e.stored.autoError}</p>}
                  <div className="flex flex-wrap items-center gap-1 pt-1">
                    <ManualLookThroughDialog
                      symbol={e.symbol}
                      name={e.name}
                      initial={initial}
                      asOf={e.stored?.manual?.asOf ?? v.today}
                      hedged={e.stored?.manual?.hedged ?? null}
                      note={e.stored?.manual?.note ?? ""}
                    />
                    {/^[0-9A-Z]{6}\.(KS|KQ)$/.test(e.symbol) && <RefreshLookThroughButton symbol={e.symbol} />}
                    {e.stored?.manual && <ClearManualButton symbol={e.symbol} name={e.name} />}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
      {v.report.noLookthrough.length > 0 && (
        <Notice tone="warn">투시 정보가 없는 ETF: {v.report.noLookthrough.map((x) => `${x.name} ${krw(x.valueKrw)}`).join(", ")} — 섹터·국가·통화가 미분류로 잡힙니다.</Notice>
      )}
    </Section>
  );
}

/** Diverging cell fill: warm for +ρ, cool for −ρ, neutral at 0. Text stays in the text color. */
function rhoStyle(x: number | null): React.CSSProperties {
  if (x == null) return {};
  const a = Math.min(1, Math.abs(x)) * 0.5;
  return { backgroundColor: x >= 0 ? `rgba(220, 38, 38, ${a})` : `rgba(37, 99, 235, ${a})` };
}

function CorrelationSection({ v }: { v: ExposureView }) {
  const c = v.corr;
  const short = (s: string) => (s.length > 12 ? `${s.slice(0, 11)}…` : s);
  return (
    <Section
      title={`상관행렬 (${PORTFOLIO_ASSUMED.corrDays}일 수익률)`}
      description={`보유 종목·ETF의 일간 수익률 상관. ρ ≥ ${PORTFOLIO_ASSUMED.clusterRho}인 쌍을 이어 묶음으로 표시 (가정값). 같이 움직이는 묶음은 분산 효과가 작습니다.`}
    >
      {c.symbols.length < 2 ? (
        <Notice tone="info">상관을 계산할 종목이 2개 미만입니다.</Notice>
      ) : (
        <Card size="sm">
          <CardContent className="space-y-3 pt-4">
            <div className="overflow-x-auto">
              <table className="text-xs tabular-nums">
                <thead>
                  <tr>
                    <th />
                    {c.names.map((n, j) => (
                      <th key={j} className="max-w-16 px-1 pb-1 text-left align-bottom font-normal break-keep text-muted-foreground" title={n}>
                        {short(n)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {c.matrix.map((row, i) => (
                    <tr key={i}>
                      <th className="pr-2 text-left font-normal whitespace-nowrap text-muted-foreground" title={c.names[i]}>
                        {short(c.names[i])}
                      </th>
                      {row.map((x, j) => (
                        <td
                          key={j}
                          className="h-8 w-14 border border-background text-center"
                          style={i === j ? undefined : rhoStyle(x)}
                          title={`${c.names[i]} × ${c.names[j]}: ${x == null ? "겹치는 날 부족" : x.toFixed(2)} (${c.overlap[i][j]}일)`}
                        >
                          {i === j ? "—" : x == null ? "·" : x.toFixed(2)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="flex items-center gap-2 text-[11px] text-muted-foreground">
              <span className="inline-block h-2.5 w-6 rounded-sm" style={{ backgroundColor: "rgba(37, 99, 235, 0.5)" }} /> −1
              <span className="inline-block h-2.5 w-6 rounded-sm border" /> 0
              <span className="inline-block h-2.5 w-6 rounded-sm" style={{ backgroundColor: "rgba(220, 38, 38, 0.5)" }} /> +1 · 칸에 마우스를 올리면 겹친 거래일 수
            </p>
            {c.clusters.length ? (
              <ul className="space-y-1 text-sm">
                {c.clusters.map((g) => (
                  <li key={g.members.join()} className="rounded-md border px-2 py-1">
                    <span className="font-medium">묶음:</span> {g.names.join(" · ")}{" "}
                    <span className="text-xs text-muted-foreground">
                      최소 ρ {g.minRho.toFixed(2)} · 합계 {krw(g.valueKrw)} ({fmtP(g.pct)})
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-muted-foreground">ρ ≥ {PORTFOLIO_ASSUMED.clusterRho}인 묶음 없음.</p>
            )}
            {c.notes.map((n) => (
              <p key={n} className="text-[11px] text-muted-foreground">
                {n}
              </p>
            ))}
          </CardContent>
        </Card>
      )}
    </Section>
  );
}

function RiskSection({ v }: { v: ExposureView }) {
  const o = v.openRisk;
  const s = v.stress;
  const f = v.fxScen;
  return (
    <Section title="전체 위험" description="손절까지 열린 위험, 과거 최악 구간 적용(추정), 환율 변화. 모두 현재 보유 기준이며 예측이 아닙니다.">
      <div className="grid gap-3 lg:grid-cols-3">
        <Card size="sm">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              open risk vs 위험 예산 <AssumptionTag version={v.budgetVersion ?? undefined} />
            </CardTitle>
            <CardDescription>(진입가 − 손절가) × 수량 합계. 예산 = 계좌·통화별 평가금액 × 최대 open risk % (시장 단계 배수 반영)</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <div className="flex items-baseline justify-between">
              <span className="text-lg tabular-nums">{krw(o.openRiskKrw)}</span>
              <span className="text-xs text-muted-foreground">예산 {o.budgetKrw != null ? krw(o.budgetKrw) : "—"}</span>
            </div>
            {o.usePct != null && <Progress value={Math.min(100, o.usePct)} className={cn(o.usePct > 100 && "[&>div]:bg-destructive", o.usePct > 80 && o.usePct <= 100 && "[&>div]:bg-amber-500")} />}
            <p className="text-xs text-muted-foreground">
              예산 사용 {fmtP(o.usePct)} · 현재가에서 손절까지(갭 제외) {krw(o.toStopKrw)}
            </p>
            {o.noStop.length > 0 && <p className="text-xs text-destructive">손절가 없음(위험 미상): {o.noStop.join(", ")}</p>}
            <Table>
              <TableBody>
                {o.rows.map((r) => (
                  <TableRow key={`${r.account}:${r.symbol}`}>
                    <TableCell className="text-xs">
                      {r.name} <span className="text-muted-foreground">{ACCOUNT_LABEL[r.account]}</span>
                    </TableCell>
                    <TableCell className="text-right text-xs tabular-nums">{krw(r.openRiskKrw)}</TableCell>
                    <TableCell className="text-right text-xs tabular-nums text-muted-foreground">손절까지 {krw(r.toStopKrw)}</TableCell>
                  </TableRow>
                ))}
                {v.budgetRows.map((b) => (
                  <TableRow key={`b:${b.account}:${b.currency}`}>
                    <TableCell className="text-xs text-muted-foreground">
                      예산 {ACCOUNT_LABEL[b.account]} {b.currency} ({b.index})
                    </TableCell>
                    <TableCell className="text-right text-xs tabular-nums text-muted-foreground">{krw(b.budgetKrw)}</TableCell>
                    <TableCell className="text-right text-xs tabular-nums text-muted-foreground">
                      {krw(b.equity)} × {b.maxOpenRiskPct}%
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
        <Card size="sm">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              스트레스: 최근 {PORTFOLIO_ASSUMED.stressYears}년 최악 {PORTFOLIO_ASSUMED.stressDays}거래일 <Badge variant="outline">추정</Badge>
            </CardTitle>
            <CardDescription>현재 보유 금액 × 각 종목·ETF의 그 구간 실제 수익률</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            {s.start ? (
              <>
                <div className="flex items-baseline justify-between">
                  <span className={cn("text-lg tabular-nums", tone(s.lossKrw))}>{krw(s.lossKrw, true)}</span>
                  <span className="text-xs text-muted-foreground">
                    {s.start} → {s.end}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground">
                  계산 대상 {krw(s.coveredKrw)} 기준 {fmtP(s.ret != null ? s.ret * 100 : null, 1, true)} · 전체 대비 {fmtP(v.report.totalKrw > 0 && s.lossKrw != null ? (s.lossKrw / v.report.totalKrw) * 100 : null, 1, true)} · 구간 {s.windows}개 탐색
                </p>
                <Table>
                  <TableBody>
                    {s.contributions.map((c) => (
                      <TableRow key={c.symbol}>
                        <TableCell className="text-xs">{c.name}</TableCell>
                        <TableCell className={cn("text-right text-xs tabular-nums", tone(c.ret))}>{fmtP(c.ret != null ? c.ret * 100 : null, 1, true)}</TableCell>
                        <TableCell className={cn("text-right text-xs tabular-nums", tone(c.lossKrw))}>{krw(c.lossKrw, true)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </>
            ) : (
              <p className="text-xs text-muted-foreground">가격 이력이 있는 보유 종목이 없습니다.</p>
            )}
            {s.notes.map((n) => (
              <p key={n} className="text-[11px] text-muted-foreground">
                {n}
              </p>
            ))}
            {(s.cashKrw > 0 || s.uncoveredKrw > 0) && (
              <p className="text-[11px] text-muted-foreground">
                현금 {krw(s.cashKrw)} (0% 가정) · 계산 제외 {krw(s.uncoveredKrw)}
              </p>
            )}
          </CardContent>
        </Card>
        <Card size="sm">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              통화 노출: 원/달러 ±{f.shockPct}% <AssumptionTag version={V} />
            </CardTitle>
            <CardDescription>실질 외화 노출(환노출 ETF의 해외 자산 포함)의 원화 평가액 변화. 모든 외화가 같은 폭으로 움직인다고 단순화.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <p className="text-xs text-muted-foreground">외화 노출 {krw(f.foreignKrw)}</p>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>통화</TableHead>
                  <TableHead className="text-right">노출</TableHead>
                  <TableHead className="text-right">원화 약세 +{f.shockPct}%</TableHead>
                  <TableHead className="text-right">원화 강세 −{f.shockPct}%</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {f.byCurrency.map((c) => (
                  <TableRow key={c.ccy}>
                    <TableCell className="text-xs">{CURRENCY_KO[c.ccy] ?? c.ccy}</TableCell>
                    <TableCell className="text-right text-xs tabular-nums">{krw(c.valueKrw)}</TableCell>
                    <TableCell className={cn("text-right text-xs tabular-nums", tone(c.up))}>{krw(c.up, true)}</TableCell>
                    <TableCell className={cn("text-right text-xs tabular-nums", tone(c.down))}>{krw(c.down, true)}</TableCell>
                  </TableRow>
                ))}
                <TableRow>
                  <TableCell className="text-xs font-medium">합계</TableCell>
                  <TableCell className="text-right text-xs tabular-nums">{krw(f.foreignKrw)}</TableCell>
                  <TableCell className={cn("text-right text-xs tabular-nums", tone(f.up))}>{krw(f.up, true)}</TableCell>
                  <TableCell className={cn("text-right text-xs tabular-nums", tone(f.down))}>{krw(f.down, true)}</TableCell>
                </TableRow>
              </TableBody>
            </Table>
            {f.foreignKrw === 0 && <p className="text-xs text-muted-foreground">외화 실질 노출이 없습니다.</p>}
          </CardContent>
        </Card>
      </div>
    </Section>
  );
}

function HoldingsList({ v }: { v: ExposureView }) {
  return (
    <details className="rounded-lg border px-3 py-2">
      <summary className="cursor-pointer text-sm font-medium">계산에 쓴 보유 내역 ({v.report.holdings.length}건)</summary>
      <Table className="mt-2">
        <TableHeader>
          <TableRow>
            <TableHead>계좌</TableHead>
            <TableHead>항목</TableHead>
            <TableHead>종류</TableHead>
            <TableHead>통화</TableHead>
            <TableHead className="text-right">원화 평가액</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {v.report.holdings.map((h) => (
            <TableRow key={h.id}>
              <TableCell className="text-xs">{ACCOUNT_LABEL[h.account]}</TableCell>
              <TableCell className="text-xs">
                {h.name} {h.symbol && <span className="text-muted-foreground">{h.symbol}</span>}
              </TableCell>
              <TableCell className="text-xs">{HOLDING_KIND_KO[h.kind]}</TableCell>
              <TableCell className="text-xs">{h.currency}</TableCell>
              <TableCell className="text-right text-xs tabular-nums">{krw(h.valueKrw)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <p className="pt-1 text-[11px] text-muted-foreground">
        미등록 잔고 = 설정의 계좌 평가금액 − 현금 − 등록 포지션 평가액. 종목을 알 수 없어 미분류로 잡힙니다.
      </p>
    </details>
  );
}

function Exceptions({ v }: { v: ExposureView }) {
  const ex = v.settings.portfolio.exceptions;
  return (
    <div className="space-y-1.5">
      <p className="text-sm font-medium">사용자 예외 ({ex.length})</p>
      {ex.length === 0 ? (
        <p className="text-xs text-muted-foreground">없음. 위 경고 표의 &ldquo;예외로 표시&rdquo;로 추가합니다. 예외는 숨기지 않고 표시만 바꿉니다.</p>
      ) : (
        <ul className="space-y-1 text-sm">
          {ex.map((e) => (
            <li key={`${e.kind}:${e.key}`} className="flex flex-wrap items-center gap-2">
              <Badge variant="secondary">{CONCENTRATION_KIND_KO[e.kind]}</Badge>
              <span className="font-medium">{e.label}</span>
              <span className="text-xs text-muted-foreground">
                {e.note} · {e.createdAt}
              </span>
              <RemoveExceptionButton kind={e.kind} keyId={e.key} label={e.label} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
