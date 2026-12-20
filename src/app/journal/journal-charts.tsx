"use client";

import { Area, Bar, BarChart, CartesianGrid, Cell, ComposedChart, Line, ReferenceLine, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";

export type EquityPoint = { label: string; equity: number; drawdown: number };

const eqConfig = {
  equity: { label: "누적 평가(원화 환산)", color: "var(--chart-1)" },
  drawdown: { label: "고점 대비 낙폭", color: "var(--down-mark)" },
} satisfies ChartConfig;

const krw = (v: number) => `${Math.round(v).toLocaleString("ko-KR")}`;

/** Realized equity after each closed trade (start = implied starting equity, or 0 = cumulative P/L). */
export function EquityCurve({ data }: { data: EquityPoint[] }) {
  return (
    <ChartContainer config={eqConfig} className="aspect-auto h-[260px] w-full">
      <ComposedChart data={data} margin={{ left: 4, right: 4, top: 8 }}>
        <CartesianGrid vertical={false} strokeDasharray="2 4" />
        <XAxis dataKey="label" tickLine={false} axisLine={false} minTickGap={24} fontSize={11} />
        <YAxis yAxisId="eq" domain={["auto", "auto"]} tickLine={false} axisLine={false} width={72} fontSize={11} tickFormatter={krw} />
        <YAxis yAxisId="dd" orientation="right" tickLine={false} axisLine={false} width={44} fontSize={11} tickFormatter={(v: number) => `${v.toFixed(0)}%`} />
        <ChartTooltip
          content={
            <ChartTooltipContent
              formatter={(value, name) => (
                <span className="tabular-nums">
                  {name === "drawdown" ? `낙폭 ${Number(value).toFixed(1)}%` : `${krw(Number(value))}원`}
                </span>
              )}
            />
          }
        />
        <Area yAxisId="dd" dataKey="drawdown" type="stepAfter" fill="var(--color-drawdown)" fillOpacity={0.12} stroke="none" isAnimationActive={false} />
        <Line yAxisId="eq" dataKey="equity" type="linear" stroke="var(--color-equity)" strokeWidth={2} dot={data.length < 40} isAnimationActive={false} />
      </ComposedChart>
    </ChartContainer>
  );
}

const rConfig = { count: { label: "거래 수" } } satisfies ChartConfig;

/** Distribution of realized R multiples in 1R buckets. Red = gain, blue = loss (Korean convention). */
export function RHistogram({ data }: { data: { bucket: string; lo: number; count: number }[] }) {
  return (
    <ChartContainer config={rConfig} className="aspect-auto h-[220px] w-full">
      <BarChart data={data} margin={{ left: 0, right: 4, top: 8 }}>
        <CartesianGrid vertical={false} strokeDasharray="2 4" />
        <XAxis dataKey="bucket" tickLine={false} axisLine={false} fontSize={11} interval={0} />
        <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={28} fontSize={11} />
        <ReferenceLine x="0~1R" stroke="var(--border)" />
        <ChartTooltip content={<ChartTooltipContent hideIndicator />} />
        <Bar dataKey="count" radius={[3, 3, 0, 0]} isAnimationActive={false}>
          {data.map((d) => (
            <Cell key={d.bucket} fill={d.lo >= 0 ? "var(--up-mark)" : "var(--down-mark)"} />
          ))}
        </Bar>
      </BarChart>
    </ChartContainer>
  );
}
