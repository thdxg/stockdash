import { Suspense } from "react";
import Link from "next/link";
import { AlertTriangle, Pencil, Plus } from "lucide-react";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Section } from "@/components/dashboard/states";
import { fmtMoney, fmtP, fmtPx, fmtQty } from "@/components/portfolio/fmt";
import { PrivateGate } from "@/components/portfolio/private-gate";
import { getSettings, listPlans } from "@/lib/portfolio-store";
import { getQuotes } from "@/lib/portfolio-market";
import { positionSize, rewardRisk } from "@/lib/risk";
import {
  ACCOUNT_LABEL,
  CHECK_LABEL,
  CHECKLIST_STEPS,
  DECISION_LABEL,
  balanceOf,
  PLAN_STATUS_LABEL,
  type Plan,
  type PlanStatus,
  type Settings,
} from "@/lib/portfolio-types";
import { ConvertDialog, PlanStatusButtons } from "./plan-actions";

export const metadata = { title: "매매계획 · StockDash" };

export default function PlansPage() {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          매수 전에 시장 → 시장 폭 → 업종 → RS → 이동평균 위치 → 손절·수량 → 실행 조건을 한 장에 남깁니다. 언제 사지 않는지도 계획입니다.
        </p>
        <Button asChild size="sm">
          <Link href="/plans/new">
            <Plus /> 새 계획
          </Link>
        </Button>
      </div>
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <PrivateGate path="/plans">
          <Plans />
        </PrivateGate>
      </Suspense>
    </div>
  );
}

const GROUPS: { title: string; desc: string; match: (p: Plan) => boolean }[] = [
  { title: "실행 대기", desc: "필수 항목이 모두 채워진 매수 검토 계획", match: (p) => p.status === "active" },
  { title: "초안", desc: "작성 중 — 미확인 항목이 남아 있으면 실행 대기로 둘 수 없습니다", match: (p) => p.status === "draft" },
  { title: "체결됨", desc: "포지션으로 전환된 계획 (수정하지 않고 보존)", match: (p) => p.status === "executed" },
  { title: "취소", desc: "", match: (p) => p.status === "cancelled" },
];

async function Plans() {
  const [plans, settings] = await Promise.all([listPlans(), getSettings()]);
  const live = plans.filter((p) => p.status === "active" || p.status === "draft");
  const quotes = await getQuotes(live.map((p) => p.symbol));
  if (plans.length === 0) {
    return (
      <Card>
        <CardContent className="py-8 text-center text-sm text-muted-foreground">
          아직 매매계획이 없습니다. <Link href="/plans/new" className="underline">새 계획</Link>을 만들거나, 포트폴리오의 포지션 계산기에서 &lsquo;매매계획으로 저장&rsquo;하세요.
        </CardContent>
      </Card>
    );
  }
  return (
    <div className="space-y-8">
      {GROUPS.map((g) => {
        const items = plans.filter(g.match);
        if (items.length === 0) return null;
        return (
          <Section key={g.title} title={`${g.title} (${items.length})`} description={g.desc}>
            <div className="grid gap-3 lg:grid-cols-2">
              {items.map((p) => (
                <PlanCard key={p.id} plan={p} price={quotes.get(p.symbol)?.price ?? null} settings={settings} />
              ))}
            </div>
          </Section>
        );
      })}
    </div>
  );
}

const statusTone: Record<PlanStatus, string> = {
  draft: "bg-muted text-muted-foreground",
  active: "bg-primary/10 text-primary",
  executed: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  cancelled: "bg-muted text-muted-foreground line-through",
};

