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
import { Assumption } from "@/components/portfolio/assumption";
import { fmtMoney, fmtP, fmtPx, fmtQty, fmtR, tone } from "@/components/portfolio/fmt";
import { PositionCalculator } from "@/components/portfolio/position-calculator";
import { PrivateGate } from "@/components/portfolio/private-gate";
import { getSettings, hasSettings, listPositions, listWatch } from "@/lib/portfolio-store";
import { getQuote, getQuotes } from "@/lib/portfolio-market";
import { loadExposureView } from "@/lib/exposure/state";
import { type AccountSummary, type PositionView, summarize, viewPosition } from "@/lib/portfolio-view";
import {
  ACCOUNT_IDS,
  ACCOUNT_LABEL,
  type AccountId,
  DEFAULT_ACCOUNT,
  MARKET_CURRENCY,
  type Settings,
  accountSupports,
  balanceOf,
  isAccountId,
  marketOf,
  netWorthKrw,
  normalizeSymbol,
} from "@/lib/portfolio-types";
import { irpLiveValue } from "@/lib/irp/state";
import { fmtDateTime } from "@/lib/format";
import { AddPositionDialog, CloseDialog, DeletePositionButton, StopDialog } from "./position-dialogs";
import { WatchlistPanel, type WatchRow } from "./watchlist-panel";
import { HoldingEvents } from "./holding-events";
import { RiskBudgetPanel, type BudgetAccountRow } from "@/components/portfolio/risk-budget-panel";
import { getRiskBudgetContext } from "@/lib/risk-budget/state";
import { loadBudgetBundle } from "@/lib/risk-budget/account";
import type { BudgetBundle } from "@/lib/risk-budget/bundle";
import { type HoldingEval, evaluateHoldings } from "@/lib/holdings";
import { holdingAlerts } from "@/lib/alerts/holding-alerts";
import { today } from "@/lib/portfolio-store";
import { ExitPanel, ExitStatusBadge, HoldCardPanel } from "@/components/portfolio/holding-panels";
import { HoldingAlertList } from "@/components/portfolio/holding-alert-list";
import { ExitPlanDialog, HoldCardDialog } from "@/components/portfolio/holding-dialogs";

export const metadata = { title: "포트폴리오 · StockDash" };

export default function PortfolioPage({ searchParams }: PageProps<"/portfolio">) {
  return (
    <Suspense fallback={<PortfolioSkeleton />}>
      <PrivateGate path="/portfolio">
        <Portfolio searchParams={searchParams} />
      </PrivateGate>
    </Suspense>
  );
}

