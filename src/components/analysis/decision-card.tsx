import Link from "next/link";
import { CheckCircle2, CircleMinus, FileText, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { TREND_KO } from "@/lib/swing";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { ASSUMED, STAGE_KO, STANCE_KO, type StockAnalysis } from "@/lib/analysis";
import type { StockDetail } from "@/lib/snapshot";
import { fmtPct, fmtPp } from "@/lib/format";
import { AssumptionTag, DecisionBadge } from "@/components/dashboard/signal-badge";

type Tone = "good" | "warn" | "bad";

function Step({ n, title, tone, children }: { n: number; title: string; tone: Tone; children: React.ReactNode }) {
  const Icon = tone === "good" ? CheckCircle2 : tone === "bad" ? XCircle : CircleMinus;
  return (
    <li className="flex gap-2">
      <Icon
        className={cn(
          "mt-0.5 size-4 shrink-0",
          tone === "good" ? "text-up" : tone === "bad" ? "text-down" : "text-chart-4",
        )}
        aria-label={tone === "good" ? "긍정" : tone === "bad" ? "부정" : "보류"}
      />
      <div>
        <div className="font-medium">
          {n}. {title}
        </div>
        <div className="text-xs text-muted-foreground">{children}</div>
      </div>
    </li>
  );
}

const slopeWord = (s: number | null) =>
  s == null ? "—" : s > ASSUMED.flatSlope ? "상승" : s < -ASSUMED.flatSlope ? "하락" : "횡보";

/**
 * The decision in the book's fixed order (ch02): market → sector → stock RS →
 * position → entry → stop → decision. Facts per step; the decision last.
 */
export function DecisionCard({ detail }: { detail: StockDetail }) {
  const a: StockAnalysis = detail.analysis;
  const d = a.decision;
  const ix = detail.index;
  const sec = detail.sector;
  const r60 = a.rs[60].excess;
  const r20 = a.rs[20].excess;
  const p = a.position;
  const pb = a.pullback;
  const structural = detail.stops.filter((c) => !c.comparisonOnly);
  const atrStop = detail.stops.find((c) => c.comparisonOnly);
  const firstStop = pb?.candidate ? { label: "조정 저점", price: pb.low } : structural[0] ?? null;
  const res = detail.resistance;
  const rr = firstStop && res && firstStop.price < a.close ? (res.price - a.close) / (a.close - firstStop.price) : null;
  const fp = (x: number) => x.toLocaleString("ko-KR", { maximumFractionDigits: a.close >= 1000 ? 0 : 2 });

  return (
    <Card>
      <CardHeader>
        <CardDescription className="flex items-center justify-between gap-2">
          <span>판단 순서 7단계 (확정 종가 기준)</span>
          <AssumptionTag version={detail.assumptions} />
        </CardDescription>
        <CardTitle className="flex items-center gap-2 text-base">
          <DecisionBadge decision={d.decision} marketOverride={d.marketOverride} className="text-sm" />
        </CardTitle>
        <p className="text-sm">{d.summary}</p>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <ol className="space-y-2.5">
          <Step
            n={1}
            title="시장"
            tone={ix?.stage === "active" ? "good" : ix?.stage === "hold" ? "bad" : "warn"}
          >
            {ix ? `${ix.label}: ${STAGE_KO[ix.stage]} — ${ix.position.label}` : "시장 자료 없음"}
          </Step>
          <Step
            n={2}
            title="업종"
            tone={sec?.stance === "Overweight" ? "good" : sec?.stance === "Underweight" ? "bad" : "warn"}
          >
            {sec
              ? `${sec.name} (${sec.etf}) ${sec.rank}/${sec.count}위 · ${STANCE_KO[sec.stance]}${
                  a.rsSector?.[60].excess != null ? ` · 업종 대비 60일 ${fmtPp(a.rsSector[60].excess)}` : ""
                }`
              : "추적 중인 업종에 속하지 않음"}
          </Step>
          <Step n={3} title="종목 상대강도" tone={r60 == null ? "warn" : r60 > 0 ? "good" : "bad"}>
            {r60 == null
              ? "자료 부족"
              : `vs ${a.benchmarkLabel}: 60일 ${fmtPp(r60)}, 20일 ${fmtPp(r20)}${
                  a.rsPct[60] != null ? ` · 60일 수익률 백분위 ${Math.round(a.rsPct[60])} (N=${a.rsN[60]})` : ""
                }`}
          </Step>
          <Step
            n={4}
            title="가격 위치"
            tone={p.code === "A" || p.code === "B" ? "good" : p.code === "F" || p.code === "ignore" ? "bad" : "warn"}
          >
            {p.label}. 20일선 {slopeWord(a.slope20)}, 60일선 {slopeWord(a.slope60)}, 200일선 {slopeWord(a.slope200)}
            {a.dist20 != null ? ` · 20일선 이격 ${fmtPct(a.dist20)}` : ""} · 52주 종가 고점 대비 {fmtPct(a.fromHigh)}
            <br />
            {a.structure ? `${TREND_KO[a.structure]}: ` : ""}
            {a.structureText}
          </Step>
          <Step n={5} title="진입 조건" tone={pb?.candidate || a.breakoutOnVolume ? "good" : "warn"}>
            {pb?.candidate
              ? `눌림목 후보: 고점 대비 ${fmtPct(pb.depth)}, ${pb.nearMa}일선 부근. 반등 확인(전일 고가 위 종가 등) 전에는 진입 근거 아님`
              : a.breakoutOnVolume
                ? "직전 60일 최고 종가 위 마감 + 거래량 증가: 돌파 후 종가 유지 확인"
                : "정의된 셋업(눌림목·거래량 동반 돌파) 미충족"}
          </Step>
          <Step n={6} title="손절 기준" tone="warn">
            {pb?.candidate && `조정 저점 ${fp(pb.low)} (종가 대비 ${fmtPct(pb.low / a.close - 1)}) · `}
            {structural.length
              ? `구조 후보: ${structural.map((c) => `${c.label} ${fp(c.price)} (${fmtPct(c.distPct)})`).join(" / ")}`
              : "종가 아래 구조 후보 없음"}
            {atrStop ? ` · ${atrStop.label} ${fp(atrStop.price)}` : ""}.
            {res
              ? ` 첫 저항: ${res.label} ${fp(res.price)}${rr != null ? `, 손익비 ${rr.toFixed(2)} (첫 후보 기준)` : ""}.`
              : " 종가 위 저항 없음 (52주 종가 고점 위)."}{" "}
            손절가를 먼저 정하고 수량은 그다음.
          </Step>
          <Step n={7} title="판정" tone={d.decision === "review" ? "good" : d.decision === "exclude" ? "bad" : "warn"}>
            {d.decision === "review" ? "보류 사유 없음" : d.flags.length ? `보류 사유 ${d.flags.length}개` : d.summary}
          </Step>
        </ol>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
          <p className="text-xs text-muted-foreground">진입가·손절 후보·위험 예산 반영 수량·첫 저항까지 손익비를 채운 계획서 초안 (저장 전 직접 확인)</p>
          <Button asChild size="sm" variant="outline">
            <Link href={`/plans/new?symbol=${encodeURIComponent(a.symbol)}&from=chart`}>
              <FileText /> 계획서 만들기
            </Link>
          </Button>
        </div>

        {d.flags.length > 0 && (
          <div className="space-y-2 border-t pt-3">
            <div className="text-xs font-medium text-muted-foreground">관망 사유와 재검토 조건 (제25장, 참고 기준 미검증)</div>
            <ul className="space-y-2">
              {d.flags.map((f) => (
                <li key={f.id} className="rounded-md border p-2 text-xs">
                  <div className="font-medium">{f.label}</div>
                  <div className="text-muted-foreground">{f.detail}</div>
                  <div className="mt-0.5 text-chart-4">재검토: {f.recheck}</div>
                </li>
              ))}
            </ul>
          </div>
        )}
        {d.decision === "exclude" && d.recheck[0] && (
          <p className="border-t pt-3 text-xs text-chart-4">재검토: {d.recheck[0]}</p>
        )}
      </CardContent>
    </Card>
  );
}
