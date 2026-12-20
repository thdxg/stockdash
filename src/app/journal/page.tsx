import { Suspense } from "react";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Section } from "@/components/dashboard/states";
import { Assumption } from "@/components/portfolio/assumption";
import { fmtMoney, fmtPx, fmtQty, fmtR, tone } from "@/components/portfolio/fmt";
import { PrivateGate } from "@/components/portfolio/private-gate";
import { getSettings, listTrades } from "@/lib/portfolio-store";
import { journalStats, maxDrawdown, rDistribution, recoveryNeeded } from "@/lib/risk";
import {
  ACCOUNT_IDS,
  ACCOUNT_LABEL,
  type AccountId,
  RULE_FLAG_LABEL,
  RULE_KEYS,
  type Settings,
  type Trade,
  isAccountId,
} from "@/lib/portfolio-types";
import { EquityCurve, RHistogram, type EquityPoint } from "./journal-charts";
import { DeleteTradeButton, ReviewDialog } from "./review-dialog";

export const metadata = { title: "매매일지 · StockDash" };

export default function JournalPage({ searchParams }: PageProps<"/journal">) {
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        청산(일부 청산 포함)한 거래가 자동으로 기록됩니다. 판단 당시의 계획과 실제 체결을 비교하고, 결과와 과정을 따로 평가합니다.
      </p>
      <Suspense fallback={<Skeleton className="h-[600px] w-full" />}>
        <PrivateGate path="/journal">
          <Journal searchParams={searchParams} />
        </PrivateGate>
      </Suspense>
    </div>
  );
}

const pct = (x: number | null | undefined, d = 1) => (x == null || !Number.isFinite(x) ? "—" : `${(x * 100).toFixed(d)}%`);