function PlanCard({ plan: p, price, settings }: { plan: Plan; price: number | null; settings: Settings }) {
  const c = p.currency;
  const rr = p.entry != null && p.stop != null ? rewardRisk(p.entry, p.stop, p.targets[0]) : null;
  const oneR = p.entry != null && p.stop != null && p.qty ? (p.entry - p.stop) * p.qty : null;
  const equity = balanceOf(settings, p.accountId, p.market).equity;
  const rules = settings.accounts[p.accountId].rules;
  // Chase check at the current price (same stop & target).
  const chased = price != null && p.entry != null && p.stop != null && price > (p.maxEntry ?? p.entry) && p.status !== "executed";
  const now =
    chased && p.stop != null
      ? positionSize({ equity, riskPct: rules.riskPerTradePct, entry: price!, stop: p.stop, target: p.targets[0] ?? null, maxStopDistancePct: rules.maxStopDistancePct })
      : null;
  const upperUnmet = CHECKLIST_STEPS.slice(0, 5).filter((s) => p.checklist[s.key]?.state === "unmet");
  return (
    <Card id={`plan-${p.id}`} size="sm" className="scroll-mt-20">
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          <Link href={`/stock/${encodeURIComponent(p.symbol)}`} className="hover:underline">
            {p.name || p.symbol}
          </Link>
          <span className="text-xs font-normal text-muted-foreground">{p.symbol}</span>
          <Badge variant="secondary" className={cn("font-normal", statusTone[p.status])}>
            {PLAN_STATUS_LABEL[p.status]}
          </Badge>
          <Badge variant="outline" className="font-normal">
            {DECISION_LABEL[p.decision]}
          </Badge>
          <Badge variant="outline" className="font-normal">
            {ACCOUNT_LABEL[p.accountId]}
          </Badge>
          {p.strategy && <span className="text-xs font-normal text-muted-foreground">{p.strategy}</span>}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <dl className="grid grid-cols-3 gap-2 text-sm sm:grid-cols-6">
          <Kv k="진입가" v={fmtPx(p.entry, c)} />
          <Kv k="최대 진입" v={fmtPx(p.maxEntry, c)} />
          <Kv k="손절가" v={fmtPx(p.stop, c)} />
          <Kv k="목표" v={p.targets.length ? p.targets.map((t) => fmtPx(t, c)).join(" / ") : "—"} />
          <Kv k="수량" v={fmtQty(p.qty)} />
          <Kv k="손익비" v={rr != null ? `${rr.toFixed(2)}:1` : "—"} />
        </dl>
        <p className="text-xs text-muted-foreground tabular-nums">
          1R {fmtMoney(oneR, c)}
          {oneR != null && equity > 0 && ` (계좌의 ${fmtP((oneR / equity) * 100, 2)})`}
          {price != null && ` · 현재가 ${fmtPx(price, c)}`}
          {p.stopReason && ` · 손절 근거: ${p.stopReason}`}
        </p>
        <div className="flex flex-wrap gap-1">
          {CHECKLIST_STEPS.map((s, i) => {
            const st = p.checklist[s.key]?.state ?? "unknown";
            return (
              <span
                key={s.key}
                title={`${s.label}: ${CHECK_LABEL[st]}${p.checklist[s.key]?.note ? ` — ${p.checklist[s.key]?.note}` : ""}`}
                className={cn(
                  "rounded px-1.5 py-0.5 text-[11px]",
                  st === "met" && "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
                  st === "unmet" && "bg-destructive/10 text-destructive",
                  st === "unknown" && "bg-muted text-muted-foreground",
                )}
              >
                {i + 1}. {s.label}
              </span>
            );
          })}
        </div>
        {upperUnmet.length > 0 && p.decision === "buy" && (
          <p className="flex items-center gap-1 text-xs text-destructive">
            <AlertTriangle className="size-3.5" /> 상위 단계 미충족 — 신규 매수 보류가 우선합니다.
          </p>
        )}
        {chased && now && (
          <p className="flex items-start gap-1 rounded-md bg-amber-500/10 p-2 text-xs text-amber-800 dark:text-amber-300">
            <AlertTriangle className="mt-px size-3.5 shrink-0" />
            현재가 {fmtPx(price, c)}가 {p.maxEntry != null ? "허용 최대 진입가" : "계획 진입가"}를 넘었습니다. 지금 사면 손익비 {rr?.toFixed(2) ?? "—"} →{" "}
            {now.rr?.toFixed(2) ?? "—"}, 수량 {fmtQty(now.qty)}주. 목표가를 올려 맞추지 마세요.
          </p>
        )}
        {p.invalidation && <p className="text-xs"><span className="text-muted-foreground">무효화·재검토:</span> {p.invalidation}</p>}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
          <PlanStatusButtons plan={p} />
          <div className="flex items-center gap-1.5">
            {(p.status === "draft" || p.status === "active") && (
              <Button asChild size="xs" variant="outline">
                <Link href={`/plans/${p.id}`}>
                  <Pencil /> 편집
                </Link>
              </Button>
            )}
            {p.status === "active" && <ConvertDialog plan={p} price={price} />}
            {p.status === "executed" && (
              <Button asChild size="xs" variant="ghost">
                <Link href="/portfolio">포지션 보기</Link>
              </Button>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

function Kv({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] text-muted-foreground">{k}</dt>
      <dd className="truncate tabular-nums">{v}</dd>
    </div>
  );
}
