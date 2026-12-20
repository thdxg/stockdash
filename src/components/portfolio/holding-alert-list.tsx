import { cn } from "cn";
import { ALERT_KIND_KO, type HoldingAlert } from "@/lib/alerts/holding-alerts";

const TONE: Record<HoldingAlert["severity"], string> = {
  high: "border-destructive/50 bg-destructive/5",
  medium: "border-amber-500/50 bg-amber-500/5",
  low: "border-border",
};

/** The same events the notification stage will send (holdingAlerts), listed on the page. */
export function HoldingAlertList({ alerts }: { alerts: HoldingAlert[] }) {
  if (!alerts.length)
    return <p className="text-xs text-muted-foreground">점검 이벤트 없음: 청산 기준 도달·재검토·보유 판단 조건 충족·점검일 모두 해당 없음.</p>;
  return (
    <ul className="grid gap-2 md:grid-cols-2">
      {alerts.map((a) => (
        <li key={a.key} className={cn("rounded-lg border p-2 text-xs", TONE[a.severity])}>
          <p className="font-medium">
            <span className="text-muted-foreground">[{ALERT_KIND_KO[a.kind]}]</span> {a.title}
          </p>
          <ul className="mt-0.5 text-muted-foreground">
            {a.details.map((d) => (
              <li key={d}>· {d}</li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}
