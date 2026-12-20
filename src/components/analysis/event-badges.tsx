import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { EventSummary } from "@/lib/analysis";
import { offsetLabel } from "@/lib/events/classify";
import { EVENT_KIND_KO, type CoverageStatus } from "@/lib/events/types";

const COVERAGE_KO: Record<CoverageStatus, string> = {
  checked: "공시 확인됨",
  partial: "공시 일부 미확인",
  unknown: "공시 미확인",
};

export function CoverageBadge({ status, className }: { status: CoverageStatus; className?: string }) {
  return (
    <Badge
      variant="outline"
      className={cn(
        "font-normal",
        status === "checked" ? "text-muted-foreground" : "border-dashed text-chart-4 border-chart-4/40",
        className,
      )}
      title={status === "checked" ? "이벤트·공시 소스가 응답함" : "미확인은 통과가 아닙니다. 주문 전 DART·KIND(미국은 EDGAR)에서 확인"}
    >
      {COVERAGE_KO[status]}
    </Badge>
  );
}

/**
 * Event / risk-group badges for one stock: events within the wait window,
 * the ch16 high-volatility warning, KRX risk tags that apply, and (optionally)
 * "공시 미확인" so an unchecked stock never looks passed.
 */
export function EventBadges({
  events,
  volWarning,
  showUnknown = true,
  className,
}: {
  events: EventSummary | null;
  volWarning: string | null;
  showUnknown?: boolean;
  className?: string;
}) {
  if (!events) return null;
  const risk = events.risk.filter((r) => r.state === "yes");
  const near = events.near[0];
  const unknown = events.coverage !== "checked";
  if (!near && !volWarning && risk.length === 0 && !(showUnknown && unknown)) return null;
  return (
    <span className={cn("inline-flex flex-wrap items-center gap-1", className)}>
      {near && (
        <Badge
          variant="outline"
          className="border-transparent bg-chart-4/15 font-medium text-chart-4"
          title={events.near.map((e) => `${e.date} ${EVENT_KIND_KO[e.kind]}: ${e.title} (${offsetLabel(e.offset)})`).join("\n")}
        >
          {EVENT_KIND_KO[near.kind]} {near.offset > 0 ? `D-${near.offset}` : "직후"}
        </Badge>
      )}
      {volWarning && (
        <Badge variant="outline" className="border-transparent bg-down/15 font-medium text-down" title={volWarning}>
          고변동+이벤트
        </Badge>
      )}
      {risk.map((r) => (
        <Badge
          key={r.id}
          variant="outline"
          className={cn(
            "font-medium",
            r.id === "halted" || r.id === "managed" || r.level === "risk" ? "border-down/40 text-down" : "text-muted-foreground",
          )}
          title={r.detail}
        >
          {r.id === "alert" && r.level ? { caution: "투자주의", warning: "투자경고", risk: "투자위험" }[r.level] : r.label}
        </Badge>
      ))}
      {showUnknown && unknown && <CoverageBadge status={events.coverage} />}
    </span>
  );
}
