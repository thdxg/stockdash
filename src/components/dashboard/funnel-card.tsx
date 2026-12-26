import { ChevronDown } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { FUNNEL_ASSUMED, defaultFunnelParams, fmtValue, type FunnelParams, type FunnelResult } from "@/lib/funnel";
import type { MarketId } from "@/lib/universe";
import { cn } from "@/lib/utils";
import { AssumptionTag } from "./signal-badge";
import { resetFunnelSettingsAction, saveFunnelSettingsAction } from "@/app/screener-actions";

const SHOW_REMOVED = 80;

/** Selection funnel stages (ch12, ch14…): count left after each, why the rest went. */
export function FunnelCard({
  result,
  market,
  changed,
  fromQuery = [],
  savedKeys = [],
  canSave = false,
  notice = null,
  personalCount,
}: {
  result: FunnelResult;
  market: MarketId;
  /** Keys that differ from the 가정값 (saved or query). */
  changed: string[];
  /** Keys set by the query string (this view only). */
  fromQuery?: string[];
  /** Keys the owner saved in settings. */
  savedKeys?: string[];
  canSave?: boolean;
  notice?: { ok: boolean; text: string } | null;
  personalCount: number;
}) {
  const first = result.stages[0];
  const last = result.stages.at(-1);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          선정 퍼널 <AssumptionTag />
          {savedKeys.length > 0 && <span className="rounded-sm bg-primary/10 px-1.5 py-0.5 text-[11px] font-normal text-primary">내 설정 컷오프 ({savedKeys.length})</span>}
          {fromQuery.length > 0 && <span className="rounded-sm bg-warning/15 px-1.5 py-0.5 text-[11px] font-normal text-warning">이 화면만 변경 ({fromQuery.length})</span>}
        </CardTitle>
        <CardDescription>
          시장 → 업종 → 종목 순서(제12장)로 유니버스 <span className="num">{first?.before ?? 0}</span>종목을 걸러{" "}
          <span className="num font-medium text-foreground">{last?.after ?? 0}</span>종목이 남았습니다. 모든 컷오프는 저자의 예시를 옮긴 가정값이며 검증된
          값이 아닙니다. 통과는 매수 신호가 아니라 &lsquo;차트를 자세히 볼 후보&rsquo;입니다.
          {personalCount > 0 && ` 유니버스 밖 관심·보유 ${personalCount}종목은 유니버스 기준으로 순위만 매겨 함께 거르며, 종목 수에는 넣지 않습니다 (로그인 시에만 표시).`}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <ol className="space-y-1.5">
          {result.stages.map((st, i) => {
            const out = st.before - st.after;
            const w = first && first.before ? (st.after / first.before) * 100 : 0;
            return (
              <li key={st.id} className="rounded-md border">
                <details className="group">
                  <summary className="flex cursor-pointer list-none items-start gap-3 px-3 py-2 [&::-webkit-details-marker]:hidden">
                    <span className="num mt-0.5 w-4 shrink-0 text-xs text-muted-foreground">{i + 1}</span>
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-baseline gap-x-2">
                        <span className="text-sm font-medium">{st.label}</span>
                        <span className="text-[11px] text-muted-foreground">{st.chapter}</span>
                        <span className="text-xs text-muted-foreground">{st.rule}</span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                        <div className="h-full bg-primary/70" style={{ width: `${w}%` }} />
                      </div>
                      {st.reasons.length > 0 && (
                        <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground">
                          {st.reasons.slice(0, 5).map((r) => (
                            <span key={r.reason}>
                              {r.reason} <span className="num text-foreground">{r.n}</span>
                            </span>
                          ))}
                        </div>
                      )}
                      {st.notes.map((n) => (
                        <p key={n} className="text-[11px] text-muted-foreground">
                          ※ {n}
                        </p>
                      ))}
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="num text-sm font-medium">{st.after}</div>
                      <div className="num text-[11px] text-muted-foreground">{out > 0 ? `−${out}` : "±0"}</div>
                    </div>
                    <ChevronDown className="mt-1 size-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden />
                  </summary>
                  {st.removed.length > 0 && (
                    <ul className="grid gap-x-4 gap-y-0.5 border-t px-3 py-2 text-[11px] sm:grid-cols-2 lg:grid-cols-3">
                      {st.removed.slice(0, SHOW_REMOVED).map((r) => (
                        <li key={r.symbol} className="flex min-w-0 gap-1.5">
                          <a href={`/stock/${encodeURIComponent(r.symbol)}`} className="shrink-0 font-medium hover:underline">
                            {r.name}
                          </a>
                          <span className="truncate text-muted-foreground" title={r.reason}>
                            {r.reason}
                          </span>
                        </li>
                      ))}
                      {st.removed.length > SHOW_REMOVED && <li className="text-muted-foreground">외 {st.removed.length - SHOW_REMOVED}종목</li>}
                    </ul>
                  )}
                </details>
              </li>
            );
          })}
        </ol>
        {notice && <p className={cn("text-xs", notice.ok ? "text-positive" : "text-destructive")}>{notice.text}</p>}
        <CutoffForm params={result.params} market={market} changed={changed} fromQuery={fromQuery} savedKeys={savedKeys} canSave={canSave} />
      </CardContent>
    </Card>
  );
}