async function Journal({ searchParams }: { searchParams: PageProps<"/journal">["searchParams"] }) {
  const sp = await searchParams;
  const raw = Array.isArray(sp.account) ? sp.account[0] : sp.account;
  const account: AccountId | null = isAccountId(raw) ? raw : null;
  const [trades, settings] = await Promise.all([listTrades(account ?? undefined), getSettings()]);
  const filter = <AccountFilter current={account} />;
  if (trades.length === 0) {
    return (
      <div className="space-y-4">
        {filter}
      <Card>
        <CardContent className="py-8 text-center text-sm text-muted-foreground">
          {account ? `${ACCOUNT_LABEL[account]} 계좌에 ` : "아직 "}청산한 거래가 없습니다.{" "}
          <Link href="/portfolio" className="underline">포트폴리오</Link>에서 포지션을 청산하면 여기에 기록됩니다.
        </CardContent>
      </Card>
      </div>
    );
  }
  const fx = settings.fxUsdKrw;
  const toKrw = (t: Trade, n: number) => (t.currency === "USD" ? n * fx : n);
  const stats = journalStats(
    trades.map((t) => ({ pnl: toKrw(t, t.realizedPnl), r: t.realizedR, plannedRR: t.plannedRR, fees: toKrw(t, t.fees), date: t.exitDate + t.createdAt })),
  );
  const small = stats.n < settings.minSampleSize;

  // Equity curve: start from the implied starting equity (current equity − realized P/L) when equity is set.
  const chrono = [...trades].sort((a, b) => (a.exitDate + a.createdAt).localeCompare(b.exitDate + b.createdAt));
  const acctEquity = (id: AccountId) => settings.accounts[id].balances.KRW.equity + settings.accounts[id].balances.USD.equity * fx;
  const equityNow = account ? acctEquity(account) : ACCOUNT_IDS.reduce((a, id) => a + acctEquity(id), 0);
  const base = equityNow > 0 ? equityNow - stats.totalPnl : 0;
  const series = chrono.reduce((acc, t) => [...acc, acc[acc.length - 1] + toKrw(t, t.realizedPnl)], [base]);
  const dd = maxDrawdown(series);
  const curve: EquityPoint[] = series.map((v, i) => {
    const peak = Math.max(...series.slice(0, i + 1));
    return {
      label: i === 0 ? "시작" : `${chrono[i - 1].exitDate.slice(5)} ${chrono[i - 1].symbol.replace(/\.(KS|KQ)$/, "")}`,
      equity: v,
      drawdown: peak > 0 ? -((peak - v) / peak) * 100 : 0,
    };
  });
  const dist = rDistribution(trades.map((t) => t.realizedR).filter((r): r is number => r != null));

  return (
    <div className="space-y-4 sm:space-y-5">
      {filter}
      {small && (
        <p className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <span>
            표본 {stats.n}건 &lt; {settings.minSampleSize}건 <Assumption /> — 아래 통계는 우연의 영향이 큽니다. 전략의 증거로 쓰지 말고 기록 습관을 점검하는 용도로
            보세요.
          </span>
        </p>
      )}

      <Section title="성과 통계" description="비용 차감 후 실현 손익 기준. 미국 거래는 설정 환율로 원화 환산. 승률은 항상 손익비와 함께 봅니다.">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard
            title="승률 · 손익비"
            main={`${pct(stats.winRate)} · ${stats.payoff != null ? stats.payoff.toFixed(2) : "—"}`}
            sub={`${stats.wins}승 ${stats.losses}패 (총 ${stats.n}건, 본전은 패) · 손익분기 승률 p* = L/(G+L) = ${pct(stats.breakEven)}`}
          />
          <StatCard
            title="기대값 E (거래당)"
            main={<span className={tone(stats.expectancyR)}>{fmtR(stats.expectancyR)}</span>}
            sub={<>E = p·G − (1−p)·L − 비용 = <span className={tone(stats.expectancy)}>{fmtMoney(stats.expectancy, "KRW", { signed: true })}</span></>}
          />
          <StatCard
            title="평균 이익 / 평균 손실"
            main={
              <>
                <span className="text-up">{fmtR(stats.avgWinR)}</span> / <span className="text-down">{stats.avgLossR != null ? `−${stats.avgLossR.toFixed(2)}R` : "—"}</span>
              </>
            }
            sub={`${fmtMoney(stats.avgWin, "KRW")} / ${fmtMoney(stats.avgLoss != null ? -stats.avgLoss : null, "KRW")}`}
          />
          <StatCard
            title="계획 손익비 vs 실현"
            main={`${stats.avgPlannedRR != null ? stats.avgPlannedRR.toFixed(2) : "—"} → ${stats.avgWinR != null && stats.avgLossR ? (stats.avgWinR / stats.avgLossR).toFixed(2) : "—"}`}
            sub="계획 평균 (목표−진입)÷(진입−손절) → 실현 평균이익R ÷ 평균손실R"
          />
          <StatCard
            title="최대 낙폭"
            main={<span className="text-down">{equityNow > 0 ? pct(dd.pct) : fmtMoney(-dd.amount, "KRW")}</span>}
            sub={equityNow > 0 ? `회복 필요 d/(1−d) = ${pct(recoveryNeeded(dd.pct))} · ${fmtMoney(-dd.amount, "KRW")}` : "계좌 금액을 설정하면 % 낙폭과 회복 필요 수익률을 계산합니다"}
          />
          <StatCard title="실현 손익 합계" main={<span className={tone(stats.totalPnl)}>{fmtMoney(stats.totalPnl, "KRW", { signed: true })}</span>} sub={`비용 합계 ${fmtMoney(stats.totalFees, "KRW")}`} />
          <StatCard title="최대 연속 손실" main={`${stats.maxConsecutiveLosses}회`} sub="연속 손절이면 규칙을 바꾸기 전에 장세·적용 여부부터 확인" />
          <StatCard
            title="−1R 초과 손실"
            main={<span className={stats.beyondMinusOneR > 0 ? "text-destructive" : ""}>{stats.beyondMinusOneR}건</span>}
            sub="계획 위험보다 큰 손실은 원인(갭·지연·손절 하향)을 따로 조사"
          />
        </div>
        <ProcessMatrix trades={trades} />
      </Section>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>손익 곡선 (실현, 원화 환산)</CardTitle>
            <CardDescription>
              {equityNow > 0 ? "시작값 = 현재 계좌 평가금액 − 누적 실현 손익 (추정)" : "계좌 금액 미설정: 누적 실현 손익"} · 음영 = 고점 대비 낙폭(%)
            </CardDescription>
          </CardHeader>
          <CardContent>
            <EquityCurve data={curve} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>R 분포</CardTitle>
            <CardDescription>실현 R = 순손익 ÷ (진입가 − 최초 손절가)×수량 · 최초 손절이 없는 거래 {stats.n - stats.nR}건 제외</CardDescription>
          </CardHeader>
          <CardContent>
            <RHistogram data={dist} />
          </CardContent>
        </Card>
      </div>

      <Section title={`거래 기록 (${trades.length})`}>
        <Card className="py-0">
          <TradesTable trades={trades} settings={settings} />
        </Card>
      </Section>
    </div>
  );
}

