import { AlertTriangle, CircleHelp } from "lucide-react";
import { cn } from "@/lib/utils";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { AssumptionTag } from "./signal-badge";
import { Sparkline } from "./sparkline";
import type { MacroContext } from "@/lib/macro";
import { CHANGE_WINDOWS, type ContextFlag, type MacroStat } from "@/lib/macro/rules";

// Macro context (outside the book): observed facts only. No direction is
// forecast and nothing here changes the chart-layer decisions.

const fmtVal = (s: MacroStat) => (s.last == null ? "—" : s.last.toLocaleString("ko-KR", { maximumFractionDigits: s.digits, minimumFractionDigits: Math.min(s.digits, 2) }));

function fmtChange(s: MacroStat, x: number | null) {
  if (x == null || !Number.isFinite(x)) return "—";
  const sign = x > 0 ? "+" : x < 0 ? "−" : "";
  return s.unit === "yield" ? `${sign}${Math.abs(x).toFixed(0)}bp` : `${sign}${Math.abs(x).toFixed(1)}%`;
}

function MaDots({ s }: { s: MacroStat }) {
  return (
    <span className="inline-flex gap-1">
      {([20, 60, 200] as const).map((p) => {
        const a = s.above[p];
        return (
          <span
            key={p}
            title={a == null ? `${p}일선 계산 불가 (데이터 ${s.sessions}개)` : `${p}일선 ${a ? "위" : "아래"} (${p}일 평균 ${s.sma[p]?.toFixed(s.digits)})`}
            className={cn(
              "inline-flex h-4 min-w-7 items-center justify-center rounded-sm px-0.5 text-[10px] leading-none tabular-nums",
              a == null ? "bg-muted text-muted-foreground" : a ? "bg-up/10 text-up" : "bg-down/10 text-down",
            )}
          >
            {p}
            {a == null ? "·" : a ? "↑" : "↓"}
          </span>
        );
      })}
    </span>
  );
}

const FLAG_STYLE: Record<ContextFlag["status"], { label: string; cls: string }> = {
  raised: { label: "켜짐", cls: "border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-400" },
  clear: { label: "꺼짐", cls: "border-border text-muted-foreground" },
  unknown: { label: "미확인", cls: "border-dashed border-border text-muted-foreground" },
};

export function FlagList({ flags, compact }: { flags: ContextFlag[]; compact?: boolean }) {
  return (
    <ul className={cn("grid gap-1.5", !compact && "sm:grid-cols-3")}>
      {flags.map((f) => {
        const st = FLAG_STYLE[f.status];
        return (
          <li key={f.id} className={cn("rounded-md border px-2 py-1.5 text-xs", st.cls)}>
            <div className="flex items-center gap-1.5 font-medium text-foreground">
              {f.status === "raised" ? (
                <AlertTriangle className="size-3.5 text-amber-600" aria-hidden />
              ) : f.status === "unknown" ? (
                <CircleHelp className="size-3.5" aria-hidden />
              ) : null}
              {f.label}
              <span className={cn("ml-auto rounded-sm border px-1 text-[10px]", st.cls)}>{st.label}</span>
            </div>
            {!compact && <p className="mt-0.5 text-[11px] text-muted-foreground">정의: {f.rule}</p>}
            <p className="text-[11px] tabular-nums text-muted-foreground">관찰: {f.observed}</p>
          </li>
        );
      })}
    </ul>
  );
}

