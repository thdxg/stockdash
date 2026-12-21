"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useTheme } from "next-themes";
import type { IChartApi, ISeriesApi, MouseEventParams, Time, UTCTimestamp } from "lightweight-charts";
import { cn } from "@/lib/utils";

/** One daily bar. `t` is unix seconds; `provisional` marks an unfinished intraday bar. */
export type PriceChartPoint = {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
  sma20: number | null;
  sma60: number | null;
  sma200: number | null;
  provisional?: boolean;
};

/** Older close-only shape (snapshot.ts before the OHLC change). Accepted so pages keep compiling. */
type LegacyPoint = { t: number; close: number; volume: number; sma50?: number | null; sma200: number | null };

const RANGES = { "1M": 21, "3M": 63, "6M": 126, "1Y": 252, "2Y": 504 } as const;
type Range = keyof typeof RANGES;
const RANGE_LABEL: Record<Range, string> = { "1M": "1개월", "3M": "3개월", "6M": "6개월", "1Y": "1년", "2Y": "2년" };

const MAS = [
  { key: "sma20", label: "SMA 20", color: "--ma20", width: 1 },
  { key: "sma60", label: "SMA 60", color: "--ma60", width: 1 },
  { key: "sma200", label: "SMA 200", color: "--ma200", width: 2 },
] as const;
type MaKey = (typeof MAS)[number]["key"];

function normalize(data: (PriceChartPoint | LegacyPoint)[]): PriceChartPoint[] {
  return data.map((d) =>
    "o" in d
      ? d
      : { t: d.t, o: d.close, h: d.close, l: d.close, c: d.close, v: d.volume, sma20: null, sma60: null, sma200: d.sma200 },
  );
}

/** Resolve any CSS color (incl. oklch / color-mix / var) to rgba() the canvas library understands. */
function resolveColor(el: HTMLElement, cssVar: string, alpha = 1) {
  const probe = document.createElement("span");
  probe.style.color = `var(${cssVar})`;
  probe.style.display = "none";
  el.appendChild(probe);
  const computed = getComputedStyle(probe).color;
  probe.remove();
  const ctx = document.createElement("canvas").getContext("2d");
  if (!ctx) return computed;
  ctx.fillStyle = computed;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
  return `rgba(${r}, ${g}, ${b}, ${((a / 255) * alpha).toFixed(3)})`;
}

/** Swing high/low (좌우 N봉, ch05); unconfirmed points are 후보 and drawn hollow. */
export type ChartSwing = { t: number; kind: "high" | "low"; price: number; confirmed: boolean };

/** High-volume day (ch07): participation, marked under the bar with its multiple. */
export type ChartVolumeDay = { t: number; ratio: number };

/** A held position's exit line (ch27), drawn as a step line from entry. */
export type ChartOverlayLine = {
  key: string;
  label: string;
  /** CSS variable for the color, e.g. "--down-mark". */
  color: string;
  dashed?: boolean;
  points: { t: number; value: number }[];
};

const tzFor = (currency: string) => (currency === "KRW" ? "Asia/Seoul" : "America/New_York");

