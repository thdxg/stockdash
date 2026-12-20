import { cn } from "@/lib/utils";

/** Tiny 30-day trend line, colored by net direction over the window. */
export function Sparkline({ data, className, label }: { data: number[]; className?: string; label?: string }) {
  if (data.length < 2) return null;
  const w = 100;
  const h = 32;
  const min = Math.min(...data);
  const max = Math.max(...data);
  const span = max - min || 1;
  const pts = data
    .map((v, i) => `${((i / (data.length - 1)) * w).toFixed(2)},${(h - 2 - ((v - min) / span) * (h - 4)).toFixed(2)}`)
    .join(" ");
  const up = data[data.length - 1] >= data[0];
  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      preserveAspectRatio="none"
      className={cn("h-8 w-full", up ? "text-up-mark" : "text-down-mark", className)}
      role="img"
      aria-label={label ?? `30-day trend ${up ? "up" : "down"}`}
    >
      <polyline points={pts} fill="none" stroke="currentColor" strokeWidth={2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}
