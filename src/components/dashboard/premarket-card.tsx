import { cn } from "@/lib/utils";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { AssumptionTag, ProvisionalTag } from "./signal-badge";
import { KR } from "@/lib/universe-kr";
import { LINK_STATUS_KO, type LinkStatus, PREMARKET_ASSUMED, type Premarket, US_KR_LINKS } from "@/lib/premarket/rules";
import { fmtDateTime } from "@/lib/format";

// 장전 3문장 (Korean home): outside the book. The US → KR link table is a 가정값
// hypothesis; confirmation compares the linked Korean sector ETF with KODEX 200.

const STATUS_CLS: Record<LinkStatus, string> = {
  waiting: "border-dashed text-muted-foreground",
  confirmed: "border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  contradicted: "border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-400",
  unclear: "text-muted-foreground",
  nodata: "border-dashed text-muted-foreground",
};

const sectorName = (id: string) => KR.sectors.find((s) => s.id === id)?.name ?? id;

export function PremarketCard({ p }: { p: Premarket & { generatedAt: number; errors: string[] } }) {
  const phaseText =
    p.kr.phase === "before"
      ? "한국 장 시작 전: 확인 대기"
      : p.kr.phase === "intraday"
        ? `한국 ${p.kr.date} 장중`
        : `한국 ${p.kr.date} 마감`;
  return (
    <Card>
      <CardHeader>
        <CardDescription className="flex flex-wrap items-center justify-between gap-2">
          <span>장전 3문장 · 책 밖 레이어 (가설, 예측 아님)</span>
          <span className="flex items-center gap-1.5">
            {p.kr.phase === "intraday" && <ProvisionalTag />}
            <AssumptionTag version={p.version} />
          </span>
        </CardDescription>
        <CardTitle className="text-base">전날 미국 → 오늘 한국 업종</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <ol className="list-decimal space-y-1 pl-5">
          {p.sentences.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ol>

        {p.links.length > 0 && (
          <div className="overflow-x-auto rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>한국 업종</TableHead>
                  <TableHead>가설</TableHead>
                  <TableHead>근거 (미국)</TableHead>
                  <TableHead className="text-right" title="업종 ETF 당일 등락 − KODEX 200 당일 등락">
                    KODEX 200 대비
                  </TableHead>
                  <TableHead>{phaseText}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {p.links.map((l) => (
                  <TableRow key={l.sectorId}>
                    <TableCell className="font-medium">{l.sectorName}</TableCell>
                    <TableCell className={l.expected === "strong" ? "text-up" : "text-down"}>{l.expected === "strong" ? "상대 강세" : "상대 약세"}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{l.from.join(", ")}</TableCell>
                    <TableCell className="num text-right">
                      {l.relative == null ? "—" : `${l.relative > 0 ? "+" : l.relative < 0 ? "−" : ""}${Math.abs(l.relative).toFixed(2)}%p`}
                    </TableCell>
                    <TableCell>
                      <span className={cn("rounded-sm border px-1.5 py-0.5 text-[11px]", STATUS_CLS[l.status])}>{LINK_STATUS_KO[l.status]}</span>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        {p.conflicts.length > 0 && (
          <p className="text-xs text-muted-foreground">강·약 양쪽에 연결돼 가설에서 뺀 업종: {p.conflicts.join(", ")}</p>
        )}
        <p className="text-[11px] text-muted-foreground">
          강·약 업종 = 섹터 ETF 전일 등락 − S&P 500(SPY) 등락 상위·하위 {PREMARKET_ASSUMED.topN}개 (확정 종가). 확인 = 연결된 한국 업종 ETF가 KODEX 200보다 가설
          방향으로 {PREMARKET_ASSUMED.confirmBandPp}%p 이상, 불일치 = 반대 방향 {PREMARKET_ASSUMED.confirmBandPp}%p 이상, 그 사이는 불분명. 장중 값은 잠정입니다.
          한 번의 확인·불일치는 연결이 맞거나 틀렸다는 증거가 아닙니다. 차트 판정(매수 검토/관망/배제)에는 쓰이지 않습니다.
        </p>
        <details className="text-xs">
          <summary className="cursor-pointer text-muted-foreground">미국 업종 → 한국 업종 연결표 (가정값, src/lib/premarket/rules.ts에서 수정)</summary>
          <div className="mt-2 overflow-x-auto rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>미국 ETF</TableHead>
                  <TableHead>연결된 한국 업종</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {US_KR_LINKS.map((l) => (
                  <TableRow key={l.us.symbol}>
                    <TableCell>{l.us.label}</TableCell>
                    <TableCell>{l.kr.length ? l.kr.map(sectorName).join(", ") : <span className="text-muted-foreground">연결 없음</span>}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </details>
        <p className="text-[10px] text-muted-foreground">
          미국 {p.usDate ?? "—"} 확정 종가 (Yahoo) · 한국 업종 ETF 네이버 증권 · 계산 {fmtDateTime(p.generatedAt / 1000)}
          {p.errors.length > 0 && ` · ${p.errors.length}개 종목 불러오기 실패`}
        </p>
      </CardContent>
    </Card>
  );
}
