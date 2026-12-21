import { ExternalLink } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { ASSUMED } from "@/lib/analysis";
import type { StockDetail } from "@/lib/snapshot";
import { offsetLabel } from "@/lib/events/classify";
import { EVENT_KIND_KO, EVENT_SOURCE_KO, MAJOR_KINDS, type RiskState } from "@/lib/events/types";
import { AssumptionTag } from "@/components/dashboard/signal-badge";
import { CoverageBadge } from "./event-badges";

const STATE_KO: Record<RiskState, string> = { yes: "해당", no: "아님", unknown: "미확인" };
const MAX_EVENTS = 12;

/**
 * Events and disclosures for one stock. Observed facts (sources, filings,
 * KRX risk groups) are kept apart from the judgement the chart layer makes
 * from them (ch25 `event` flag, exclusions, ch16 warning).
 */
export function EventCard({ detail }: { detail: StockDetail }) {
  const ev = detail.events;
  const a = detail.analysis;
  const d = a.decision;
  const shown = [...ev.events]
    .sort((x, y) => Number(MAJOR_KINDS.includes(y.kind)) - Number(MAJOR_KINDS.includes(x.kind)) || (x.date < y.date ? 1 : -1))
    .slice(0, MAX_EVENTS)
    .sort((x, y) => (x.date < y.date ? 1 : x.date > y.date ? -1 : 0));
  const eventFlags = d.flags.filter((f) => f.id === "event" || f.id === "tradingRisk");
  const hardExclusion = d.decision === "exclude" && /거래정지|관리종목|투자위험/.test(d.summary);

  return (
    <Card>
      <CardHeader>
        <CardDescription className="flex flex-wrap items-center justify-between gap-2">
          <span>책 밖 레이어: 사실 수집·분류만 하고 차트 판정(A~F·지표)은 바꾸지 않음</span>
          <AssumptionTag version={detail.eventsVersion} />
        </CardDescription>
        <CardTitle className="flex items-center gap-2">
          이벤트·공시 <CoverageBadge status={ev.coverage.status} />
        </CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4 text-sm md:grid-cols-2">
        <section className="space-y-3">
          <h3 className="text-xs font-medium text-muted-foreground">관찰 사실</h3>
          <p className="text-xs">
            {ev.coverage.note}
            {ev.sources.length > 0 && <span className="text-muted-foreground"> · 출처: {ev.sources.join(" / ")}</span>}
          </p>
          {shown.length ? (
            <ul className="space-y-1.5">
              {shown.map((e, i) => (
                <li key={`${e.date}-${i}`} className="flex gap-2 text-xs">
                  <span className="num w-20 shrink-0 text-muted-foreground">
                    {e.date}
                    {e.scheduled ? " 예정" : ""}
                  </span>
                  <Badge
                    variant="outline"
                    className={cn("h-5 shrink-0 font-normal", MAJOR_KINDS.includes(e.kind) ? "border-chart-4/40 text-chart-4" : "text-muted-foreground")}
                  >
                    {EVENT_KIND_KO[e.kind]}
                  </Badge>
                  <span className="min-w-0">
                    {e.url ? (
                      <a href={e.url} target="_blank" rel="noreferrer" className="hover:underline">
                        {e.title}
                      </a>
                    ) : (
                      e.title
                    )}
                    <span className="text-muted-foreground"> · {EVENT_SOURCE_KO[e.source]}</span>
                  </span>
                </li>
              ))}
              {ev.events.length > MAX_EVENTS && (
                <li className="text-xs text-muted-foreground">외 {ev.events.length - MAX_EVENTS}건 (주요 분류 우선 표시)</li>
              )}
            </ul>
          ) : (
            <p className="text-xs text-muted-foreground">
              {ev.coverage.status === "checked" ? "조회 기간에 공시 없음" : "표시할 이벤트 없음 — 확인되지 않았을 뿐, '없음'이 아닙니다"}
            </p>
          )}
          {ev.risk.length > 0 && (
            <div className="space-y-1 border-t pt-2">
              <div className="text-xs font-medium text-muted-foreground">위험군 태그 (KRX)</div>
              <dl className="grid grid-cols-[auto_auto_1fr] gap-x-3 gap-y-1 text-xs">
                {ev.risk.map((r) => (
                  <div key={r.id} className="contents">
                    <dt>{r.label}</dt>
                    <dd className={cn("font-medium", r.state === "yes" ? "text-down" : r.state === "unknown" ? "text-chart-4" : "text-muted-foreground")}>
                      {STATE_KO[r.state]}
                    </dd>
                    <dd className="text-muted-foreground">{r.detail}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
        </section>

        <section className="space-y-3">
          <h3 className="text-xs font-medium text-muted-foreground">판단 (차트 판정 레이어, 제25장 9항·제16장)</h3>
          <ul className="space-y-2 text-xs">
            {hardExclusion && (
              <li className="rounded-md border border-down/40 p-2">
                <div className="font-medium text-down">배제</div>
                <div>{d.summary}</div>
                {d.recheck[0] && <div className="mt-0.5 text-chart-4">재검토: {d.recheck[0]}</div>}
              </li>
            )}
            {eventFlags.map((f) => (
              <li key={f.id} className="rounded-md border p-2">
                <div className="font-medium">관망 · {f.label}</div>
                <div className="text-muted-foreground">{f.detail}</div>
                <div className="mt-0.5 text-chart-4">재검토: {f.recheck}</div>
              </li>
            ))}
            {a.volEventWarning && (
              <li className="rounded-md border border-down/40 p-2">
                <div className="font-medium text-down">경고 · 고변동성 + 이벤트 예정</div>
                <div className="text-muted-foreground">{a.volEventWarning}</div>
              </li>
            )}
            {!hardExclusion && eventFlags.length === 0 && (
              <li className="rounded-md border p-2 text-muted-foreground">
                ±{ASSUMED.eventWindowDays}거래일 안에 확인된 실적·주요 공시 없음
                {ev.coverage.status !== "checked" && (
                  <span className="mt-0.5 block font-medium text-chart-4">
                    단, {ev.coverage.status === "unknown" ? "공시 미확인" : "공시 일부 미확인"}: 통과로 보지 않습니다. 주문 전 아래 링크에서 직접 확인하세요.
                  </span>
                )}
              </li>
            )}
            {a.events && a.events.upcoming.length > 0 && !a.volEventWarning && (
              <li className="text-muted-foreground">
                예정: {a.events.upcoming.map((e) => `${EVENT_KIND_KO[e.kind]} ${e.date} (${offsetLabel(e.offset)})`).join(", ")}
              </li>
            )}
          </ul>
          <p className="text-[11px] text-muted-foreground">
            실적·유상증자·CB/BW·최대주주 변경·주식담보가 확정 종가 기준 ±{ASSUMED.eventWindowDays}거래일 안이면 관망, 거래정지·관리종목·투자위험은 배제,
            투자경고는 관망. ATR% 유니버스 {ASSUMED.highAtrPercentile}백분위 이상 + {ASSUMED.eventWarnDays}거래일 안 예정 이벤트면 경고. 모두
            가정값·미검증 ({detail.assumptions}). 앞으로의 거래일 수는 휴장일 달력 기준입니다.
          </p>
          <div className="flex flex-wrap gap-2 border-t pt-2">
            {ev.links.map((l) => (
              <a
                key={l.url}
                href={l.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs hover:bg-muted"
              >
                {l.label} <ExternalLink className="size-3" aria-hidden />
              </a>
            ))}
          </div>
        </section>
      </CardContent>
    </Card>
  );
}
