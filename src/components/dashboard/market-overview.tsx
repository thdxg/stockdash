import type { MarketTile } from "@/lib/snapshot";
import { fmtPrice } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Delta } from "./delta";

/**
 * Terminal-style quote strip: one bordered panel split into cells.
 * Direction is carried by arrow + sign as well as color.
 */
export function MarketOverview({ tiles }: { tiles: MarketTile[] }) {
  return (
    <div
      role="list"
      aria-label="주요 지수·자산 시세"
      className="grid grid-cols-2 gap-px overflow-hidden rounded-lg bg-border ring-1 ring-border sm:grid-cols-3 lg:grid-cols-5 2xl:grid-cols-10"
    >
      {tiles.map((t) => (
        <QuoteCell key={t.symbol} t={t} />
      ))}
    </div>
  );
}

function QuoteCell({ t }: { t: MarketTile }) {
  const price = t.kind === "rate" ? `${fmtPrice(t.price)}%` : fmtPrice(t.price, t.price > 1000 ? 0 : 2);
  return (
    <div role="listitem" className="flex min-w-0 flex-col gap-1 bg-card px-3 py-2">
      <div className="flex items-baseline justify-between gap-2">
        <span className="truncate text-xs font-medium">{t.label}</span>
        <span className="num truncate text-[10px] text-muted-foreground">{t.symbol}</span>
      </div>
      <div className="flex items-baseline justify-between gap-2">
        <span className="num text-[15px] font-semibold tracking-tight">{price}</span>
        <Delta value={t.change1d} digits={2} className="num text-xs font-medium" />
      </div>
      <div className="flex items-end gap-2">
        <MiniSpark data={t.spark} label={`${t.label} 30거래일 추이`} />
        <span className="shrink-0 text-[10px] leading-none text-muted-foreground">
          1M <Delta value={t.change1m} className="num text-[10px] [&_svg]:hidden" />
        </span>
      </div>
    </div>
  );
}

/** 30-bar sparkline with a dotted reference at the first close. */
function MiniSpark({ data, label }: { data: number[]; label: string }) {
  if (data.length < 2) return <div className="h-7 flex-1" />;
  const w = 100;
  const h = 28;
  const min = Math.min(...data);
  const max = Math.max(...data);
  const span = max - min || 1;
  const y = (v: number) => h - 2 - ((v - min) / span) * (h - 4);
  const pts = data.map((v, i) => `${((i / (data.length - 1)) * w).toFixed(2)},${y(v).toFixed(2)}`);
  const up = data[data.length - 1] >= data[0];
  const base = y(data[0]).toFixed(2);
  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      preserveAspectRatio="none"
      className={cn("h-7 min-w-0 flex-1", up ? "text-up-mark" : "text-down-mark")}
      role="img"
      aria-label={`${label}: ${up ? "상승" : "하락"}`}
    >
      <polygon points={`0,${h} ${pts.join(" ")} ${w},${h}`} fill="currentColor" opacity={0.08} />
      <line x1={0} x2={w} y1={base} y2={base} stroke="var(--muted-foreground)" strokeOpacity={0.5} strokeDasharray="2 3" vectorEffect="non-scaling-stroke" strokeWidth={1} />
      <polyline
        points={pts.join(" ")}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        vectorEffect="non-scaling-stroke"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  );
}
