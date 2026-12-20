// Held-position panels: exit criteria (ch27, chart layer) and the 보유 판단 카드
// (outside the book). Server components; the edit dialogs are client components.

import { CheckCircle2, CircleHelp, CircleMinus, XCircle } from "lucide-react";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { AssumptionTag } from "@/components/dashboard/signal-badge";
import type { ChartOverlayLine } from "@/components/dashboard/price-chart";
import { fmtMoney, fmtP, fmtPx } from "@/components/portfolio/fmt";
import { EXIT_ASSUMED, EXIT_STATUS_KO, type ExitStatus, type GapStats, KRX_PRICE_LIMIT, TRAIL_KO } from "@/lib/exits/rules";
import type { HoldingEval } from "@/lib/holdings";
import { ACCOUNT_LABEL } from "@/lib/portfolio-types";
import { ASSUMPTIONS_VERSION } from "@/lib/analysis";
import { ExitPlanDialog, HoldCardDialog, HoldReviewedButton } from "./holding-dialogs";

const STATUS_CLASS: Record<ExitStatus, string> = {
  hold: "border-emerald-500/40 text-emerald-700 dark:text-emerald-400",
  review: "border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-400",
  reached: "border-destructive/50 bg-destructive/10 text-destructive",
};

export function ExitStatusBadge({ status, className }: { status: ExitStatus; className?: string }) {
  return (
    <Badge variant="outline" className={cn("font-medium", STATUS_CLASS[status], className)} title="계획한 청산 기준의 충족 여부 (매도 신호 아님, 자동 주문 없음)">
      {EXIT_STATUS_KO[status]}
    </Badge>
  );
}

/** "손절가 ≠ 체결가" in numbers: last year's opening gaps (ch27). */
export function GapRiskNote({
  gap,
  trigger,
  qty,
  entry,
  currency,
  krx,
}: {
  gap: GapStats | null;
  trigger: number | null;
  qty?: number;
  entry?: number;
  currency: string;
  krx: boolean;
}) {
  if (!gap) return <p className="text-xs text-muted-foreground">갭 통계: 자료 부족</p>;
  const atP = trigger != null ? trigger * (1 - gap.pAbs) : null;
  const atMax = trigger != null ? trigger * (1 + gap.maxDown) : null;
  const pnl = (px: number | null) => (px != null && qty != null && entry != null ? (px - entry) * qty : null);
  const pnlText = (px: number | null) => {
    const v = pnl(px);
    return v != null ? ` (진입 대비 손익 ${fmtMoney(v, currency, { signed: true })})` : "";
  };
  return (
    <div className="rounded-md border border-dashed p-2 text-xs">
      <p className="font-medium">
        손절가 ≠ 체결가 <span className="font-normal text-muted-foreground">· 최근 {gap.n}거래일 시가 갭 |시가 ÷ 전일 종가 − 1|</span>
      </p>
      <p className="mt-0.5 tabular-nums">
        최대 {fmtP(gap.maxAbs * 100, 1)} · 상위 {100 - EXIT_ASSUMED.gapPercentile}% {fmtP(gap.pAbs * 100, 1)} · 최대 하락 갭 {fmtP(gap.maxDown * 100, 1)}
      </p>
      {trigger != null && (
        <p className="mt-0.5 tabular-nums text-muted-foreground">
          기준가 {fmtPx(trigger, currency)}에서 갭이 나면 첫 체결 가능가 예: 상위 {100 - EXIT_ASSUMED.gapPercentile}% 갭 {fmtPx(atP, currency)}
          {pnlText(atP)} · 최대 하락 갭 {fmtPx(atMax, currency)}
          {pnlText(atMax)}
          {trigger != null && qty != null && entry != null ? ` · 기준가 그대로 체결 시 ${fmtMoney((trigger - entry) * qty, currency, { signed: true })}` : ""}
        </p>
      )}
      <p className="mt-0.5 text-muted-foreground">
        과거 분포일 뿐 상한이 아닙니다{krx ? `. 한국 종목은 하루 가격제한폭 ±${KRX_PRICE_LIMIT * 100}%, 거래정지 시 체결 시점·가격 모두 불명` : ". 미국 종목은 가격제한폭이 없음"}.
      </p>
    </div>
  );
}

