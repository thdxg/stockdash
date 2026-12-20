"use client";

import { useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { SectorAnalysis } from "@/lib/analysis";
import { fmtPct } from "@/lib/format";
import { Delta } from "./delta";
import { SectorChart } from "./sector-chart";
import { ScoreMeter, StanceBadge } from "./signal-badge";

export function SectorSection({ sectors, benchLabel }: { sectors: SectorAnalysis[]; benchLabel: string }) {
  const [win, setWin] = useState<"1m" | "3m">("3m");
  const [view, setView] = useState<"chart" | "table">("chart");
  const rows = sectors.map((s) => ({
    name: s.name,
    etf: s.etf,
    score: s.score,
    rs: (win === "1m" ? s.rs1m : s.rs3m) ?? 0,
  }));

  return (
    <Card>
      <CardHeader>
        <CardTitle>섹터 순환</CardTitle>
        <CardDescription>
          자금이 어디로 흐르는지 보여줍니다: 각 섹터 ETF의 {benchLabel} 대비 수익률(상대 강도)과, 모멘텀·추세·시장 폭·RSI를
          종합한 점수로 섹터 순위를 매깁니다 (표 참고).
        </CardDescription>
        <div className="flex flex-wrap gap-2 pt-2">
          <Tabs value={win} onValueChange={(v) => setWin(v as "1m" | "3m")}>
            <TabsList>
              <TabsTrigger value="1m">1개월</TabsTrigger>
              <TabsTrigger value="3m">3개월</TabsTrigger>
            </TabsList>
          </Tabs>
          <Tabs value={view} onValueChange={(v) => setView(v as "chart" | "table")}>
            <TabsList>
              <TabsTrigger value="chart">차트</TabsTrigger>
              <TabsTrigger value="table">표</TabsTrigger>
            </TabsList>
          </Tabs>
        </div>
      </CardHeader>
      <CardContent>
        {view === "chart" ? (
          <SectorChart rows={rows} window={win.toUpperCase()} benchLabel={benchLabel} />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-8">#</TableHead>
                <TableHead>섹터</TableHead>
                <TableHead>투자의견</TableHead>
                <TableHead>점수</TableHead>
                <TableHead className="text-right">1일</TableHead>
                <TableHead className="text-right">1개월</TableHead>
                <TableHead className="text-right">3개월</TableHead>
                <TableHead className="text-right">{benchLabel} 대비 3개월</TableHead>
                <TableHead className="text-right">시장 폭</TableHead>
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
                    <StanceBadge stance={s.stance} />
                  </TableCell>
                  <TableCell>
                    <ScoreMeter score={s.score} />
                  </TableCell>
                  <TableCell className="text-right"><Delta value={s.change1d} /></TableCell>
                  <TableCell className="text-right"><Delta value={s.change1m} /></TableCell>
                  <TableCell className="text-right"><Delta value={s.change3m} /></TableCell>
                  <TableCell className="text-right"><Delta value={s.rs3m} /></TableCell>
                  <TableCell className="text-right tabular-nums">{fmtPct(s.breadth, 0, false)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
