import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { fmtPct, fmtPp, fmtPrice } from "@/lib/format";
import { STRONG_REQUIRED, STRONG_SIGNALS, STRONG_SIGNAL_KO, STRONG_TIER_KO, type StrongPick } from "@/lib/strong/rules";
import { Delta } from "./delta";

/** 초기 후보 / 늦음: distance from the 60-session closing low. A label, not a filter. */
export function EarlyBadge({ pick, className }: { pick: StrongPick; className?: string }) {
  return (
    <Badge
      variant="outline"
      className={cn("border-transparent font-medium", pick.early ? "bg-up/15 text-up" : "bg-muted text-muted-foreground", className)}
      title={`60거래일 최저 종가 대비 ${fmtPct(pick.fromLow, 0)} (50% 이내면 초기 후보, 표시용 가정값)`}
    >
      {pick.early ? "초기 후보" : "늦음"}
    </Badge>
  );
}

const themeText = (p: StrongPick) => p.themes.join("·") || "테마 미확인";

/** Compact rows for the home page. */
export function StrongCompact({ picks }: { picks: StrongPick[] }) {
  return (
    <ul className="grid gap-x-6 sm:grid-cols-2">
      {picks.map((p) => (
        <li key={p.symbol} className="border-b last:border-b-0">
          <Link
            href={`/stock/${encodeURIComponent(p.symbol)}`}
            className="flex items-center justify-between gap-3 rounded-sm py-2 hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            <span className="min-w-0">
              <span className="flex items-center gap-1.5">
                <span className="truncate text-sm font-medium">{p.name}</span>
                <EarlyBadge pick={p} className="shrink-0" />
              </span>
              <span className="block truncate text-xs text-muted-foreground">
                {STRONG_TIER_KO[p.tier]} · {themeText(p)}
              </span>
            </span>
            <span className="shrink-0 text-right text-sm tabular-nums">
              {fmtPrice(p.close, 0)}
              <span className="block">
                <Delta value={p.dayChange} className="text-xs" />
              </span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

const mark = (v: boolean | null) => (v == null ? "미확인" : v ? "충족" : "미달");

/** Full table for one tier on /strong. */
export function StrongTable({ picks }: { picks: StrongPick[] }) {
  const reference = STRONG_SIGNALS.filter((k) => !(STRONG_REQUIRED as readonly string[]).includes(k));
  if (!picks.length) return <p className="py-6 text-center text-sm text-muted-foreground">필수 조건 5개를 모두 채운 종목이 없습니다.</p>;
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>종목 · 연관 테마</TableHead>
          <TableHead className="text-right">종가</TableHead>
          <TableHead className="text-right">1일</TableHead>
          <TableHead>위치</TableHead>
          <TableHead className="text-right">60일 저점 대비</TableHead>
          <TableHead className="text-right">거래대금</TableHead>
          <TableHead className="text-right">5일 시장 대비</TableHead>
          <TableHead className="text-right">20일 시장 대비</TableHead>
          {reference.map((k) => (
            <TableHead key={k} title={STRONG_SIGNAL_KO[k].label}>
              {STRONG_SIGNAL_KO[k].short}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {picks.map((p) => (
          <TableRow key={p.symbol}>
            <TableCell>
              <Link href={`/stock/${encodeURIComponent(p.symbol)}`} className="hover:underline">
                <span className="mr-1.5 text-xs text-muted-foreground tabular-nums">{p.rank}</span>
                <span className="font-medium">{p.name}</span>
              </Link>
              <span className="block text-xs text-muted-foreground">{themeText(p)}</span>
            </TableCell>
            <TableCell className="text-right tabular-nums">{fmtPrice(p.close, 0)}</TableCell>
            <TableCell className="text-right">
              <Delta value={p.dayChange} />
            </TableCell>
            <TableCell>
              <EarlyBadge pick={p} />
            </TableCell>
            <TableCell className="text-right tabular-nums">{fmtPct(p.fromLow, 0)}</TableCell>
            <TableCell className="text-right tabular-nums">{p.valueRatio.toFixed(1)}배</TableCell>
            <TableCell className="text-right tabular-nums">{fmtPp(p.excess5)}</TableCell>
            <TableCell className="text-right tabular-nums">{fmtPp(p.excess20)}</TableCell>
            {reference.map((k) => (
              <TableCell key={k} className={cn("text-xs", p.signals[k] !== true && "text-muted-foreground")}>
                {mark(p.signals[k])}
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
