import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import { cn } from "@/lib/utils";
import { fmtPct } from "@/lib/format";

/** A signed change with an arrow, so direction never relies on color alone. */
export function Delta({ value, className, digits = 1 }: { value: number | null; className?: string; digits?: number }) {
  if (value == null) return <span className={cn("text-muted-foreground", className)}>—</span>;
  const Icon = value > 0 ? ArrowUpRight : value < 0 ? ArrowDownRight : Minus;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-0.5 tabular-nums",
        value > 0 ? "text-up" : value < 0 ? "text-down" : "text-muted-foreground",
        className,
      )}
    >
      <Icon className="size-3.5 shrink-0" aria-hidden />
      {fmtPct(value, digits)}
    </span>
  );
}
