import { isKrxCode, primaryLabel } from "@/lib/markets";
import Link from "next/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { SIGNAL_KO, type SectorAnalysis, type StockAnalysis } from "@/lib/analysis";
import { Delta } from "./delta";
import { ScoreMeter, StanceBadge } from "./signal-badge";

/** The recommended fields: top-ranked sectors with their best stocks. */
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
                <span>섹터 {s.rank}위 · {s.etf}</span>
                <StanceBadge stance={s.stance} />
              </CardDescription>
              <CardTitle className="text-lg">{s.name}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <div className="flex items-center justify-between">
                <ScoreMeter score={s.score} />
                <span className="text-xs text-muted-foreground">
                  3개월 <Delta value={s.change3m} className="text-xs" />
                </span>
              </div>
              <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">
                {s.reasons.slice(0, 3).map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
              <div className="space-y-1 border-t pt-3">
                <div className="text-xs font-medium text-muted-foreground">섹터 내 추천 종목</div>
                {best.map((b) => (
                  <Link
                    key={b.symbol}
                    href={`/stock/${encodeURIComponent(b.symbol)}`}
                    className="-mx-2 flex items-center justify-between rounded-md px-2 py-1 hover:bg-muted"
                  >
                    <span>
                      <span className={isKrxCode(b.symbol) ? "font-medium" : "font-mono font-medium"}>{primaryLabel(b)}</span>{" "}
                      <span className="text-xs text-muted-foreground">{SIGNAL_KO[b.signal]}</span>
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
