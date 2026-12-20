import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { CoverageBadge } from "@/components/analysis/event-badges";
import { getEventsSafe } from "@/lib/events";
import { addDays, isMajor } from "@/lib/events/classify";
import { EVENT_KIND_KO, EVENT_SOURCE_KO, type StockEvent } from "@/lib/events/types";
import { ACCOUNT_LABEL, type Position } from "@/lib/portfolio-types";
import { cn } from "@/lib/utils";

/** Recent major filings shown next to upcoming events (calendar days, 이벤트 가정값 v1). */
const RECENT_DAYS = 10;

const TZ = { kr: "Asia/Seoul", us: "America/New_York" } as const;

function EventLine({ e, upcoming }: { e: StockEvent; upcoming: boolean }) {
  const body = (
    <>
      <span className="num text-muted-foreground">{e.date}</span>{" "}
      <Badge variant="outline" className={cn("h-5 font-normal", isMajor(e.kind) ? "border-chart-4/40 text-chart-4" : "text-muted-foreground")}>
        {EVENT_KIND_KO[e.kind]}
      </Badge>{" "}
      {e.title}
      <span className="text-muted-foreground"> · {EVENT_SOURCE_KO[e.source]}{upcoming && e.scheduled ? " · 예정" : ""}</span>
    </>
  );
  return (
    <li className="text-xs">
      {e.url ? (
        <a href={e.url} target="_blank" rel="noreferrer" className="hover:underline">
          {body}
        </a>
      ) : (
        body
      )}
    </li>
  );
}

/**
 * Upcoming events and recent major filings of the open positions (outside the
 * book: facts only). "공시 미확인" is shown as such, never as "nothing".
 */
export async function HoldingEvents({ positions }: { positions: Position[] }) {
  const uniq = [...new Map(positions.map((p) => [p.symbol, p])).values()];
  if (uniq.length === 0) {
    return (
      <Card>
        <CardContent className="py-4 text-sm text-muted-foreground">보유 종목이 없습니다.</CardContent>
      </Card>
    );
  }
  const byMarket = await Promise.all(
    (["kr", "us"] as const).map((m) =>
      getEventsSafe(
        m,
        uniq.filter((p) => p.market === m).map((p) => ({ symbol: p.symbol, name: p.name || p.symbol, bars: null })),
      ),
    ),
  );
  const events = { ...byMarket[0], ...byMarket[1] };
  const rows = uniq.map((p) => {
    const today = new Date().toLocaleDateString("en-CA", { timeZone: TZ[p.market] });
    const ev = events[p.symbol];
    const upcoming = (ev?.events ?? []).filter((e) => e.date >= today).sort((a, b) => (a.date < b.date ? -1 : 1));
    const recent = (ev?.events ?? []).filter((e) => e.date < today && e.date >= addDays(today, -RECENT_DAYS) && isMajor(e.kind));
    const accounts = [...new Set(positions.filter((x) => x.symbol === p.symbol).map((x) => ACCOUNT_LABEL[x.accountId]))];
    return { p, ev, upcoming, recent, accounts };
  });
  // Stocks with something upcoming first, then unchecked ones, then the rest.
  rows.sort(
    (a, b) =>
      Number(b.upcoming.length > 0) - Number(a.upcoming.length > 0) ||
      Number(b.ev?.coverage.status !== "checked") - Number(a.ev?.coverage.status !== "checked"),
  );

  return (
    <Card>
      <CardContent className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>종목</TableHead>
              <TableHead>다가오는 이벤트</TableHead>
              <TableHead>최근 {RECENT_DAYS}일 주요 공시</TableHead>
              <TableHead>위험군</TableHead>
              <TableHead>확인 상태</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map(({ p, ev, upcoming, recent, accounts }) => (
              <TableRow key={p.symbol} className="align-top">
                <TableCell>
                  <Link href={`/stock/${encodeURIComponent(p.symbol)}`} className="font-medium hover:underline">
                    {p.name || p.symbol}
                  </Link>
                  <div className="text-xs text-muted-foreground">
                    {p.symbol} · {accounts.join(", ")}
                  </div>
                </TableCell>
                <TableCell className="min-w-56 whitespace-normal">
                  {upcoming.length ? (
                    <ul className="space-y-1">
                      {upcoming.slice(0, 4).map((e, i) => (
                        <EventLine key={i} e={e} upcoming />
                      ))}
                    </ul>
                  ) : (
                    <span className="text-xs text-muted-foreground">
                      {ev?.coverage.status === "checked" ? "알려진 예정 일정 없음" : "미확인 (없음이 아님)"}
                    </span>
                  )}
                </TableCell>
                <TableCell className="min-w-56 whitespace-normal">
                  {recent.length ? (
                    <ul className="space-y-1">
                      {recent.slice(0, 4).map((e, i) => (
                        <EventLine key={i} e={e} upcoming={false} />
                      ))}
                    </ul>
                  ) : (
                    <span className="text-xs text-muted-foreground">{ev?.coverage.status === "checked" ? "없음" : "미확인"}</span>
                  )}
                </TableCell>
                <TableCell className="whitespace-normal">
                  <div className="flex flex-wrap gap-1">
                    {(ev?.risk ?? [])
                      .filter((r) => r.state !== "no")
                      .map((r) => (
                        <Badge
                          key={r.id}
                          variant="outline"
                          title={r.detail}
                          className={cn("font-normal", r.state === "yes" ? "border-down/40 text-down" : "border-dashed text-muted-foreground")}
                        >
                          {r.label}
                          {r.state === "unknown" ? " 미확인" : ""}
                        </Badge>
                      ))}
                    {p.market === "us" && <span className="text-xs text-muted-foreground">—</span>}
                  </div>
                </TableCell>
                <TableCell className="whitespace-normal">
                  {ev && <CoverageBadge status={ev.coverage.status} />}
                  <div className="mt-1 max-w-64 text-[11px] text-muted-foreground">{ev?.coverage.note}</div>
                  <div className="mt-1 flex flex-wrap gap-x-2 text-[11px]">
                    {(ev?.links ?? []).slice(0, 2).map((l) => (
                      <a key={l.url} href={l.url} target="_blank" rel="noreferrer" className="underline">
                        {l.label}
                      </a>
                    ))}
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
