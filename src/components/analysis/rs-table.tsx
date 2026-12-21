import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { RS_WINDOWS, type StockAnalysis } from "@/lib/analysis";
import { fmtNum, fmtPct, fmtPp } from "@/lib/format";

/**
 * Relative strength by window (ch12). Excess return (%p), ratio change (%) and
 * universe percentile are different measures and get separate columns.
 */
export function RsTable({ a, inUniverse }: { a: StockAnalysis; inUniverse: boolean }) {
  return (
    <div className="space-y-2">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>기간</TableHead>
            <TableHead className="text-right" title="종목 자체 수익률 (같은 기간). RS가 양수여도 이 값이 음수면 가격은 하락 중">
              절대 수익
            </TableHead>
            <TableHead className="text-right" title="(R_종목 − R_기준) × 100">
              초과수익
            </TableHead>
            <TableHead className="text-right" title="(P_t/P_t−n) / (B_t/B_t−n) − 1">
              비율 변화
            </TableHead>
            <TableHead className="text-right" title="추적 유니버스 내 같은 기간 수익률 백분위">
              백분위 (N)
            </TableHead>
            <TableHead className="text-right" title={`업종 ETF ${a.sectorEtf ?? ""} 대비 초과수익`}>
              업종 대비
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {RS_WINDOWS.map((w) => (
            <TableRow key={w}>
              <TableCell className="tabular-nums">{w}거래일</TableCell>
              <TableCell className="text-right tabular-nums">{fmtPct(a.rs[w].abs ?? null)}</TableCell>
              <TableCell className="text-right tabular-nums">
                {fmtPp(a.rs[w].excess)}
                {(a.rs[w].excess ?? 0) > 0 && (a.rs[w].abs ?? 0) < 0 && (
                  <span
                    className="ml-1 rounded bg-chart-4/15 px-1 text-[10px] text-chart-4"
                    title="시장보다 덜 하락했을 뿐 가격은 하락 중입니다. RS 양수 ≠ 수익 (제12·25장)"
                  >
                    RS≠수익
                  </span>
                )}
              </TableCell>
              <TableCell className="text-right tabular-nums">{fmtPct(a.rs[w].ratio)}</TableCell>
              <TableCell className="text-right tabular-nums">
                {a.rsPct[w] == null ? "—" : `${fmtNum(a.rsPct[w], 0)} (${a.rsN[w]})`}
              </TableCell>
              <TableCell className="text-right tabular-nums">{fmtPp(a.rsSector?.[w].excess)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <p className="text-xs text-muted-foreground">
        기준: {a.benchmarkLabel}
        {a.sectorEtf ? ` · 업종: ${a.sectorEtf}` : ""}. 상대강도(RS)는 RSI가 아닙니다. 기간이 모자라면 결측(—)이며 비례 환산하지 않습니다.
        {!inUniverse && " 추적 유니버스 밖 종목이라 백분위가 없습니다."} RS가 양수여도 절대 수익이 음수일 수 있습니다.
      </p>
    </div>
  );
}