export function MacroCard({ macro }: { macro: MacroContext }) {
  const failed = macro.stats.filter((s) => !s.ok);
  const latest = macro.stats.reduce<string | null>((m, s) => (s.lastDate && (!m || s.lastDate > m) ? s.lastDate : m), null);
  return (
    <Card>
      <CardHeader>
        <CardDescription className="flex flex-wrap items-center justify-between gap-2">
          <span>매크로 맥락 · 책 밖 레이어 (차트 판정에 영향 없음)</span>
          <AssumptionTag version={macro.version} />
        </CardDescription>
        <CardTitle className="text-base">금리 · 달러 · 신용 · 원자재 · 변동성</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <div className="overflow-x-auto rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>지표</TableHead>
                <TableHead className="text-right">최근값</TableHead>
                <TableHead>20·60·200일선</TableHead>
                {CHANGE_WINDOWS.map((w) => (
                  <TableHead key={w.key} className="text-right">
                    {w.label}
                  </TableHead>
                ))}
                <TableHead className="text-right" title="최근 252거래일 중 현재값 이하인 날의 비율">
                  1년 백분위
                </TableHead>
                <TableHead className="w-20">60일</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {macro.stats.map((s) => (
                <TableRow key={s.id}>
                  <TableCell className="whitespace-nowrap">
                    <div className="font-medium" title={s.note}>
                      {s.label}
                    </div>
                    <div className="text-[10px] text-muted-foreground">{s.ok ? s.lastDate : (s.error ?? "데이터 없음")}</div>
                  </TableCell>
                  <TableCell className="num text-right">{fmtVal(s)}</TableCell>
                  <TableCell>{s.ok ? <MaDots s={s} /> : "—"}</TableCell>
                  {CHANGE_WINDOWS.map((w) => (
                    <TableCell key={w.key} className="num text-right">
                      {fmtChange(s, s.change[w.key])}
                    </TableCell>
                  ))}
                  <TableCell className="num text-right" title={s.percentile1y == null ? `252거래일 미만 (${s.sessions}개)` : undefined}>
                    {s.percentile1y == null ? "—" : Math.round(s.percentile1y)}
                  </TableCell>
                  <TableCell className="w-20">
                    <Sparkline data={s.spark} className="h-5" label={`${s.label} 60일 추이`} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        <p className="text-[11px] text-muted-foreground">
          관찰 사실만 표시합니다 (방향 예측 아님). 변화: 금리는 bp 차이, 나머지는 % 변화 · 1주=5, 4주=20, 12주=60거래일 · 백분위 100 = 1년 중 최고 수준.
          HYG/IEF·HYG/LQD는 신용 스프레드의 대리지표(ETF 가격 비율)이며 실제 스프레드가 아닙니다. 색은 이평선 위(빨강)/아래(파랑) 위치일 뿐 좋고 나쁨이
          아닙니다.
          {macro.curve && (
            <>
              {" "}
              10년−2년 금리차 {macro.curve.value >= 0 ? "+" : "−"}
              {Math.abs(macro.curve.value).toFixed(2)}%p ({macro.curve.date}).
            </>
          )}
          {latest && <> 최근 데이터 {latest} (미국 날짜).</>}
        </p>
        <div className="space-y-1.5">
          <p className="flex items-center gap-2 text-xs font-medium">
            맥락 플래그 <AssumptionTag version={macro.version} />
          </p>
          <FlagList flags={macro.flags} />
          <p className="text-[11px] text-muted-foreground">
            플래그는 위험 예산(계좌별 노출·거래당 위험 배수)에만 쓰입니다. 매수 검토/관망/배제, A~F 유형, 관망 플래그는 바꾸지 않습니다. 미확인은 &lsquo;꺼짐&rsquo;이
            아닙니다.
          </p>
        </div>
        {failed.length > 0 && (
          <p className="flex items-center gap-1.5 text-[11px] text-warning">
            <AlertTriangle className="size-3" aria-hidden /> {failed.map((s) => s.label).join(", ")} 불러오기 실패
          </p>
        )}
        <p className="text-[10px] text-muted-foreground">출처: Yahoo Finance (^TNX, DX-Y.NYB, KRW=X, HYG, IEF, LQD, HG=F, GC=F, CL=F, ^VIX) · 네이버 증권 (미국 국채 2년)</p>
      </CardContent>
    </Card>
  );
}
