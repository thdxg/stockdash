import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { MA_SHORT, type MaTransition, type MaTypeHistory } from "@/lib/ma-position";

const LINE_KO = { "20": "20일선", "60": "60일선", "200": "200일선" } as const;

function changeText(t: MaTransition): string {
  return t.changed
    .map((c) => `${LINE_KO[c.line]} ${c.nowAbove ? "위로" : "아래로"} (${c.cause === "price" ? "가격이 선을 넘음" : "이평선이 움직임"})`)
    .join(", ");
}

/** How long the stock has been in its A–F type and what changed recently (ch13). Observation only. */
export function TypeHistoryCard({ h }: { h: MaTypeHistory }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>A~F 유형 지속·전환</CardTitle>
        <CardDescription>
          확정 종가 기준, 최근 {h.lookback}거래일. 지속일수와 전환은 관찰 기록이며 &lsquo;N일 연속이면 매도&rsquo; 같은 규칙이 아닙니다 (제13장).
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {h.code === "na" ? (
          <p className="text-muted-foreground">판정 불가 (200봉 미만): 지속일수를 셀 수 없습니다.</p>
        ) : (
          <p>
            현재 <b>{MA_SHORT[h.code]}</b> {h.capped ? `${h.days}거래일 이상 (조회 범위 전체)` : `${h.days}거래일째`}
            {h.since && <span className="text-muted-foreground"> · {h.since}부터</span>}
            {h.prev && <span className="text-muted-foreground"> · 이전 유형 {MA_SHORT[h.prev]}</span>}
          </p>
        )}
        {h.transitions.length > 0 ? (
          <ul className="space-y-1 text-xs">
            {h.transitions.map((t) => (
              <li key={t.date} className="flex flex-wrap gap-x-2">
                <span className="num w-20 shrink-0 text-muted-foreground">{t.date}</span>
                <span className="w-16 shrink-0 font-medium">
                  {MA_SHORT[t.from]} → {MA_SHORT[t.to]}
                </span>
                <span className="text-muted-foreground">{changeText(t)}</span>
              </li>
            ))}
          </ul>
        ) : (
          h.code !== "na" && <p className="text-xs text-muted-foreground">조회 범위 안에 전환 없음</p>
        )}
      </CardContent>
    </Card>
  );
}
