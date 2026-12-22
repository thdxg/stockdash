"use client";

import { useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { SectorAnalysis } from "@/lib/analysis";
import { fmtPp } from "@/lib/format";

import { Delta } from "./delta";
import { SectorChart } from "./sector-chart";
import { AssumptionTag, PositionBadge, ScoreMeter, StanceBadge } from "./signal-badge";

type Win = 5 | 20 | 60;

export function SectorSection({ sectors, benchLabel }: { sectors: SectorAnalysis[]; benchLabel: string }) {
  const [win, setWin] = useState<Win>(60);
  const [view, setView] = useState<"chart" | "table">("chart");
  const rows = sectors.map((s) => ({
    name: s.name,
    etf: s.etf,
    score: s.score,
    rs: s.rs[win].excess ?? 0,
  }));

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          업종 상대강도 <AssumptionTag />
        </CardTitle>
        <CardDescription>
          각 업종 ETF의 {benchLabel} 대비 초과수익(%p = (R_업종 − R_기준) × 100, 확정 종가 기준)입니다. 업종 순위 점수는 상대강도(20·60일),
          ETF 위치 유형, 편입 종목 참여도(B20·B60), 60일선 기울기를 합친 가정값이며, 업종 강세는 매수 이유가 아니라 다음 단계로
          넘어갈 이유입니다.
        </CardDescription>
        <div className="flex flex-wrap gap-2 pt-2">
          <Tabs value={String(win)} onValueChange={(v) => setWin(Number(v) as Win)}>
            <TabsList>
              <TabsTrigger value="5">5거래일</TabsTrigger>
              <TabsTrigger value="20">20거래일</TabsTrigger>
              <TabsTrigger value="60">60거래일</TabsTrigger>
            </TabsList>
          </Tabs>
          <Tabs value={view} onValueChange={(v) => setView(v as "chart" | "table")}>
            <TabsList>
              <TabsTrigger value="chart">차트</TabsTrigger>
              <TabsTrigger value="table">표</TabsTrigger>
            </TabsList>
          </Tabs>
        </div>
        {win === 5 && (
          <p className="pt-1 text-xs text-muted-foreground">
            5거래일만 강한 업종은 관찰 단계입니다. 20·60거래일 상대강도와 편입 종목 참여도(B20·B60)가 함께 개선되는지 확인하세요. 5거래일
            값은 업종 점수에 반영되지 않습니다.
          </p>
        )}
      </CardHeader>
      <CardContent>
        {view === "chart" ? (
          <SectorChart rows={rows} window={`${win}거래일`} benchLabel={benchLabel} />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-8">#</TableHead>
                <TableHead>업종</TableHead>
                <TableHead>위치</TableHead>
                <TableHead>순위 구분</TableHead>
                <TableHead title="가정값·미검증">점수*</TableHead>
                <TableHead className="text-right">1일</TableHead>
                <TableHead className="text-right">20일</TableHead>
                <TableHead className="text-right">60일</TableHead>
                <TableHead className="text-right">초과수익 5일</TableHead>
                <TableHead className="text-right">초과수익 20일</TableHead>
                <TableHead className="text-right">초과수익 60일</TableHead>
                <TableHead className="text-right" title="편입 종목 중 종가 ≥ 20·60·200일선 비율">B20 / B60 / B200</TableHead>
                <TableHead className="text-right" title="거래대금(20일 합) 상위 1종목이 업종 전체에서 차지하는 비율. 높으면 업종 강세가 한 종목 효과일 수 있음 (제32장)">
                  상위 1종목 집중도
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {sectors.map((s) => (
                <TableRow key={s.id}>
                  <TableCell className="text-muted-foreground tabular-nums">{s.rank}</TableCell>
                  <TableCell>
                    <Tooltip>
                      <TooltipTrigger className="text-left">
                        <span className="font-medium">{s.name}</span>{" "}
                        <span className="font-mono text-xs text-muted-foreground">{s.etf}</span>
                      </TooltipTrigger>
                      <TooltipContent side="right" className="max-w-xs">
                        <ul className="list-disc space-y-0.5 pl-4">
                          {s.reasons.map((r) => (
                            <li key={r}>{r}</li>
                          ))}
                        </ul>
                      </TooltipContent>
                    </Tooltip>
                  </TableCell>
                  <TableCell>
                    <PositionBadge position={s.position} />
                  </TableCell>
                  <TableCell>
                    <StanceBadge stance={s.stance} />
                  </TableCell>
                  <TableCell>
                    <ScoreMeter score={s.score} />
                  </TableCell>
                  <TableCell className="text-right"><Delta value={s.change1d} /></TableCell>
                  <TableCell className="text-right"><Delta value={s.change1m} /></TableCell>
                  <TableCell className="text-right"><Delta value={s.change3m} /></TableCell>
                  <TableCell className="text-right tabular-nums">{fmtPp(s.rs[5].excess)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmtPp(s.rs[20].excess)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmtPp(s.rs[60].excess)}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {[s.breadth.b20, s.breadth.b60, s.breadth.b200]
                      .map((b) => (b.value == null ? "—" : `${Math.round(b.value * 100)}%`))
                      .join(" / ")}
                    <span className="ml-1 text-xs text-muted-foreground">N={s.breadth.universe}</span>
                  </TableCell>
                  <TableCell className="text-right tabular-nums" title={s.concentration ? `${s.concentration.name} (${s.concentration.symbol})` : undefined}>
                    {s.concentration ? (
                      <span className={s.concentration.concentrated ? "font-medium text-chart-4" : undefined}>
                        {Math.round(s.concentration.share * 100)}%
                        <span className="ml-1 max-w-24 truncate text-xs text-muted-foreground">{s.concentration.name || s.concentration.symbol}</span>
                      </span>
                    ) : (
                      "—"
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