async function Portfolio({ searchParams }: { searchParams: PageProps<"/portfolio">["searchParams"] }) {
  const sp = await searchParams;
  const calcRaw = Array.isArray(sp.calc) ? sp.calc[0] : sp.calc;
  const calcSymbol = calcRaw ? normalizeSymbol(calcRaw) : null;
  const acctRaw = Array.isArray(sp.acct) ? sp.acct[0] : sp.acct;
  const calcAccount: AccountId = isAccountId(acctRaw) ? acctRaw : DEFAULT_ACCOUNT;
  const [settings, saved, positions, watch, irpLive, budgetCtx] = await Promise.all([
    getSettings(),
    hasSettings(),
    listPositions("open"),
    listWatch(),
    irpLiveValue().catch(() => null),
    getRiskBudgetContext(),
  ]);
  const needBudget = !!calcSymbol || positions.some((p) => p.holdCard);
  const budget = needBudget ? await loadBudgetBundle(budgetCtx).catch(() => null) : null;
  const d = today();
  const [quotes, calcQuote, evals] = await Promise.all([
    getQuotes([...positions.map((p) => p.symbol), ...watch.map((w) => w.symbol)]),
    calcSymbol ? getQuote(calcSymbol) : Promise.resolve(null),
    evaluateHoldings(positions, settings, budget, d),
  ]);
  const evalById = new Map(evals.map((e) => [e.position.id, e]));
  const alerts = holdingAlerts(evals, d);
  // Hold cards: every 일반-장기 position (a card is expected there) plus any other position that has one.
  const holdEvals = evals.filter((e) => e.position.accountId === "general-long" || e.position.holdCard);
  const rows = positions.map((p) => viewPosition(p, quotes.get(p.symbol), settings));
  // One card per account and currency that has a balance or a position.
  const accounts = ACCOUNT_IDS.flatMap((id) =>
    (["kr", "us"] as const)
      .filter((m) => accountSupports(id, m))
      .map((m) => summarize(id, m, MARKET_CURRENCY[m], rows, settings))
      // IRP is valued on /irp (holdings × price); show its trade card only when it holds trade positions.
      .filter((a) => (a.account === "irp" ? a.positions > 0 : a.equity > 0 || a.cash > 0 || a.positions > 0)),
  );
  const worth = netWorthKrw(settings, irpLive);
  // Risk budget rows: the general accounts (IRP is handled on /irp). 일반-시스템 is always listed.
  const budgetRows: BudgetAccountRow[] = (["general-system", "general-long"] as const).flatMap((id) =>
    (["kr", "us"] as const).flatMap((m) => {
      const a = accounts.find((x) => x.account === id && x.market === m);
      if (!a && id !== "general-system") return [];
      const s = a ?? summarize(id, m, MARKET_CURRENCY[m], rows, settings);
      return [
        {
          account: id,
          market: m,
          currency: s.currency,
          equity: s.equity,
          invested: s.invested,
          openRisk: s.openRisk,
          unknownRisk: s.unknownRisk,
          rules: settings.accounts[id].rules,
        },
      ];
    }),
  );
  const watchRows: WatchRow[] = watch.map((w) => {
    const q = quotes.get(w.symbol);
    return {
      ...w,
      price: q?.price ?? null,
      changePct: q?.prevClose ? ((q.price - q.prevClose) / q.prevClose) * 100 : null,
      currency: q?.currency ?? MARKET_CURRENCY[w.market],
      quoteName: q?.name ?? "",
    };
  });
  const newest = Math.max(0, ...[...quotes.values()].map((q) => q.marketTime));

  return (
    <div className="space-y-4 sm:space-y-5">
      <p className="text-xs text-muted-foreground sm:text-sm">
        보유 {positions.length}종목 · 시세 {newest ? fmtDateTime(newest) : "—"} 기준 (한국 네이버 증권 · 미국 Yahoo Finance, 지연) · 롱(매수) 포지션 기준
      </p>

      {!saved && (
        <p className="flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
          <Info className="size-4 shrink-0" />
          계좌 평가금액이 설정되지 않아 위험 비율을 계산할 수 없습니다.
          <Link href="/settings" className="underline">
            설정하기
          </Link>
        </p>
      )}

      <Suspense fallback={<Skeleton className="h-16 w-full" />}>
        <ExposureTeaser />
      </Suspense>

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        <NetWorthCard worth={worth} settings={settings} irpLive={irpLive} />
        {accounts.map((a) => (
          <AccountCard key={`${a.account}-${a.market}`} a={a} />
        ))}
        <TotalCard accounts={accounts} settings={settings} />
      </div>

      <Section
        title="위험 예산 (계좌별)"
        description="시장 단계(지수별)·변동성·매크로 맥락 플래그 → 최대 총노출, 거래당 위험 배수, 열린 위험 한도. 책 밖 레이어이며 차트 판정은 바꾸지 않습니다."
      >
        <RiskBudgetPanel ctx={budgetCtx} rows={budgetRows} />
      </Section>

      <Section title="보유 포지션" description="R = (현재가 − 진입가) ÷ (진입가 − 최초 손절가). 열린 위험 = (진입가 − 현재 손절가) × 수량.">
        <div className="flex justify-end">
          <AddPositionDialog />
        </div>
        {rows.length === 0 ? (
          <Card>
            <CardContent className="py-6 text-center text-sm text-muted-foreground">
              보유 포지션이 없습니다. <Link href="/plans" className="underline">매매계획</Link>을 세운 뒤 &lsquo;포지션으로 전환&rsquo;하세요.
            </CardContent>
          </Card>
        ) : (
          <PositionsTable rows={rows} evals={evalById} />
        )}
        <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
          손절가는 손실 상한이 아닙니다. 갭 하락·하한가(한국 ±30%)·거래정지·미체결이면 손절가보다 훨씬 낮게 체결될 수 있습니다. 판정은 종가 기준이며
          실제 체결은 더 불리할 수 있습니다.
        </p>
      </Section>

      {positions.length > 0 && (
        <Section
          title="청산 기준 (포지션별)"
          description="초기 손절 · 추적 방식 · 무효화 · 목표 · 시간 기준 재검토를 확정 종가로 점검합니다 (제27장). 상태는 유지 / 재검토 / 청산 기준 도달이며 매도 신호가 아니고, 자동 주문은 없습니다."
        >
          <HoldingAlertList alerts={alerts} />
          <div className="grid gap-3 xl:grid-cols-2">
            {evals.map((ev) => (
              <ExitPanel key={ev.position.id} ev={ev} />
            ))}
          </div>
        </Section>
      )}

      {holdEvals.length > 0 && (
        <Section
          title="보유 판단 카드"
          description="일반-장기 등 장기 보유 종목: 내 판단(보유 이유·다시 판단할 기준·점검 주기)과 차트 관찰 사실을 나눠 봅니다. 책 밖 레이어이며 차트 판정은 바꾸지 않습니다."
        >
          <div className="space-y-3">
            {holdEvals.map((ev) => (
              <HoldCardPanel key={ev.position.id} ev={ev} />
            ))}
          </div>
        </Section>
      )}

      <Section
        title="보유 종목 이벤트·공시"
        description="다가오는 실적·공시 일정과 최근 주요 공시 (책 밖 레이어: 사실만 표시). 미확인은 '없음'이 아닙니다 — 주문·보유 판단 전 DART·KIND(미국 EDGAR)에서 확인하세요."
      >
        <Suspense fallback={<Skeleton className="h-32" />}>
          <HoldingEvents positions={positions} />
        </Suspense>
      </Section>

      <Section title="포지션 계산기" description="관심 종목의 계산기 아이콘을 누르거나 아래에서 바로 계산하세요.">
        <div id="calculator" className="scroll-mt-20">
          {calcSymbol && calcQuote ? (
            <PositionCalculator
              key={calcSymbol}
              symbol={calcSymbol}
              name={calcQuote.name}
              price={calcQuote.price}
              currency={calcQuote.currency}
              atr={calcQuote.atr}
              suggestedStops={calcQuote.suggestedStops}
              settings={calcSettings(settings, calcSymbol, calcAccount, budget)}
            />
          ) : (
            <Card>
              <CardContent className="space-y-2 py-4 text-sm text-muted-foreground">
                {calcSymbol && <p className="text-destructive">{calcSymbol} 시세를 불러오지 못했습니다.</p>}
                <form className="flex flex-wrap gap-2" action="/portfolio">
                  <input
                    name="calc"
                    placeholder="종목 코드 (예: NVDA, 000660.KS)"
                    className="h-8 w-60 rounded-lg border border-input bg-transparent px-2.5 text-sm"
                    required
                  />
                  <select name="acct" defaultValue={calcAccount} className="h-8 rounded-lg border border-input bg-transparent px-2 text-sm" aria-label="계좌">
                    {ACCOUNT_IDS.map((id) => (
                      <option key={id} value={id}>
                        {ACCOUNT_LABEL[id]}
                      </option>
                    ))}
                  </select>
                  <button type="submit" className="h-8 rounded-lg bg-primary px-3 text-sm text-primary-foreground">
                    계산기 열기
                  </button>
                </form>
              </CardContent>
            </Card>
          )}
        </div>
      </Section>

      <Section title="관심 종목" description="관찰 이유와 재검토 조건을 메모로 남겨 두세요.">
        <Card>
          <CardContent>
            <WatchlistPanel rows={watchRows} />
          </CardContent>
        </Card>
      </Section>
    </div>
  );
}

