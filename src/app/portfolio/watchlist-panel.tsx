"use client";

import Link from "next/link";
import { useActionState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Calculator, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ResultMessage } from "@/components/portfolio/form-bits";
import { fmtPx, tone } from "@/components/portfolio/fmt";
import { addToWatchlistForm, removeFromWatchlist } from "@/app/watchlist-actions";
import type { WatchItem } from "@/lib/portfolio-types";

export type WatchRow = WatchItem & { price: number | null; changePct: number | null; currency: string; quoteName: string };

export function WatchlistPanel({ rows }: { rows: WatchRow[] }) {
  const [state, action, pending] = useActionState(addToWatchlistForm, null);
  return (
    <div className="space-y-3">
      {/* React resets the uncontrolled inputs after the action completes. */}
      <form action={action} className="flex flex-wrap gap-2">
        <Input name="symbol" placeholder="종목 코드 (AAPL, 005930.KS)" className="w-48" required />
        <Input name="note" placeholder="메모 (관찰 이유·재검토 조건)" className="min-w-40 flex-1" />
        <Button type="submit" size="default" variant="secondary" disabled={pending}>
          <Plus /> 추가
        </Button>
      </form>
      <ResultMessage state={state} />
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">관심 종목이 없습니다.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>종목</TableHead>
              <TableHead className="text-right">현재가</TableHead>
              <TableHead className="text-right">전일 대비</TableHead>
              <TableHead>메모</TableHead>
              <TableHead className="w-20" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((w) => (
              <TableRow key={w.symbol}>
                <TableCell>
                  <Link href={`/stock/${encodeURIComponent(w.symbol)}`} className="font-medium hover:underline">
                    {w.name || w.quoteName || w.symbol}
                  </Link>
                  <span className="ml-1.5 text-xs text-muted-foreground">{w.symbol}</span>
                </TableCell>
                <TableCell className="text-right tabular-nums">{fmtPx(w.price, w.currency)}</TableCell>
                <TableCell className={`text-right tabular-nums ${tone(w.changePct)}`}>
                  {w.changePct != null ? `${w.changePct > 0 ? "+" : ""}${w.changePct.toFixed(2)}%` : "—"}
                </TableCell>
                <TableCell className="max-w-64 truncate text-xs text-muted-foreground" title={w.note}>
                  {w.note}
                </TableCell>
                <TableCell className="text-right">
                  <div className="flex justify-end gap-1">
                    <Button asChild variant="ghost" size="icon-xs" title="포지션 계산기">
                      <Link href={`/portfolio?calc=${encodeURIComponent(w.symbol)}#calculator`}>
                        <Calculator />
                      </Link>
                    </Button>
                    <RemoveButton symbol={w.symbol} />
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}

function RemoveButton({ symbol }: { symbol: string }) {
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      title="관심 종목에서 제거"
      disabled={pending}
      onClick={() =>
        start(async () => {
          await removeFromWatchlist(symbol);
          router.refresh();
        })
      }
    >
      <X />
    </Button>
  );
}