/** Exit lines for the stock chart: stop (dashed) and the trail line (solid), from entry. */
export function holdingOverlay(ev: HoldingEval): ChartOverlayLine[] {
  const s = ev.exit?.series ?? [];
  const out: ChartOverlayLine[] = [];
  const stop = s.flatMap((p) => (p.stop != null ? [{ t: p.t, value: p.stop }] : []));
  if (stop.length) out.push({ key: `stop-${ev.position.id}`, label: "손절가", color: "--down-mark", dashed: true, points: stop });
  const trail = s.flatMap((p) => (p.trail != null ? [{ t: p.t, value: p.trail }] : []));
  if (trail.length && ev.position.exitPlan.trail !== "none")
    out.push({ key: `trail-${ev.position.id}`, label: ev.position.exitPlan.trail === "swing" ? "스윙 추적선" : TRAIL_KO[ev.position.exitPlan.trail], color: "--chart-4", points: trail });
  const t1 = ev.position.targets[0];
  if (t1 != null && s.length) out.push({ key: `target-${ev.position.id}`, label: "첫 목표", color: "--up-mark", dashed: true, points: s.map((p) => ({ t: p.t, value: t1 })) });
  return out;
}

function Row({ k, v, muted }: { k: React.ReactNode; v: React.ReactNode; muted?: boolean }) {
  return (
    <div className={cn("contents", muted && "text-muted-foreground")}>
      <dt className="text-muted-foreground">{k}</dt>
      <dd className="text-right tabular-nums">{v}</dd>
    </div>
  );
}