function calcSettings(s: Settings, symbol: string, account: AccountId, budget: BudgetBundle | null) {
  const market = marketOf(symbol);
  const acct = accountSupports(account, market) ? account : DEFAULT_ACCOUNT;
  const b = balanceOf(s, acct, market);
  const rules = s.accounts[acct].rules;
  return {
    account: acct,
    market,
    currency: MARKET_CURRENCY[market],
    equity: b.equity,
    cash: b.cash,
    riskPerTradePct: rules.riskPerTradePct,
    maxOpenRiskPct: rules.maxOpenRiskPct,
    maxPositionWeightPct: rules.maxPositionWeightPct,
    maxStopDistancePct: rules.maxStopDistancePct,
    atrMultiple: s.atrMultiple,
    fractional: market === "us" && s.fractionalUs,
    costs: s.costs[market],
    budget,
  };
}

function NetWorthCard({ worth, settings, irpLive }: { worth: ReturnType<typeof netWorthKrw>; settings: Settings; irpLive: number | null }) {
  return (
    <Card size="sm" className="md:col-span-2 xl:col-span-3">
      <CardHeader>
        <CardTitle className="flex flex-wrap items-baseline justify-between gap-2">
          <span>통합 순자산 (원화 환산)</span>
          <span className="text-lg tabular-nums">{fmtMoney(worth.total, "KRW")}</span>
        </CardTitle>
        <CardDescription>
          달러 잔고 × 설정 환율 {settings.fxUsdKrw.toLocaleString("ko-KR")}원/$ · IRP는 {irpLive != null ? "보유 상품 시세 + 현금" : "설정의 평가금액"} 기준 · 참고용
        </CardDescription>
      </CardHeader>
      <CardContent>
        <dl className="grid grid-cols-3 gap-2 text-sm">
          {ACCOUNT_IDS.map((id) => (
            <div key={id}>
              <dt className="text-[11px] text-muted-foreground">{ACCOUNT_LABEL[id]}</dt>
              <dd className="tabular-nums">
                {fmtMoney(worth.byAccount[id], "KRW")}
                {worth.total > 0 && <span className="ml-1 text-xs text-muted-foreground">{fmtP((worth.byAccount[id] / worth.total) * 100, 1)}</span>}
              </dd>
            </div>
          ))}
        </dl>
      </CardContent>
    </Card>
  );
}