export function PriceChart({
  data: raw,
  currency: currencyProp,
  swings,
  overlay,
  volumeDays,
}: {
  data: PriceChartPoint[] | LegacyPoint[];
  currency?: string;
  swings?: ChartSwing[];
  overlay?: ChartOverlayLine[];
  volumeDays?: ChartVolumeDay[];
}) {
  const data = useMemo(() => normalize(raw), [raw]);
  const hasOhlc = raw.length > 0 && "o" in raw[0];
  // `currency` should always be passed; the guess only covers callers not yet updated.
  const currency = currencyProp ?? ((data.at(-1)?.c ?? 0) >= 10000 ? "KRW" : "USD");
  const digits = currency === "KRW" ? 0 : 2;
  const tz = tzFor(currency);

  const [range, setRange] = useState<Range>("6M");
  const [log, setLog] = useState(false);
  const [showTable, setShowTable] = useState(false);
  const [visible, setVisible] = useState<Record<MaKey, boolean>>({ sma20: true, sma60: true, sma200: true });
  const [showSwings, setShowSwings] = useState(true);
  const [showOverlay, setShowOverlay] = useState(true);
  const [showVolDays, setShowVolDays] = useState(true);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [tipSide, setTipSide] = useState<"left" | "right">("left");
  const { resolvedTheme } = useTheme();

  const box = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const maRefs = useRef<Partial<Record<MaKey, ISeriesApi<"Line">>>>({});
  const rangeRef = useRef(range);
  const logRef = useRef(log);
  const visibleRef = useRef(visible);
  useEffect(() => {
    rangeRef.current = range;
    logRef.current = log;
    visibleRef.current = visible;
  });

  const indexByTime = useMemo(() => new Map(data.map((d, i) => [d.t, i])), [data]);
  const fmt = useMemo(
    () => new Intl.NumberFormat("ko-KR", { minimumFractionDigits: digits, maximumFractionDigits: digits }),
    [digits],
  );
  const fmtVol = useMemo(() => new Intl.NumberFormat("ko-KR", { notation: "compact", maximumFractionDigits: 1 }), []);
  const fmtDate = useMemo(
    () => new Intl.DateTimeFormat("ko-KR", { timeZone: tz, year: "2-digit", month: "2-digit", day: "2-digit", weekday: "short" }),
    [tz],
  );

  // Build (or rebuild) the chart when data or theme changes.
  useEffect(() => {
    const el = box.current;
    if (!el || data.length === 0) return;
    let disposed = false;
    let chart: IChartApi | null = null;

    import("lightweight-charts").then((lc) => {
      if (disposed) return;
      const col = (v: string, a = 1) => resolveColor(el, v, a);
      const text = col("--muted-foreground");
      const grid = col("--border", 0.6);
      const up = col("--up-mark");
      const down = col("--down-mark");
      const warning = col("--warning");
      const md = new Intl.DateTimeFormat("ko-KR", { timeZone: tz, month: "numeric", day: "numeric" });
      const ym = new Intl.DateTimeFormat("ko-KR", { timeZone: tz, year: "numeric", month: "numeric" });

      chart = lc.createChart(el, {
        autoSize: true,
        layout: {
          background: { type: lc.ColorType.Solid, color: "transparent" },
          textColor: text,
          fontSize: 11,
          fontFamily: getComputedStyle(el).getPropertyValue("--font-mono") || "ui-monospace, monospace",
          attributionLogo: true,
          panes: { separatorColor: grid, separatorHoverColor: col("--ring", 0.3), enableResize: false },
        },
        localization: {
          locale: "ko-KR",
          timeFormatter: (t: Time) => fmtDate.format(new Date((t as number) * 1000)),
        },
        grid: { vertLines: { visible: false }, horzLines: { color: grid } },
        crosshair: {
          mode: lc.CrosshairMode.Normal,
          vertLine: { color: col("--muted-foreground", 0.6), labelBackgroundColor: col("--foreground") },
          horzLine: { color: col("--muted-foreground", 0.6), labelBackgroundColor: col("--foreground") },
        },
        rightPriceScale: {
          borderVisible: false,
          mode: logRef.current ? lc.PriceScaleMode.Logarithmic : lc.PriceScaleMode.Normal,
          scaleMargins: { top: 0.12, bottom: 0.04 },
        },
        timeScale: {
          borderVisible: false,
          rightOffset: 5,
          minBarSpacing: 1,
          tickMarkFormatter: (t: Time, type: number) =>
            (type <= lc.TickMarkType.Month ? ym : md).format(new Date((t as number) * 1000)),
        },
        handleScroll: { vertTouchDrag: false },
      });

      const time = (t: number) => t as UTCTimestamp;
      const priceFormat = { type: "custom" as const, formatter: (p: number) => fmt.format(p), minMove: digits ? 0.01 : 1 };
      if (!hasOhlc) {
        // Close-only data: a neutral line instead of flat dash "candles".
        const line = chart.addSeries(lc.LineSeries, {
          color: col("--chart-1"),
          lineWidth: 2,
          priceLineStyle: lc.LineStyle.Dotted,
          priceFormat,
        });
        line.setData(data.map((d) => ({ time: time(d.t), value: d.c })));
      }
      const candles = chart.addSeries(lc.CandlestickSeries, {
        visible: hasOhlc,
        upColor: up,
        downColor: down,
        borderUpColor: up,
        borderDownColor: down,
        wickUpColor: up,
        wickDownColor: down,
        priceLineVisible: true,
        priceLineStyle: lc.LineStyle.Dotted,
        priceFormat,
      });
      candles.setData(
        data.map((d) => {
          const isUp = d.c >= d.o;
          return d.provisional
            ? {
                time: time(d.t),
                open: d.o,
                high: d.h,
                low: d.l,
                close: d.c,
                // Hollow candle: an unfinished bar is not a confirmed close (ch09).
                color: "rgba(0,0,0,0)",
                borderColor: isUp ? up : down,
                wickColor: isUp ? up : down,
              }
            : { time: time(d.t), open: d.o, high: d.h, low: d.l, close: d.c };
        }),
      );
      const last = data[data.length - 1];
      type Marker = Parameters<typeof lc.createSeriesMarkers<Time>>[1] extends (infer M)[] | undefined ? M : never;
      const markers: Marker[] = [];
      if (showSwings && swings?.length) {
        const shown = new Set(data.map((d) => d.t));
        const sw = col("--muted-foreground", 0.9);
        for (const p of swings) {
          if (!shown.has(p.t)) continue;
          markers.push({
            time: time(p.t),
            position: p.kind === "high" ? "aboveBar" : "belowBar",
            shape: "circle",
            size: 0.6,
            color: p.confirmed ? sw : warning,
            text: p.confirmed ? "" : "후보",
          });
        }
      }
      if (showVolDays && volumeDays?.length) {
        const shown = new Set(data.map((d) => d.t));
        const vc = col("--chart-2", 0.95);
        for (const v of volumeDays) {
          if (!shown.has(v.t)) continue;
          markers.push({ time: time(v.t), position: "belowBar", shape: "square", size: 0.5, color: vc, text: `${v.ratio.toFixed(1)}×` });
        }
      }
      if (last.provisional) markers.push({ time: time(last.t), position: "aboveBar", shape: "arrowDown", color: warning, text: "잠정" });
      if (markers.length) lc.createSeriesMarkers(candles, markers.sort((a, b) => (a.time as number) - (b.time as number)));

      if (showOverlay && overlay?.length) {
        for (const o of overlay) {
          if (!o.points.some((p) => p.t >= data[0].t)) continue;
          const s = chart.addSeries(lc.LineSeries, {
            color: col(o.color),
            lineWidth: 2,
            lineStyle: o.dashed ? lc.LineStyle.Dashed : lc.LineStyle.Solid,
            lineType: lc.LineType.WithSteps,
            priceLineVisible: false,
            lastValueVisible: true,
            crosshairMarkerVisible: false,
            title: o.label,
            priceFormat,
          });
          // Only inside the chart's window: earlier points would stretch the time scale (entries before the window).
          const firstT = data[0].t;
          s.setData(o.points.filter((p) => p.t >= firstT).map((p) => ({ time: time(p.t), value: p.value })));
        }
      }

      maRefs.current = {};
      for (const ma of MAS) {
        const s = chart.addSeries(lc.LineSeries, {
          color: col(ma.color),
          lineWidth: ma.width,
          priceLineVisible: false,
          lastValueVisible: true,
          crosshairMarkerVisible: false,
          visible: visibleRef.current[ma.key],
          title: "",
          priceFormat,
        });
        s.setData(data.flatMap((d) => (d[ma.key] == null ? [] : [{ time: time(d.t), value: d[ma.key] as number }])));
        maRefs.current[ma.key] = s;
      }

      const vol = chart.addSeries(
        lc.HistogramSeries,
        {
          priceFormat: { type: "custom", formatter: (v: number) => fmtVol.format(v), minMove: 1 },
          priceLineVisible: false,
          lastValueVisible: false,
        },
        1,
      );
      vol.setData(
        data.map((d) => ({
          time: time(d.t),
          value: d.v,
          color: d.provisional ? col("--muted-foreground", 0.35) : d.c >= d.o ? col("--up-mark", 0.55) : col("--down-mark", 0.55),
        })),
      );
      vol.priceScale().applyOptions({ scaleMargins: { top: 0.15, bottom: 0 }, borderVisible: false });
      const panes = chart.panes();
      panes[0]?.setStretchFactor(0.78);
      panes[1]?.setStretchFactor(0.22);

      chart.subscribeCrosshairMove((p: MouseEventParams) => {
        if (p.time == null || !p.point) {
          setHoverIdx(null);
          return;
        }
        setHoverIdx(indexByTime.get(p.time as number) ?? null);
        setTipSide(p.point.x < el.clientWidth / 2 ? "right" : "left");
      });

      chartRef.current = chart;
      applyRange(chart, data.length, rangeRef.current);
    });

    return () => {
      disposed = true;
      chart?.remove();
      chartRef.current = null;
      maRefs.current = {};
    };
  }, [data, hasOhlc, resolvedTheme, digits, tz, fmt, fmtVol, fmtDate, indexByTime, swings, overlay, showSwings, showOverlay, volumeDays, showVolDays]);

  useEffect(() => {
    if (chartRef.current) applyRange(chartRef.current, data.length, range);
  }, [range, data.length]);

  useEffect(() => {
    chartRef.current?.priceScale("right").applyOptions({ mode: log ? 1 : 0 });
  }, [log]);

  useEffect(() => {
    for (const ma of MAS) maRefs.current[ma.key]?.applyOptions({ visible: visible[ma.key] });
  }, [visible]);

  if (data.length === 0) {
    return <p className="py-16 text-center text-sm text-muted-foreground">차트 데이터가 없습니다</p>;
  }

  const idx = hoverIdx ?? data.length - 1;
  const bar = data[idx];
  const prev = idx > 0 ? data[idx - 1] : null;
  const chg = prev ? bar.c / prev.c - 1 : null;
  const hovering = hoverIdx != null;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div role="radiogroup" aria-label="기간" className="inline-flex h-7 items-center rounded-md bg-muted p-0.5">
          {(Object.keys(RANGES) as Range[]).map((r) => (
            <button
              key={r}
              type="button"
              role="radio"
              aria-checked={range === r}
              aria-label={RANGE_LABEL[r]}
              onClick={() => setRange(r)}
              className={cn(
                "num h-full rounded-[5px] px-2 text-[11px] font-medium transition-colors",
                range === r ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {r}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-1" aria-label="이동평균 표시">
          {MAS.map((ma) => (
            <button
              key={ma.key}
              type="button"
              aria-pressed={visible[ma.key]}
              onClick={() => setVisible((v) => ({ ...v, [ma.key]: !v[ma.key] }))}
              className={cn(
                "inline-flex h-7 items-center gap-1.5 rounded-md border px-2 text-[11px] transition-colors",
                visible[ma.key] ? "text-foreground" : "text-muted-foreground line-through opacity-60",
              )}
            >
              <span aria-hidden className="h-0.5 w-3 rounded-full" style={{ background: `var(${ma.color})`, height: ma.width + 1 }} />
              {ma.label}
            </button>
          ))}
        </div>
        <div className="ml-auto flex items-center gap-1">
          {!!swings?.length && (
            <button
              type="button"
              aria-pressed={showSwings}
              onClick={() => setShowSwings((v) => !v)}
              title="스윙 고점·저점 (좌우 N봉, 가정값). 노란 점은 오른쪽 봉이 다 지나지 않은 후보"
              className={cn(
                "h-7 rounded-md border px-2 text-[11px] transition-colors",
                showSwings ? "border-foreground/40 bg-accent font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              스윙
            </button>
          )}
          {!!volumeDays?.length && (
            <button
              type="button"
              aria-pressed={showVolDays}
              onClick={() => setShowVolDays((v) => !v)}
              title="대량거래일: 직전 20일 거래량 중앙값의 일정 배수 이상 (가정값). 참여 증가일 뿐 매집·분산의 증거가 아님"
              className={cn(
                "h-7 rounded-md border px-2 text-[11px] transition-colors",
                showVolDays ? "border-foreground/40 bg-accent font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              대량거래
            </button>
          )}
          {!!overlay?.length && (
            <button
              type="button"
              aria-pressed={showOverlay}
              onClick={() => setShowOverlay((v) => !v)}
              title="보유 포지션의 청산 기준선 (손절가·추적선)"
              className={cn(
                "h-7 rounded-md border px-2 text-[11px] transition-colors",
                showOverlay ? "border-foreground/40 bg-accent font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              청산 기준선
            </button>
          )}
          <button
            type="button"
            aria-pressed={log}
            onClick={() => setLog((l) => !l)}
            title="로그 눈금: 같은 비율의 변화가 같은 높이로 보입니다 (장기 차트 왜곡 보정)"
            className={cn(
              "h-7 rounded-md border px-2 text-[11px] transition-colors",
              log ? "border-foreground/40 bg-accent font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            로그
          </button>
          <button
            type="button"
            aria-pressed={showTable}
            onClick={() => setShowTable((s) => !s)}
            className={cn(
              "h-7 rounded-md border px-2 text-[11px] transition-colors",
              showTable ? "border-foreground/40 bg-accent font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            표
          </button>
        </div>
      </div>

      <div className="relative">
        {/* Crosshair readout: follows the hovered bar, defaults to the latest bar; flips sides to stay clear of the cursor. */}
        <div
          aria-live="off"
          className={cn(
            "mb-1 rounded-md border bg-popover/90 px-2 py-1.5 text-[11px] leading-tight sm:pointer-events-none sm:absolute sm:top-1 sm:z-10 sm:mb-0 sm:max-w-[calc(100%-4.5rem)] sm:shadow-sm sm:backdrop-blur-sm",
            hovering && tipSide === "right" ? "sm:right-16" : "sm:left-1",
          )}
        >
          <div className="flex items-center gap-2">
            <span className="num font-medium">{fmtDate.format(new Date(bar.t * 1000))}</span>
            {bar.provisional && (
              <span className="rounded-sm bg-warning/15 px-1 text-[10px] font-semibold text-warning ring-1 ring-warning/40">장중 잠정</span>
            )}
            {chg != null && (
              <span className={cn("num font-medium", chg > 0 ? "text-up" : chg < 0 ? "text-down" : "text-muted-foreground")}>
                {chg > 0 ? "▲" : chg < 0 ? "▼" : "–"} {chg > 0 ? "+" : ""}
                {(chg * 100).toFixed(2)}%
              </span>
            )}
          </div>
          {hasOhlc && (
            <dl className="num mt-1 grid grid-cols-[repeat(4,auto)] gap-x-2 gap-y-0.5 sm:grid-cols-[repeat(8,auto)]">
              {(
                [
                  ["시", bar.o],
                  ["고", bar.h],
                  ["저", bar.l],
                  ["종", bar.c],
                ] as const
              ).map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="text-muted-foreground">{k}</dt>
                  <dd className="text-right">{fmt.format(v)}</dd>
                </div>
              ))}
            </dl>
          )}
          {!hasOhlc && (
            <p className="num mt-1">
              <span className="text-muted-foreground">종 </span>
              {fmt.format(bar.c)}
            </p>
          )}
          <div className="num mt-0.5 flex flex-wrap gap-x-2.5">
            <span>
              <span className="text-muted-foreground">거래량 </span>
              {fmtVol.format(bar.v)}
            </span>
            {MAS.filter((m) => visible[m.key]).map((m) => (
              <span key={m.key} className="inline-flex items-center gap-1">
                <span aria-hidden className="inline-block h-0.5 w-2 rounded-full" style={{ background: `var(${m.color})` }} />
                <span className="text-muted-foreground">{m.key.replace("sma", "")}</span>
                {bar[m.key] != null ? fmt.format(bar[m.key] as number) : "—"}
              </span>
            ))}
          </div>
        </div>
        <div
          ref={box}
          role="img"
          aria-label={`일봉 캔들 차트, ${data.length}개 봉. 마지막 종가 ${fmt.format(data[data.length - 1].c)}${data[data.length - 1].provisional ? " (장중 잠정)" : ""}`}
          className="h-[300px] w-full sm:h-[440px]"
        />
      </div>
      <p className="text-[10px] text-muted-foreground">
        일봉 · 빨강 상승 / 파랑 하락 (한국식) · 속이 빈 봉은 장중 잠정(확정 종가 아님) · 이동평균은 종가 단순이동평균(SMA)
        {!!swings?.length && " · 점 = 스윙 고점(위)·저점(아래), 노란 점은 미확정 후보"}
        {!!volumeDays?.length && showVolDays && " · 네모 = 대량거래일(중앙값 대비 배수, 참여 증가 — 매집 아님)"}
        {!!overlay?.length && showOverlay && ` · ${overlay.map((o) => o.label).join("·")}: 보유 포지션 청산 기준선 (종가 기준)`}
        {!hasOhlc && " · 시고저 데이터 없음: 종가만 표시"}
      </p>
      {showTable && <BarTable data={data} fmt={fmt} fmtVol={fmtVol} fmtDate={fmtDate} />}
    </div>
  );
}

function applyRange(chart: IChartApi, n: number, range: Range) {
  const bars = RANGES[range];
  if (bars >= n) chart.timeScale().fitContent();
  else chart.timeScale().setVisibleLogicalRange({ from: n - bars - 0.5, to: n - 1 + 5 });
}

function BarTable({
  data,
  fmt,
  fmtVol,
  fmtDate,
}: {
  data: PriceChartPoint[];
  fmt: Intl.NumberFormat;
  fmtVol: Intl.NumberFormat;
  fmtDate: Intl.DateTimeFormat;
}) {
  const rows = data.slice(-30).reverse();
  return (
    <div className="max-h-72 overflow-auto rounded-md border">
      <table className="num w-full text-[11px]">
        <caption className="sr-only">최근 30거래일 시세</caption>
        <thead className="sticky top-0 bg-muted text-muted-foreground">
          <tr>
            {["일자", "시가", "고가", "저가", "종가", "거래량", "SMA20", "SMA60", "SMA200"].map((h) => (
              <th key={h} scope="col" className="px-2 py-1 text-right font-medium first:text-left">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((d, r) => {
            const prevC = rows[r + 1]?.c ?? d.o;
            return (
            <tr key={d.t} className="border-t">
              <td className="px-2 py-0.5 whitespace-nowrap">
                {fmtDate.format(new Date(d.t * 1000))}
                {d.provisional && <span className="ml-1 text-warning">잠정</span>}
              </td>
              {[d.o, d.h, d.l, d.c].map((v, i) => (
                <td key={i} className={cn("px-2 py-0.5 text-right", i === 3 && (d.c > prevC ? "text-up" : d.c < prevC ? "text-down" : ""))}>
                  {fmt.format(v)}
                </td>
              ))}
              <td className="px-2 py-0.5 text-right">{fmtVol.format(d.v)}</td>
              {[d.sma20, d.sma60, d.sma200].map((v, i) => (
                <td key={i} className="px-2 py-0.5 text-right text-muted-foreground">
                  {v == null ? "—" : fmt.format(v)}
                </td>
              ))}
            </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
