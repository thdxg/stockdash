import Link from "next/link";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { StockAnalysis } from "@/lib/analysis";
import { isKrxCode, primaryLabel, priceDigits } from "@/lib/markets";
import { fmtNum, fmtPrice } from "@/lib/format";
import { Delta } from "./delta";
import { ScoreMeter, SignalBadge } from "./signal-badge";

/** Compact list used by the movers tabs. `extra` adds one metric column. */
export function StockTable({
  stocks,
  extra,
}: {
  stocks: StockAnalysis[];
  extra?: { label: string; render: (s: StockAnalysis) => React.ReactNode };
}) {
  if (!stocks.length) return <p className="py-6 text-center text-sm text-muted-foreground">오늘은 해당하는 종목이 없습니다.</p>;
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>종목</TableHead>
          <TableHead className="text-right">현재가</TableHead>
          <TableHead className="text-right">1일</TableHead>
          {extra && <TableHead className="text-right">{extra.label}</TableHead>}
          <TableHead className="hidden text-right sm:table-cell">RSI</TableHead>
          <TableHead className="hidden sm:table-cell">점수</TableHead>
          <TableHead>신호</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {stocks.map((s) => (
          <TableRow key={s.symbol}>
            <TableCell>
              <Link href={`/stock/${encodeURIComponent(s.symbol)}`} className="hover:underline">
                <span className={isKrxCode(s.symbol) ? "font-medium" : "font-mono font-medium"}>{primaryLabel(s)}</span>
                <span className="ml-2 hidden text-xs text-muted-foreground sm:inline">{s.sectorName}</span>
              </Link>
            </TableCell>
            <TableCell className="text-right tabular-nums">{fmtPrice(s.price, priceDigits(s.currency))}</TableCell>
            <TableCell className="text-right"><Delta value={s.change1d} /></TableCell>
            {extra && <TableCell className="text-right tabular-nums">{extra.render(s)}</TableCell>}
            <TableCell className="hidden text-right tabular-nums sm:table-cell">{fmtNum(s.rsi, 0)}</TableCell>
            <TableCell className="hidden sm:table-cell"><ScoreMeter score={s.score} /></TableCell>
            <TableCell><SignalBadge signal={s.signal} /></TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