function AccountCard({ a }: { a: AccountSummary }) {
  const used = a.openRiskPct ?? 0;
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle className="flex items-center justify-between">
          <span>
            {ACCOUNT_LABEL[a.account]} · {a.market === "kr" ? "🇰🇷 원화" : "🇺🇸 달러"}
          </span>
          <span className="text-xs font-normal text-muted-foreground">{a.positions}종목</span>
        </CardTitle>
        <CardDescription className="tabular-nums">
          평가금액 {fmtMoney(a.equity, a.currency)} · 현금 {fmtMoney(a.cash, a.currency)}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <dl className="grid grid-cols-2 gap-2 text-sm">
          <div>
            <dt className="text-[11px] text-muted-foreground">투자 금액</dt>
            <dd className="tabular-nums">{fmtMoney(a.invested, a.currency)}</dd>
          </div>
          <div>
            <dt className="text-[11px] text-muted-foreground">평가 손익</dt>
            <dd className={cn("tabular-nums", tone(a.unrealized))}>{fmtMoney(a.unrealized, a.currency, { signed: true })}</dd>
          </div>
        </dl>
        <div className="space-y-1">
          <div className="flex items-center justify-between text-xs">
            <span className="flex items-center gap-1">
              열린 위험 {fmtMoney(a.openRisk, a.currency)} ({fmtP(a.openRiskPct, 2)})
            </span>
            <span className="flex items-center gap-1 text-muted-foreground">
              한도 {fmtP(a.maxOpenRiskPct, 1)} <Assumption />
            </span>
          </div>
          <Progress value={Math.min(100, (used / Math.max(a.maxOpenRiskPct, 0.0001)) * 100)} className={cn(a.overLimit && "[&>div]:bg-destructive")} />
          {a.overLimit && <p className="text-xs text-destructive">총 열린 위험이 한도를 넘었습니다 — 신규 진입 보류.</p>}
          {a.unknownRisk > 0 && <p className="text-xs text-destructive">손절가 없는 포지션 {a.unknownRisk}개: 합계 위험을 알 수 없습니다.</p>}
        </div>
      </CardContent>
    </Card>
  );
}

