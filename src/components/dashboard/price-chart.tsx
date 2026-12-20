"use client";

import { useMemo, useState } from "react";
import { CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { ChartPoint } from "@/lib/snapshot";
import { fmtPrice } from "@/lib/format";

const config = {
  c: { label: "종가", color: "var(--chart-1)" },
  sma20: { label: "20일선", color: "var(--chart-4)" },
  sma60: { label: "60일선", color: "var(--chart-2)" },
  sma200: { label: "200일선", color: "var(--chart-3)" },
} satisfies ChartConfig;

const RANGES = { "1M": 21, "3M": 63, "6M": 126, "1Y": 252 } as const;
type Range = keyof typeof RANGES;
const RANGE_LABEL: Record<Range, string> = { "1M": "1개월", "3M": "3개월", "6M": "6개월", "1Y": "1년" };

const day = (t: number) => new Date(t * 1000).toLocaleDateString("ko-KR", { month: "short", day: "numeric" });

export function PriceChart({ data }: { data: ChartPoint[] }) {
  const [range, setRange] = useState<Range>("6M");
  const rows = useMemo(() => data.slice(-RANGES[range]).map((d) => ({ ...d, date: day(d.t) })), [data, range]);

  return (
    <div className="space-y-3">
      <Tabs value={range} onValueChange={(v) => setRange(v as Range)}>
        <TabsList>
          {(Object.keys(RANGES) as Range[]).map((r) => (
            <TabsTrigger key={r} value={r}>
              {RANGE_LABEL[r]}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <ChartContainer config={config} className="aspect-auto h-[340px] w-full">
        <LineChart data={rows} margin={{ left: 4, right: 8, top: 8 }}>
          <CartesianGrid vertical={false} strokeDasharray="2 4" />
          <XAxis dataKey="date" tickLine={false} axisLine={false} minTickGap={40} fontSize={11} />
          <YAxis
            domain={["auto", "auto"]}
            tickLine={false}
            axisLine={false}
            width={56}
            fontSize={11}
            tickFormatter={(v: number) => fmtPrice(v, v > 1000 ? 0 : 2)}
          />
          <ChartTooltip content={<ChartTooltipContent indicator="line" />} />
          <ChartLegend content={<ChartLegendContent />} />
          <Line dataKey="c" stroke="var(--color-c)" strokeWidth={2} dot={false} isAnimationActive={false} />
          <Line dataKey="sma20" stroke="var(--color-sma20)" strokeWidth={1.5} dot={false} isAnimationActive={false} />
          <Line dataKey="sma60" stroke="var(--color-sma60)" strokeWidth={1.5} strokeDasharray="4 3" dot={false} isAnimationActive={false} />
          <Line dataKey="sma200" stroke="var(--color-sma200)" strokeWidth={1.5} strokeDasharray="1 3" dot={false} isAnimationActive={false} />
        </LineChart>
      </ChartContainer>
    </div>
  );
}
