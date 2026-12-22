"use client";

import { Bar, BarChart, CartesianGrid, Cell, LabelList, ReferenceLine, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip, type ChartConfig } from "@/components/ui/chart";
import { fmtPp } from "@/lib/format";

type Row = { name: string; etf: string; rs: number; score: number };


/** Diverging bars: each sector's excess return (%p) over the market benchmark for the chosen window. */
export function SectorChart({ rows, window, benchLabel }: { rows: Row[]; window: string; benchLabel: string }) {
  const config = { rs: { label: `${benchLabel} 대비 초과수익` } } satisfies ChartConfig;
  const data = [...rows].sort((a, b) => b.rs - a.rs);
  return (
    <ChartContainer config={config} className="aspect-auto h-[360px] w-full">
      <BarChart data={data} layout="vertical" margin={{ left: 0, right: 48 }} barCategoryGap={4}>
        <CartesianGrid horizontal={false} strokeDasharray="2 4" />
        <XAxis type="number" padding={{ left: 44 }} tickFormatter={(v: number) => fmtPp(v, 0)} tickLine={false} axisLine={false} fontSize={11} />
        <YAxis type="category" dataKey="name" width={112} tickLine={false} axisLine={false} fontSize={12} />
        <ReferenceLine x={0} className="stroke-muted-foreground" />
        <ChartTooltip
          cursor={{ fillOpacity: 0.08 }}
          content={({ active, payload }) => {
            if (!active || !payload?.length) return null;
            const r = payload[0].payload as Row;
            return (
              <div className="rounded-lg border bg-background px-3 py-2 text-xs shadow-md">
                <div className="font-medium">
                  {r.name} <span className="font-mono text-muted-foreground">{r.etf}</span>
                </div>
                <div className="tabular-nums">
                  {benchLabel} 대비 초과수익 {fmtPp(r.rs)} ({window})
                </div>
                <div className="text-muted-foreground tabular-nums">업종 점수 {r.score}/100 (가정값)</div>
              </div>
            );
          }}
        />
        <Bar dataKey="rs" radius={4} isAnimationActive={false}>
          {data.map((r) => (
            <Cell key={r.etf} fill={r.rs >= 0 ? "var(--color-up-mark)" : "var(--color-down-mark)"} />
          ))}
          <LabelList
            dataKey="rs"
            position="right"
            className="fill-foreground"
            fontSize={11}
            formatter={(v) => fmtPp(Number(v))}
          />
        </Bar>
      </BarChart>
    </ChartContainer>
  );
}