function TotalCard({ accounts, settings }: { accounts: AccountSummary[]; settings: Settings }) {
  const fx = settings.fxUsdKrw;
  const toKrw = (a: AccountSummary, n: number) => (a.currency === "USD" ? n * fx : n);
  const sum = (f: (a: AccountSummary) => number) => accounts.reduce((acc, a) => acc + toKrw(a, f(a)), 0);
  const equity = sum((a) => a.equity);
  const risk = sum((a) => a.openRisk);
  return (
    <Card size="sm" className="md:col-span-2 xl:col-span-1">
      <CardHeader>
        <CardTitle>매매 계좌 합산 (원화 환산)</CardTitle>
        <CardDescription>환율 {fx.toLocaleString("ko-KR")}원/$ (설정에서 수동 입력) · 참고용</CardDescription>
      </CardHeader>
      <CardContent>
        <dl className="grid grid-cols-2 gap-2 text-sm">
          <div>
            <dt className="text-[11px] text-muted-foreground">총 평가금액</dt>
            <dd className="tabular-nums">{fmtMoney(equity, "KRW")}</dd>
          </div>
          <div>
            <dt className="text-[11px] text-muted-foreground">총 투자 금액</dt>
            <dd className="tabular-nums">{fmtMoney(sum((a) => a.invested), "KRW")}</dd>
          </div>
          <div>
            <dt className="text-[11px] text-muted-foreground">평가 손익</dt>
            <dd className={cn("tabular-nums", tone(sum((a) => a.unrealized)))}>{fmtMoney(sum((a) => a.unrealized), "KRW", { signed: true })}</dd>
          </div>
          <div>
            <dt className="text-[11px] text-muted-foreground">열린 위험</dt>
            <dd className="tabular-nums">
              {fmtMoney(risk, "KRW")} {equity > 0 && <span className="text-xs text-muted-foreground">({fmtP((risk / equity) * 100, 2)})</span>}
            </dd>
          </div>
        </dl>
      </CardContent>
    </Card>
  );
}

const statusClass: Record<PositionView["status"]["tone"], string> = {
  danger: "bg-destructive/10 text-destructive",
  warn: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  ok: "bg-muted text-muted-foreground",
  info: "bg-primary/10 text-primary",
};