function CutoffForm({
  params,
  market,
  changed,
  fromQuery,
  savedKeys,
  canSave,
}: {
  params: FunnelParams;
  market: MarketId;
  changed: string[];
  fromQuery: string[];
  savedKeys: string[];
  canSave: boolean;
}) {
  const d = defaultFunnelParams(market);
  const mark = (k: string) => (fromQuery.includes(k) ? "font-medium text-warning" : changed.includes(k) ? "font-medium text-primary" : "");
  const field = (k: keyof FunnelParams, label: string, step: string, hint: string) => (
    <label className="space-y-0.5 text-xs">
      <span className={cn("block text-muted-foreground", mark(k))}>{label}</span>
      <input
        name={k}
        type="number"
        step={step}
        defaultValue={String(params[k])}
        className="h-8 w-full rounded-md border border-input bg-transparent px-2 text-base tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring/50 sm:text-sm"
      />
      <span className="block text-[10px] text-muted-foreground">
        가정값 {String(d[k])} {hint}
      </span>
    </label>
  );
  return (
    <form method="get" className="space-y-2 rounded-md border bg-muted/30 p-3">
      <input type="hidden" name="market" value={market} />
      <div className="text-xs font-medium">
        컷오프 (가정값){" "}
        <span className="font-normal text-muted-foreground">
          · &lsquo;다시 거르기&rsquo;는 이 화면만, &lsquo;설정에 저장&rsquo;은 {market === "kr" ? "한국" : "미국"} 시장 기본값으로 저장합니다. 어느 쪽이든 판정·기록·시장 폭은 바뀌지 않습니다 (판정의 &lsquo;유동성 부족&rsquo; 플래그는 가정값 기준 유지).
        </span>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {field("minBars", "최소 확정 일봉", "1", "개")}
        {field("minMarketRsPct", `시장 내 RS${FUNNEL_ASSUMED.rsWindow} 백분위 ≥`, "1", "")}
        {field("minTradingValue", `거래대금 20일 중앙값 ≥ (${market === "kr" ? "원" : "달러"})`, "any", `(${fmtValue(d.minTradingValue, market)})`)}
        {field("minValueRatio", "5일 평균 ÷ 20일 중앙값 ≥", "0.05", "")}
        {field("minSectorRsPct", "업종 내 RS 백분위 ≥", "1", "")}
        <label className="space-y-0.5 text-xs">
          <span className={cn("block text-muted-foreground", mark("allowedTypes"))}>허용 위치 유형 (쉼표)</span>
          <input
            name="allowedTypes"
            defaultValue={params.allowedTypes.join(",")}
            className="h-8 w-full rounded-md border border-input bg-transparent px-2 text-base outline-none focus-visible:ring-2 focus-visible:ring-ring/50 sm:text-sm"
          />
          <span className="block text-[10px] text-muted-foreground">가정값 {d.allowedTypes.join(",")}</span>
        </label>
        {field("maxAtrPct", "ATR% ≤", "0.5", "%")}
        {field("maxStopPct", "손절 후보까지 거리 ≤", "0.5", "%")}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm">
          다시 거르기
        </Button>
        {canSave && (
          <Button type="submit" size="sm" variant="outline" formAction={saveFunnelSettingsAction} formMethod="post">
            설정에 저장
          </Button>
        )}
        {fromQuery.length > 0 && (
          <Button asChild size="sm" variant="ghost">
            <a href="/screener">{savedKeys.length ? "내 설정값으로" : "가정값으로"}</a>
          </Button>
        )}
        {canSave && savedKeys.length > 0 && (
          <Button type="submit" size="sm" variant="ghost" formAction={resetFunnelSettingsAction} formMethod="post">
            저장한 컷오프 지우기
          </Button>
        )}
        <span className="text-[10px] text-muted-foreground">
          <span className="text-primary">파란 라벨</span> = 내 설정, <span className="text-warning">주황 라벨</span> = 이 화면만
          {!canSave && " · 저장하려면 로그인하세요"}
        </span>
      </div>
    </form>
  );
}
