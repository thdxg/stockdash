import Link from "next/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { StockAnalysis } from "@/lib/analysis";
import { isKrxCode, primaryLabel, priceDigits, secondaryLabel } from "@/lib/markets";
import { fmtPrice } from "@/lib/format";
import { Delta } from "./delta";
import { AssumptionTag, DecisionBadge, LeadershipBadge, PositionBadge, ProvisionalTag, ScoreMeter } from "./signal-badge";
import { Sparkline } from "./sparkline";
import { EventBadges } from "@/components/analysis/event-badges";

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
                <span className="flex items-center gap-1">
                  <PositionBadge position={s.position} />
                  <LeadershipBadge id={s.leadership.id} detail={s.leadership.detail} className="hidden sm:inline-flex" />
                  <DecisionBadge decision={s.decision.decision} marketOverride={s.decision.marketOverride} />
                </span>
              </CardDescription>
              <CardTitle className="flex items-baseline justify-between gap-2">
                <span className={isKrxCode(s.symbol) ? "truncate text-base" : "font-mono text-base"}>{primaryLabel(s)}</span>
                <span className="flex items-center gap-1 text-base tabular-nums">
                  {s.provisional && <ProvisionalTag />}
                  {fmtPrice(s.price, priceDigits(s.currency))}
                </span>
              </CardTitle>
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span className="truncate">{secondaryLabel(s)}</span>
                <Delta value={s.change1d} className="text-xs" />
              </div>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <Sparkline data={s.spark} label={`${primaryLabel(s)} 30일 추이`} />
              <EventBadges events={s.events} volWarning={s.volEventWarning} />
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1">
                  <ScoreMeter score={s.score} />
                  <AssumptionTag />
                </span>
                <span className="whitespace-nowrap text-xs text-muted-foreground" title={`유니버스 내 60일 수익률 백분위, N=${s.rsN[60]}`}>
                  RS60 {s.rsPct[60] == null ? "—" : `${Math.round(s.rsPct[60])}백분위`}
                </span>
              </div>
              <p className="text-xs">{s.decision.summary}</p>
              <ul className="list-disc space-y-0.5 pl-4 text-xs text-muted-foreground">
                {s.reasons.slice(0, 3).map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
              {s.decision.recheck[0] && <p className="text-xs text-chart-4">재검토 조건: {s.decision.recheck[0]}</p>}
              {s.risks[0] && <p className="text-xs text-down">주의: {s.risks[0]}</p>}
            </CardContent>
          </Card>
        </Link>
      ))}
    </div>
  );
}
