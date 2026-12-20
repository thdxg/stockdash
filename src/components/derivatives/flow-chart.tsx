"use client";

import { useMemo, useState } from "react";
import { Bar, CartesianGrid, Cell, ComposedChart, Line, ReferenceLine, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip, type ChartConfig } from "@/components/ui/chart";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { FlowRow } from "@/lib/derivatives";

type Mode = "fut" | "spot";
type View = "daily" | "cum";

const MODE: Record<Mode, { flow: keyof FlowRow; price: keyof FlowRow; flowLabel: string; unit: string; priceLabel: string }> = {
  fut: { flow: "futForeign", price: "k200", flowLabel: "외국인 선물 순매수", unit: "계약", priceLabel: "코스피200" },
  spot: { flow: "spotForeign", price: "kospi", flowLabel: "외국인 현물 순매수", unit: "억원", priceLabel: "코스피" },
};

const config = {
  flow: { label: "외국인 순매수" },
  price: { label: "지수", color: "var(--chart-1)" },
} satisfies ChartConfig;

const short = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
const fmt = (n: number) => `${n > 0 ? "+" : ""}${Math.round(n).toLocaleString("ko-KR")}`;

/**
 * Foreign net buying (bars) against the index close (line). The cumulative view is the running
 * sum of daily flows over the shown window: a flow total, not a holding or open position.
 */
export function FlowChart({ rows }: { rows: FlowRow[] }) {
  const [mode, setMode] = useState<Mode>("fut");
  const [view, setView] = useState<View>("daily");
  const m = MODE[mode];

  const data = useMemo(() => {
    const out = [];
    let cum = 0;
    for (const r of rows) {
      const v = r[m.flow] as number | null;
      if (v != null) cum += v;
      out.push({
        date: r.date,
        label: short(r.date),
        flow: v,
        cum: v != null ? cum : null,
        price: r[m.price] as number | null,
        roll: r.roll,
      });
    }
    return out;
  }, [rows, m]);

  const rollDates = data.filter((d) => d.roll).map((d) => d.label);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Tabs value={mode} onValueChange={(v) => setMode(v as Mode)}>
          <TabsList>
            <TabsTrigger value="fut">선물 (계약)</TabsTrigger>
            <TabsTrigger value="spot">현물 (억원)</TabsTrigger>
          </TabsList>
        </Tabs>
        <Tabs value={view} onValueChange={(v) => setView(v as View)}>
          <TabsList>
            <TabsTrigger value="daily">일별</TabsTrigger>
            <TabsTrigger value="cum">기간 누적</TabsTrigger>
          </TabsList>
        </Tabs>
      </div>
      <ChartContainer config={config} className="aspect-auto h-[320px] w-full">
        <ComposedChart data={data} margin={{ left: 4, right: 4, top: 8 }}>
          <CartesianGrid vertical={false} strokeDasharray="2 4" />
          <XAxis dataKey="label" tickLine={false} axisLine={false} minTickGap={28} fontSize={11} />
          <YAxis
            yAxisId="flow"
            tickLine={false}
            axisLine={false}
            width={56}
            fontSize={11}
            tickFormatter={(v: number) => Math.round(v).toLocaleString("ko-KR")}
          />
          <YAxis
            yAxisId="price"
            orientation="right"
            domain={["auto", "auto"]}
            tickLine={false}
            axisLine={false}
            width={52}
            fontSize={11}
            tickFormatter={(v: number) => Math.round(v).toLocaleString("ko-KR")}
          />
          <ReferenceLine yAxisId="flow" y={0} className="stroke-muted-foreground" />
          {mode === "fut" &&
            rollDates.map((d) => (
              <ReferenceLine
                key={d}
                yAxisId="flow"
                x={d}
                strokeDasharray="3 3"
                className="stroke-muted-foreground"
                label={{ value: "월물 교체", position: "insideTopLeft", fontSize: 10, className: "fill-muted-foreground" }}
              />
            ))}
          <ChartTooltip
            cursor={{ fillOpacity: 0.06 }}
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null;
              const r = payload[0].payload as (typeof data)[number];
              return (
                <div className="rounded-lg border bg-background px-3 py-2 text-xs shadow-md">
                  <div className="font-medium">{r.date}</div>
                  <div className="tabular-nums">
                    {m.flowLabel}: {r.flow != null ? `${fmt(r.flow)} ${m.unit}` : "미확인"}
                  </div>
                  {view === "cum" && r.cum != null && (
                    <div className="tabular-nums text-muted-foreground">
                      기간 누적: {fmt(r.cum)} {m.unit}
                    </div>
                  )}
                  <div className="tabular-nums text-muted-foreground">
                    {m.priceLabel}: {r.price != null ? r.price.toLocaleString("ko-KR", { maximumFractionDigits: 2 }) : "—"}
                  </div>
                  {r.roll && mode === "fut" && <div className="text-muted-foreground">근월물 교체일</div>}
                </div>
              );
            }}
          />
          {view === "daily" ? (
            <Bar yAxisId="flow" dataKey="flow" radius={2} isAnimationActive={false}>
              {data.map((d) => (
                <Cell
                  key={d.date}
                  fill={(d.flow ?? 0) >= 0 ? "var(--color-up-mark)" : "var(--color-down-mark)"}
                />
              ))}
            </Bar>
          ) : (
            <Line
              yAxisId="flow"
              dataKey="cum"
              stroke="var(--chart-2)"
              strokeWidth={2}
              dot={false}
              connectNulls
              isAnimationActive={false}
            />
          )}
          <Line
            yAxisId="price"
            dataKey="price"
            stroke="var(--color-price)"
            strokeWidth={1.5}
            dot={false}
            isAnimationActive={false}
          />
        </ComposedChart>
      </ChartContainer>
      <p className="text-xs text-muted-foreground">
        막대: {m.flowLabel} (왼쪽 축, {m.unit}, 빨강 = 순매수 · 파랑 = 순매도) · 선: {m.priceLabel} 종가 (오른쪽 축).
        {view === "cum" && " 기간 누적은 화면에 보이는 기간의 일별 순매수 합계이며 보유 잔고나 포지션이 아닙니다."}
        {mode === "spot" && " 외국인 현물은 코스피 시장 전체 기준이라 코스피200 지수와 모집단이 다릅니다."}
      </p>
    </div>
  );
}