function StatCard({ title, main, sub }: { title: string; main: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <Card size="sm">
      <CardContent className="space-y-1">
        <p className="text-xs text-muted-foreground">{title}</p>
        <p className="text-lg font-semibold num">{main}</p>
        {sub && <p className="text-[11px] leading-snug text-muted-foreground tabular-nums">{sub}</p>}
      </CardContent>
    </Card>
  );
}

/** ch30 2×2: process (all scored rules met) × result. */
function ProcessMatrix({ trades }: { trades: Trade[] }) {
  const scored = trades.filter((t) => RULE_KEYS.some((r) => t.ruleFlags[r.key]));
  const good = (t: Trade) => RULE_KEYS.every((r) => t.ruleFlags[r.key] !== "unmet");
  const cell = (proc: boolean, win: boolean) => scored.filter((t) => good(t) === proc && t.realizedPnl > 0 === win).length;
  const cells = [
    { k: "과정 준수 · 수익", n: cell(true, true), note: "기록하되 과신 경계" },
    { k: "과정 준수 · 손실", n: cell(true, false), note: "확률적 손실이면 정상" },
    { k: "과정 위반 · 수익", n: cell(false, true), note: "가장 위험한 교사 — 숨은 위험 분리" },
    { k: "과정 위반 · 손실", n: cell(false, false), note: "규칙·체결·전략 문제 구분" },
  ];
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle className="text-sm">과정 × 결과 (복기 완료 {scored.length}/{trades.length}건)</CardTitle>
      </CardHeader>
      <CardContent className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {cells.map((c) => (
          <div key={c.k} className={cn("rounded-lg border p-2", c.k === "과정 위반 · 수익" && c.n > 0 && "border-amber-500/60 bg-amber-500/5")}>
            <p className="text-xs">{c.k}</p>
            <p className="text-base font-semibold num">{c.n}</p>
            <p className="text-[11px] text-muted-foreground">{c.note}</p>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

function TradesTable({ trades }: { trades: Trade[]; settings: Settings }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>종목 · 기간</TableHead>
          <TableHead className="text-right">수량</TableHead>
          <TableHead className="text-right">진입 → 청산</TableHead>
          <TableHead className="text-right">순손익</TableHead>
          <TableHead className="text-right">계획 손익비 · 실현 R</TableHead>
          <TableHead>청산 · 근거</TableHead>
          <TableHead>과정 · 분류</TableHead>
          <TableHead />
        </TableRow>
      </TableHeader>
      <TableBody>
        {trades.map((t) => (
          <TableRow key={t.id} className="align-top">
            <TableCell>
              <span className="font-medium">{t.name || t.symbol}</span>
              <div className="text-[11px] text-muted-foreground">
                {ACCOUNT_LABEL[t.accountId]} · {t.symbol} · {t.entryDate} → {t.exitDate}
              </div>
              {t.strategy && <div className="text-[11px] text-muted-foreground">{t.strategy}</div>}
              {t.tags.length > 0 && (
                <div className="mt-1 flex flex-wrap gap-1">
                  {t.tags.map((g) => (
                    <Badge key={g} variant="outline" className="h-4 px-1 text-[10px] font-normal">
                      #{g}
                    </Badge>
                  ))}
                </div>
              )}
            </TableCell>
            <TableCell className="text-right tabular-nums">{fmtQty(t.qty)}</TableCell>
            <TableCell className="text-right tabular-nums">
              {fmtPx(t.entryPrice, t.currency)} → {fmtPx(t.exitPrice, t.currency)}
              <div className="text-[11px] text-muted-foreground">최초 손절 {fmtPx(t.initialStop, t.currency)}</div>
            </TableCell>
            <TableCell className={cn("text-right tabular-nums", tone(t.realizedPnl))}>
              {fmtMoney(t.realizedPnl, t.currency, { signed: true })}
              <div className="text-[11px] text-muted-foreground">비용 {fmtMoney(t.fees, t.currency)}</div>
            </TableCell>
            <TableCell className="text-right tabular-nums">
              {t.plannedRR != null ? `${t.plannedRR.toFixed(2)}:1` : "—"} · <span className={cn("font-medium", tone(t.realizedR))}>{fmtR(t.realizedR)}</span>
              {t.realizedR != null && t.realizedR < -1 && <div className="text-[11px] text-destructive">−1R 초과 손실</div>}
            </TableCell>
            <TableCell className="max-w-56 text-xs whitespace-normal">
              {t.exitType && <span className="font-medium">{t.exitType}</span>}
              {t.exitReason && <p className="text-muted-foreground">{t.exitReason}</p>}
              {t.stopWidened && <p className="text-destructive">손절선 하향 이력 있음</p>}
            </TableCell>
            <TableCell className="text-xs">
              <div className="flex flex-wrap gap-1">
                {RULE_KEYS.map((r) => {
                  const f = t.ruleFlags[r.key];
                  return (
                    <span
                      key={r.key}
                      title={`${r.label}: ${f ? RULE_FLAG_LABEL[f] : "미평가"}`}
                      className={cn(
                        "rounded px-1 py-px text-[10px]",
                        f === "met" && "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
                        f === "unmet" && "bg-destructive/10 text-destructive",
                        (!f || f === "na") && "bg-muted text-muted-foreground",
                      )}
                    >
                      {r.label}
                    </span>
                  );
                })}
              </div>
              {t.mistake && <p className="mt-1 text-muted-foreground">{t.mistake}</p>}
              {t.review && (
                <p className="mt-1 line-clamp-2 max-w-56 whitespace-normal text-muted-foreground" title={t.review}>
                  {t.review}
                </p>
              )}
            </TableCell>
            <TableCell>
              <div className="flex items-center justify-end gap-1">
                <ReviewDialog t={t} />
                <DeleteTradeButton id={t.id} />
              </div>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function AccountFilter({ current }: { current: AccountId | null }) {
  const items: { id: AccountId | null; label: string }[] = [{ id: null, label: "전체 계좌" }, ...ACCOUNT_IDS.map((id) => ({ id, label: ACCOUNT_LABEL[id] }))];
  return (
    <nav className="flex flex-wrap gap-1.5 text-xs" aria-label="계좌">
      {items.map((it) => (
        <Link
          key={it.id ?? "all"}
          href={it.id ? `/journal?account=${it.id}` : "/journal"}
          className={cn(
            "rounded-md border px-2 py-1",
            current === it.id ? "border-primary bg-primary/10 font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {it.label}
        </Link>
      ))}
    </nav>
  );
}
