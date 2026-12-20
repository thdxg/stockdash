import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { getDerivatives, type InvestorFlow } from "@/lib/derivatives";

const signed = (n: number | null | undefined) =>
  n == null ? "미확인" : `${n > 0 ? "+" : ""}${Math.round(n).toLocaleString("ko-KR")}`;

function Row({ label, f, unit }: { label: string; f: InvestorFlow | undefined; unit: string }) {
  const tone = (n: number | null | undefined) =>
    n == null ? "text-muted-foreground" : n > 0 ? "text-up" : n < 0 ? "text-down" : "text-muted-foreground";
  return (
    <div className="grid grid-cols-[1fr_auto_auto] items-baseline gap-x-4 gap-y-0.5">
      <span>{label}</span>
      <span className={cn("text-right tabular-nums font-medium", tone(f?.latest))}>
        {signed(f?.latest)}
        <span className="ml-0.5 text-xs text-muted-foreground">{unit}</span>
      </span>
      <span className={cn("w-24 text-right text-xs tabular-nums", tone(f?.stats[0].sum))}>5일 {signed(f?.stats[0].sum)}</span>
      {f && f.streak.sign !== 0 && (
        <span className="col-span-3 text-xs text-muted-foreground">
          {f.streak.days}일 연속 {f.streak.sign > 0 ? "순매수" : "순매도"} · 20일 누적 {signed(f.stats[1].sum)}
        </span>
      )}
    </div>
  );
}

/** Compact foreign-flow summary for the Korean home tab; details live on /derivatives. */
export async function ForeignSummary() {
  const snap = await getDerivatives().catch(() => null);
  if (!snap || snap.rows.length === 0) return null;
  const fut = snap.futFlows.find((f) => f.key === "foreign");
  const spot = snap.spotFlows.find((f) => f.key === "foreign");
  return (
    <Card>
      <CardHeader>
        <CardDescription className="flex items-center justify-between">
          <span>
            외국인 동향 · {snap.asOfDate}
            {snap.provisional && (
              <Badge variant="outline" className="ml-2">
                장중 잠정
              </Badge>
            )}
          </span>
          <Link href="/derivatives" className="flex items-center text-sm hover:text-foreground">
            선물·옵션 분석 <ChevronRight className="size-4" />
          </Link>
        </CardDescription>
        <CardTitle className="text-base">
          코스피200 {snap.k200?.position.code !== "na" ? snap.k200?.position.label.split(":")[0] : "위치 판정 불가"}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <Row label="외국인 선물" f={fut} unit="계약" />
        <Row label="외국인 현물(코스피)" f={spot} unit="억원" />
        <p className="text-xs text-muted-foreground">수급은 지수 가격 구조를 확인하는 보조 자료이며 매매 신호가 아닙니다.</p>
      </CardContent>
    </Card>
  );
}