export function ExitPanel({ ev, editable = true }: { ev: HoldingEval; editable?: boolean }) {
  const p = ev.position;
  const x = ev.exit;
  const c = p.currency;
  return (
    <div className="space-y-2 rounded-lg border p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="font-medium">{p.name || p.symbol}</span>
          <span className="text-xs text-muted-foreground">
            {ACCOUNT_LABEL[p.accountId]} · {p.qty.toLocaleString("ko-KR")}주 @ {fmtPx(p.entryPrice, c)} · {p.entryDate}
          </span>
        </div>
        <div className="flex items-center gap-2">
          {x ? <ExitStatusBadge status={x.status} /> : <Badge variant="outline">시세 없음</Badge>}
          <AssumptionTag version={ASSUMPTIONS_VERSION} />
          {editable && <ExitPlanDialog p={p} />}
        </div>
      </div>
      {x && (
        <>
          {x.reasons.length > 0 ? (
            <ul className="space-y-0.5 text-xs">
              {x.reasons.map((r) => (
                <li key={r.kind + r.text} className={r.status === "reached" ? "text-destructive" : "text-amber-700 dark:text-amber-400"}>
                  · {r.text}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-muted-foreground">계획한 청산 기준 미충족 · 재검토 사유 없음 ({x.closeDate} 확정 종가 {fmtPx(x.close, c)})</p>
          )}
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-4">
            <Row k="판정 기준" v={`${x.closeDate} 종가 ${fmtPx(x.close, c)}`} />
            <Row k="초기 손절" v={fmtPx(x.initialStop, c)} />
            <Row k="현재 손절가" v={fmtPx(x.stop, c)} />
            <Row k="기준선 (종가 비교)" v={fmtPx(x.exitLine, c)} />
            <Row k={`추적: ${TRAIL_KO[x.trail.mode]}`} v={x.trail.line != null ? fmtPx(x.trail.line, c) : "—"} />
            <Row k="20일선 / 60일선" v={`${fmtPx(x.sma20, c)} / ${fmtPx(x.sma60, c)}`} />
            <Row k="ATR 기준선 (비교용)" v={x.atrCompare ? fmtPx(x.atrCompare.line, c) : "—"} muted />
            <Row k="목표" v={p.targets.length ? p.targets.map((t) => fmtPx(t, c)).join(", ") : "—"} />
            <Row
              k="경과 / 재검토"
              v={`${x.tradingDays}거래일 / ${p.exitPlan.reviewDays != null ? `${p.exitPlan.reviewDays}거래일` : "미설정"}`}
            />
            <Row k="스윙 구조" v={x.structure == null ? "판정 불가" : { up: "상승", down: "하락", sideways: "혼재", weakening: "상승 약화" }[x.structure]} />
          </dl>
          <p className="text-[11px] text-muted-foreground">{x.trail.text}{x.atrCompare ? ` · ${x.atrCompare.text}` : ""}</p>
          {p.exitPlan.invalidation && (
            <p className="text-xs">
              <span className="text-muted-foreground">무효화 조건 (내가 적은 것): </span>
              {p.exitPlan.invalidation}
            </p>
          )}
          <GapRiskNote gap={x.gap} trigger={x.exitLine ?? x.stop} qty={p.qty} entry={p.entryPrice} currency={c} krx={p.market === "kr"} />
        </>
      )}
    </div>
  );
}

const METER = (met: boolean | null) =>
  met === true ? (
    <XCircle className="mt-0.5 size-3.5 shrink-0 text-destructive" aria-label="충족" />
  ) : met === false ? (
    <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-emerald-600" aria-label="미충족" />
  ) : (
    <CircleHelp className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-label="판정 불가" />
  );

/** 보유 판단 카드: owner's judgement on the left, observed chart conditions on the right. */
export function HoldCardPanel({ ev, editable = true }: { ev: HoldingEval; editable?: boolean }) {
  const p = ev.position;
  const h = ev.hold;
  const c = p.currency;
  if (!h)
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed p-3 text-sm">
        <span className="text-muted-foreground">
          {p.name || p.symbol}: 보유 판단 카드 없음 — 보유 이유와 &lsquo;무엇이 깨지면 다시 판단할지&rsquo;를 적어 두세요.
        </span>
        {editable && <HoldCardDialog p={p} />}
      </div>
    );
  const e = h.exposure;
  return (
    <div className="space-y-3 rounded-lg border p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="font-medium">{p.name || p.symbol}</span>
          <span className="text-xs text-muted-foreground">{ACCOUNT_LABEL[p.accountId]}</span>
          {h.metCount > 0 ? (
            <Badge variant="outline" className={STATUS_CLASS.review}>
              조건 {h.metCount}개 충족 · 다시 판단할 때
            </Badge>
          ) : (
            <Badge variant="outline" className={STATUS_CLASS.hold}>
              선택 조건 미충족
            </Badge>
          )}
          {h.reviewDue && (
            <Badge variant="outline" className={STATUS_CLASS.review}>
              점검일 도래
            </Badge>
          )}
          <AssumptionTag version={h.version} />
        </div>
        {editable && (
          <div className="flex items-center gap-2">
            <HoldReviewedButton id={p.id} />
            <HoldCardDialog p={p} />
          </div>
        )}
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <div className="space-y-1.5">
          <p className="text-[11px] font-medium text-muted-foreground">내 판단 (사용자 입력)</p>
          <p>
            <span className="text-xs text-muted-foreground">보유 이유 · </span>
            {h.card.reason}
          </p>
          <p>
            <span className="text-xs text-muted-foreground">다시 판단할 기준 · </span>
            {h.card.breakIf}
          </p>
          <p className="text-xs text-muted-foreground tabular-nums">
            점검 주기 {h.card.cycleDays}일 · 마지막 점검 {h.card.lastReviewed ?? "없음"} · 다음 점검일{" "}
            <span className={cn(h.reviewDue && "font-medium text-amber-700 dark:text-amber-400")}>{h.nextReview}</span>
          </p>
        </div>
        <div className="space-y-1.5">
          <p className="text-[11px] font-medium text-muted-foreground">
            관찰 사실 (차트, {ev.facts?.closeDate ?? "—"} 확정 종가 · 읽기만 함)
          </p>
          {h.conditions.length ? (
            <ul className="space-y-1 text-xs">
              {h.conditions.map((x) => (
                <li key={x.id} className="flex gap-1.5">
                  {METER(x.met)}
                  <span>
                    <span className={cn(x.met && "font-medium")}>{x.label}</span>
                    <span className="text-muted-foreground"> — {x.met == null ? "판정 불가" : x.met ? "충족" : "미충족"} · {x.observed}</span>
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="flex items-center gap-1 text-xs text-muted-foreground">
              <CircleMinus className="size-3.5" /> 선택한 차트 조건 없음
            </p>
          )}
          {ev.facts && <p className="text-[11px] text-muted-foreground">현재 위치: {ev.facts.positionLabel}</p>}
        </div>
      </div>
      {e && (
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1 border-t pt-2 text-xs sm:grid-cols-4">
          <Row k="평가액" v={fmtMoney(e.value, c)} />
          <Row k={`단일 종목 비중 (한도 ${e.maxWeightPct}%)`} v={fmtP(e.weightPct, 1)} />
          <Row k="계좌 노출 (원가)" v={`${fmtP(e.accountExposurePct, 0)} / 상한 ${e.budgetExposurePct != null ? `${e.budgetExposurePct}%` : "—"}`} />
          <Row k="위험 예산 노출 상한 중 이 종목" v={fmtP(e.shareOfBudgetPct, 1)} />
          {e.budgetLabel && <p className="col-span-full text-[11px] text-muted-foreground">위험 예산: {e.budgetLabel} (책 밖 레이어, 가정값)</p>}
        </dl>
      )}
      {h.warnings.length > 0 && (
        <ul className="text-xs text-amber-700 dark:text-amber-400">
          {h.warnings.map((w) => (
            <li key={w}>· {w}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
