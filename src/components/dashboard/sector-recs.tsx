import { isKrxCode, primaryLabel } from "@/lib/markets";
import Link from "next/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { SectorAnalysis, StockAnalysis } from "@/lib/analysis";
import { Delta } from "./delta";
import { AssumptionTag, DecisionBadge, PositionBadge, ScoreMeter, StanceBadge } from "./signal-badge";

/** Top-ranked sectors (가정값 score) with their members, decision first. */
export function SectorRecs({ sectors, stocks }: { sectors: SectorAnalysis[]; stocks: StockAnalysis[] }) {
  const top = sectors.slice(0, 3);
  return (
    <div className="grid gap-4 md:grid-cols-3">
      {top.map((s) => {
        const best = stocks.filter((x) => x.sectorId === s.id).slice(0, 3);
        return (
          <Card key={s.id}>
            <CardHeader>
              <CardDescription className="flex items-center justify-between">
                <span>업종 {s.rank}위 · {s.etf}</span>
                <StanceBadge stance={s.stance} />
              </CardDescription>
              <CardTitle className="flex items-center gap-2 text-lg">
                {s.name} <PositionBadge position={s.position} />
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1">
                  <ScoreMeter score={s.score} />
                  <AssumptionTag />
                </span>
                <span className="text-xs text-muted-foreground">
                  60일 <Delta value={s.change3m} className="text-xs" />
                </span>
              </div>
              <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">
                {s.reasons.slice(0, 3).map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
              <div className="space-y-1 border-t pt-3">
                <div className="text-xs font-medium text-muted-foreground">업종 내 종목 (판정 순)</div>
                {best.map((b) => (
                  <Link
                    key={b.symbol}
                    href={`/stock/${encodeURIComponent(b.symbol)}`}
                    className="-mx-2 flex items-center justify-between rounded-md px-2 py-1 hover:bg-muted"
                  >
                    <span>
                      <span className={isKrxCode(b.symbol) ? "font-medium" : "font-mono font-medium"}>{primaryLabel(b)}</span>{" "}
                      <DecisionBadge decision={b.decision.decision} marketOverride={b.decision.marketOverride} />
                    </span>
                    <ScoreMeter score={b.score} />
                  </Link>
                ))}
              </div>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
