import { Card, CardContent } from "@/components/ui/card";
import type { MarketTile } from "@/lib/snapshot";
import { fmtPrice } from "@/lib/format";
import { Delta } from "./delta";
import { Sparkline } from "./sparkline";

export function MarketOverview({ tiles }: { tiles: MarketTile[] }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
      {tiles.map((t) => (
        <Card key={t.symbol} size="sm" className="gap-1 py-3">
          <CardContent className="space-y-1 px-3">
            <div className="flex items-baseline justify-between gap-2">
              <span className="truncate text-xs font-medium text-muted-foreground">{t.label}</span>
              <span className="font-mono text-[10px] text-muted-foreground">{t.symbol}</span>
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-lg font-semibold tabular-nums">
                {t.kind === "rate" ? `${fmtPrice(t.price)}%` : fmtPrice(t.price, t.price > 1000 ? 0 : 2)}
              </span>
              <Delta value={t.change1d} className="text-xs" />
            </div>
            <Sparkline data={t.spark} label={`${t.label} 30일 추이`} />
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