function PositionsTable({ rows, evals }: { rows: PositionView[]; evals: Map<string, HoldingEval> }) {
  return (
    <Card className="py-0">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>종목</TableHead>
            <TableHead className="text-right">수량</TableHead>
            <TableHead className="text-right">진입가</TableHead>
            <TableHead className="text-right">현재가</TableHead>
            <TableHead className="text-right">평가 손익</TableHead>
            <TableHead className="text-right">R</TableHead>
            <TableHead className="text-right">손절가 · 거리</TableHead>
            <TableHead className="text-right">열린 위험</TableHead>
            <TableHead className="text-right">비중</TableHead>
            <TableHead>상태</TableHead>
            <TableHead />
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => {
            const c = r.p.currency;
            return (
              <TableRow key={r.p.id} id={`pos-${r.p.id}`} className="scroll-mt-20 align-top">
                <TableCell>
                  <Link href={`/stock/${encodeURIComponent(r.p.symbol)}`} className="font-medium hover:underline">
                    {r.p.name || r.p.symbol}
                  </Link>
                  <div className="text-[11px] text-muted-foreground">
                    {ACCOUNT_LABEL[r.p.accountId]} · {r.p.symbol} · {r.p.entryDate}
                    {r.p.strategy && ` · ${r.p.strategy}`}
                  </div>
                  {r.p.planId && r.p.notes && (
                    <p className="mt-1 max-w-72 text-[11px] whitespace-pre-line text-amber-700 dark:text-amber-400">{r.p.notes}</p>
                  )}
                  {r.warnings.length > 0 && (
                    <ul className="mt-1 space-y-0.5">
                      {r.warnings.map((w) => (
                        <li key={w} className="flex max-w-72 items-start gap-1 text-[11px] whitespace-normal text-amber-700 dark:text-amber-400">
                          <AlertTriangle className="mt-px size-3 shrink-0" /> {w}
                        </li>
                      ))}
                    </ul>
                  )}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {fmtQty(r.p.qty)}
                  {r.p.qty !== r.p.initialQty && <div className="text-[11px] text-muted-foreground">최초 {fmtQty(r.p.initialQty)}</div>}
                </TableCell>
                <TableCell className="text-right tabular-nums">{fmtPx(r.p.entryPrice, c)}</TableCell>
                <TableCell className="text-right tabular-nums">{fmtPx(r.price, c)}</TableCell>
                <TableCell className={cn("text-right tabular-nums", tone(r.unrealized))}>
                  {fmtMoney(r.unrealized, c, { signed: true })}
                  <div className="text-[11px]">{fmtP(r.unrealizedPct, 2, true)}</div>
                </TableCell>
                <TableCell className={cn("text-right font-medium tabular-nums", tone(r.r))}>{fmtR(r.r)}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {fmtPx(r.p.stop, c)}
                  <div className="text-[11px] text-muted-foreground">{r.distToStopPct != null ? `−${r.distToStopPct.toFixed(1)}%` : "—"}</div>
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {fmtMoney(r.openRisk, c)}
                  <div className="text-[11px] text-muted-foreground">{fmtP(r.openRiskPct, 2)}</div>
                </TableCell>
                <TableCell className="text-right tabular-nums">{fmtP(r.weightPct)}</TableCell>
                <TableCell>
                  {(() => {
                    const ex = evals.get(r.p.id)?.exit;
                    return ex ? (
                      <div className="space-y-1">
                        <ExitStatusBadge status={ex.status} />
                        {r.status.tone !== "ok" && (
                          <Badge variant="secondary" className={cn("block w-fit font-normal whitespace-nowrap", statusClass[r.status.tone])}>
                            {r.status.label}
                          </Badge>
                        )}
                      </div>
                    ) : (
                      <Badge variant="secondary" className={cn("font-normal whitespace-nowrap", statusClass[r.status.tone])}>
                        {r.status.label}
                      </Badge>
                    );
                  })()}
                  {r.p.targets.length > 0 && (
                    <div className="mt-1 text-[11px] text-muted-foreground tabular-nums">목표 {r.p.targets.map((t) => fmtPx(t, c)).join(" / ")}</div>
                  )}
                </TableCell>
                <TableCell>
                  <div className="flex items-center justify-end gap-1">
                    <StopDialog p={r.p} />
                    <ExitPlanDialog p={r.p} />
                    {r.p.accountId === "general-long" && <HoldCardDialog p={r.p} />}
                    <CloseDialog p={r.p} price={r.price} />
                    <DeletePositionButton id={r.p.id} />
                  </div>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </Card>
  );
}

/** One line from the consolidated view (/exposure): concentration and mix across the three accounts. */
async function ExposureTeaser() {
  let v: Awaited<ReturnType<typeof loadExposureView>>;
  try {
    v = await loadExposureView("all");
  } catch (e) {
    console.warn("[exposure teaser]", e instanceof Error ? e.message : e);
    return null;
  }
  if (v.report.totalKrw <= 0) return null;
  const rs = Object.fromEntries(v.report.riskSafe.map((b) => [b.key, b.pct]));
  const foreign = (v.fxScen.foreignKrw / v.report.totalKrw) * 100;
  const over = v.findings.filter((f) => f.status === "over");
  const near = v.findings.filter((f) => f.status === "near");
  const tag = (f: (typeof v.findings)[number]) => `${f.label} ${fmtP(f.pct)}${f.exception ? " (사용자 예외)" : ""}`;
  return (
    <Link href="/exposure" className="block rounded-lg border px-3 py-2 text-sm transition-colors hover:bg-muted/50">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <span className="font-medium">통합 노출 (3개 계좌, ETF 투시)</span>
        <span className="tabular-nums">위험자산 {fmtP(rs.risk ?? 0)} · 안전자산 {fmtP(rs.safe ?? 0)}</span>
        <span className="tabular-nums">외화 실질 {fmtP(foreign)}</span>
        {over.length > 0 && (
          <span className="flex items-center gap-1 text-destructive">
            <AlertTriangle className="size-3.5" /> 한도 초과: {over.map(tag).join(", ")}
          </span>
        )}
        {near.length > 0 && <span className="text-amber-700 dark:text-amber-400">근접: {near.map(tag).join(", ")}</span>}
        {v.findings.length === 0 && <span className="text-muted-foreground">집중도 한도 이내</span>}
        <span className="ml-auto text-xs text-muted-foreground underline">자세히 →</span>
      </div>
    </Link>
  );
}

function PortfolioSkeleton() {
  return (
    <div className="space-y-4">
      <div className="grid gap-3 md:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-40" />
        ))}
      </div>
      <Skeleton className="h-64" />
      <Skeleton className="h-48" />
    </div>
  );
}
