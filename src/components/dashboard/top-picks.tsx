import Link from "next/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { StockAnalysis } from "@/lib/analysis";
import { isKrxCode, primaryLabel, priceDigits, secondaryLabel } from "@/lib/markets";
import { fmtPrice } from "@/lib/format";
import { Delta } from "./delta";
import { ScoreMeter, SignalBadge } from "./signal-badge";
import { Sparkline } from "./sparkline";

export function TopPicks({ stocks }: { stocks: StockAnalysis[] }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {stocks.map((s, i) => (
        <Link key={s.symbol} href={`/stock/${encodeURIComponent(s.symbol)}`} className="group">
          <Card className="h-full transition-colors group-hover:ring-foreground/25">
            <CardHeader>
              <CardDescription className="flex items-center justify-between">
                <span>
                  #{i + 1} · {s.sectorName}
                </span>
                <SignalBadge signal={s.signal} />
              </CardDescription>
              <CardTitle className="flex items-baseline justify-between gap-2">
                <span className={isKrxCode(s.symbol) ? "truncate text-xl" : "font-mono text-xl"}>{primaryLabel(s)}</span>
                <span className="text-base tabular-nums">{fmtPrice(s.price, priceDigits(s.currency))}</span>
              </CardTitle>
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span className="truncate">{secondaryLabel(s)}</span>
                <Delta value={s.change1d} className="text-xs" />
              </div>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <Sparkline data={s.spark} label={`${primaryLabel(s)} 30일 추이`} />
              <div className="flex items-center justify-between">
                <ScoreMeter score={s.score} />
                <span className="text-xs text-muted-foreground">
                  3개월 <Delta value={s.change3m} className="text-xs" />
                </span>
              </div>
              <ul className="list-disc space-y-0.5 pl-4 text-xs text-muted-foreground">
                {s.reasons.slice(0, 3).map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
              {s.risks[0] && <p className="text-xs text-down">주의: {s.risks[0]}</p>}
            </CardContent>
          </Card>
        </Link>
      ))}
    </div>
  );
}
