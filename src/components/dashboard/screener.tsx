"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowDown, ArrowUp } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { SIGNAL_KO, type Signal, type StockAnalysis } from "@/lib/analysis";
import { isKrxCode, primaryLabel, priceDigits, secondaryLabel } from "@/lib/markets";
import { fmtNum, fmtPct, fmtPrice } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Delta } from "./delta";
import { ScoreMeter, SignalBadge } from "./signal-badge";

type Key = "symbol" | "price" | "change1d" | "change1m" | "change3m" | "changeYtd" | "rsi" | "fromHigh" | "score";

const COLS: { key: Key; label: string; align?: "right"; hide?: boolean; hideSm?: boolean }[] = [
  { key: "symbol", label: "종목" },
  { key: "price", label: "현재가", align: "right" },
  { key: "change1d", label: "1일", align: "right" },
  { key: "change1m", label: "1개월", align: "right", hide: true },
  { key: "change3m", label: "3개월", align: "right", hideSm: true },
  { key: "changeYtd", label: "연초 대비", align: "right", hide: true },
  { key: "rsi", label: "RSI", align: "right", hide: true },
  { key: "fromHigh", label: "고점 대비", align: "right", hide: true },
  { key: "score", label: "점수" },
];

const SIGNALS: Signal[] = ["Strong Buy", "Buy", "Hold", "Reduce", "Avoid"];

export function Screener({ stocks, sectors }: { stocks: StockAnalysis[]; sectors: { id: string; name: string }[] }) {
  const [sector, setSector] = useState("all");
  const [signal, setSignal] = useState<Signal | "all">("all");
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<{ key: Key; dir: 1 | -1 }>({ key: "score", dir: -1 });

  const rows = useMemo(() => {
    const query = q.trim().toLowerCase();
    return stocks
      .filter((s) => sector === "all" || s.sectorId === sector)
      .filter((s) => signal === "all" || s.signal === signal)
      .filter((s) => !query || s.symbol.toLowerCase().includes(query) || s.name.toLowerCase().includes(query))
      .sort((a, b) => {
        const av = a[sort.key];
        const bv = b[sort.key];
        if (av == null) return 1;
        if (bv == null) return -1;
        return (av < bv ? -1 : av > bv ? 1 : 0) * sort.dir;
      });
  }, [stocks, sector, signal, q, sort]);

  const selectCls =
    "h-8 rounded-md border border-input bg-transparent px-2 text-base outline-none sm:text-sm focus-visible:ring-2 focus-visible:ring-ring/50";

  return (
    <Card>
      <CardHeader>
        <CardTitle>종목 스크리너</CardTitle>
        <CardDescription>추적 중인 전체 {stocks.length}개 종목입니다. 열 제목을 누르면 정렬되고, 종목을 누르면 상세 분석을 볼 수 있습니다.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="티커 또는 종목명으로 검색"
            aria-label="티커 또는 종목명으로 검색"
            className={cn(selectCls, "w-full sm:w-56")}
          />
          <select aria-label="섹터" value={sector} onChange={(e) => setSector(e.target.value)} className={selectCls}>
            <option value="all">전체 섹터</option>
            {sectors.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <select
            aria-label="신호"
            value={signal}
            onChange={(e) => setSignal(e.target.value as Signal | "all")}
            className={selectCls}
          >
            <option value="all">전체 신호</option>
            {SIGNALS.map((s) => (
              <option key={s} value={s}>
                {SIGNAL_KO[s]}
              </option>
            ))}
          </select>
          <span className="ml-auto text-xs text-muted-foreground">{rows.length}개 표시</span>
        </div>
        <div className="max-h-[560px] overflow-auto rounded-md border">
          <Table>
            <TableHeader className="sticky top-0 z-10 bg-card">
              <TableRow>
                {COLS.map((c) => (
                  <TableHead key={c.key} className={cn(c.align === "right" && "text-right", c.hide && "hidden md:table-cell", c.hideSm && "hidden sm:table-cell")}>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="-mx-2 h-7 px-2"
                      onClick={() =>
                        setSort((s) => ({ key: c.key, dir: s.key === c.key ? ((-s.dir) as 1 | -1) : c.key === "symbol" ? 1 : -1 }))
                      }
                    >
                      {c.label}
                      {sort.key === c.key && (sort.dir === 1 ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />)}
                    </Button>
                  </TableHead>
                ))}
                <TableHead>신호</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((s) => (
                <TableRow key={s.symbol}>
                  <TableCell>
                    <Link href={`/stock/${encodeURIComponent(s.symbol)}`} className="hover:underline">
                      <div className={isKrxCode(s.symbol) ? "max-w-28 truncate font-medium sm:max-w-40" : "font-mono font-medium"}>{primaryLabel(s)}</div>
                      <div className="max-w-28 truncate text-xs text-muted-foreground sm:max-w-40">{secondaryLabel(s)}</div>
                    </Link>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{fmtPrice(s.price, priceDigits(s.currency))}</TableCell>
                  <TableCell className="text-right"><Delta value={s.change1d} /></TableCell>
                  <TableCell className="hidden text-right md:table-cell"><Delta value={s.change1m} /></TableCell>
                  <TableCell className="hidden text-right sm:table-cell"><Delta value={s.change3m} /></TableCell>
                  <TableCell className="hidden text-right md:table-cell"><Delta value={s.changeYtd} /></TableCell>
                  <TableCell className="hidden text-right tabular-nums md:table-cell">{fmtNum(s.rsi, 0)}</TableCell>
                  <TableCell className="hidden text-right tabular-nums md:table-cell">{fmtPct(s.fromHigh)}</TableCell>
                  <TableCell><ScoreMeter score={s.score} className="[&>div]:hidden sm:[&>div]:block" /></TableCell>
                  <TableCell><SignalBadge signal={s.signal} /></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </CardContent>
    </Card>
  );
}
