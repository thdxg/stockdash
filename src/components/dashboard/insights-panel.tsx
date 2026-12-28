import Link from "next/link";
import { Bot, CalendarDays, ExternalLink } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import type { Insights, Sentiment } from "@/lib/insights";
import { cn } from "@/lib/utils";
import { isKrxCode, primaryLabel } from "@/lib/markets";

const tone: Record<Sentiment, string> = {
  bullish: "bg-up/15 text-up",
  neutral: "bg-muted text-muted-foreground",
  bearish: "bg-down/15 text-down",
};

const SENTIMENT_KO: Record<Sentiment, string> = {
  bullish: "강세",
  neutral: "중립",
  bearish: "약세",
};

export function InsightsPanel({
  insights,
  sectorNames = {},
  stockNames = {},
}: {
  insights: Insights | null;
  sectorNames?: Record<string, string>;
  stockNames?: Record<string, string>;
}) {
  if (!insights) {
    return (
      <Card className="border-dashed">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Bot className="size-4" /> 리서치 노트
          </CardTitle>
          <CardDescription>
            아직 에이전트 리서치가 없거나 GitHub에서 불러오지 못했습니다. <code className="font-mono">data/insights/</code>에 노트가 올라오면
            뉴스, 주가 촉매, 섹터 노트가 여기에 함께 표시됩니다.
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }
  const when = new Date(insights.generatedAt);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Bot className="size-4" /> 리서치 노트
        </CardTitle>
        <CardDescription>
          에이전트 워크플로 작성 ·{" "}
          {Number.isNaN(when.getTime()) ? insights.generatedAt : `${when.toLocaleString("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "medium", timeStyle: "short" })} KST`}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-[13px] leading-relaxed max-h-[420px] overflow-y-auto lg:max-h-[520px]">
        <p>{insights.summary}</p>
        {!!insights.marketNotes?.length && (
          <ul className="list-disc space-y-1 pl-4 text-muted-foreground">
            {insights.marketNotes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        )}
        {!!insights.sectors?.length && (
          <div className="space-y-1.5">
            {insights.sectors.map((sec) => (
              <div key={sec.sectorId} className="flex items-start gap-2">
                <Badge variant="outline" className={cn("shrink-0 border-transparent", tone[sec.view])}>
                  {sectorNames[sec.sectorId] ?? sec.sectorId}
                </Badge>
                <span className="text-muted-foreground">{sec.note}</span>
              </div>
            ))}
          </div>
        )}
        {!!insights.stocks?.length && (
          <div className="space-y-2">
            {insights.stocks.map((s) => (
              <div key={s.symbol} className="rounded-md border p-2">
                <div className="flex items-center gap-2">
                  {(() => {
                    const label = { symbol: s.symbol, name: stockNames[s.symbol] ?? s.symbol };
                    return (
                      <Link href={`/stock/${encodeURIComponent(s.symbol)}`} className="hover:underline">
                        <span className={isKrxCode(s.symbol) ? "font-medium" : "font-mono font-medium"}>{primaryLabel(label)}</span>
                      </Link>
                    );
                  })()}
                  <Badge variant="outline" className={cn("border-transparent capitalize", tone[s.sentiment])}>
                    {SENTIMENT_KO[s.sentiment] ?? s.sentiment}
                  </Badge>
                </div>
                <p className="mt-1 text-muted-foreground">{s.note}</p>
                {!!s.catalysts?.length && <p className="mt-1 text-xs">촉매: {s.catalysts.join(" · ")}</p>}
              </div>
            ))}
          </div>
        )}
        {!!insights.events?.length && (
          <div className="space-y-1">
            <div className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
              <CalendarDays className="size-3.5" /> 예정 일정
            </div>
            {insights.events.map((e) => (
              <div key={`${e.date}-${e.title}`} className="flex gap-3">
                <span className="w-20 shrink-0 tabular-nums text-muted-foreground">{e.date}</span>
                <span>
                  {e.title}
                  {e.symbols?.length ? <span className="ml-1 font-mono text-xs text-muted-foreground">{e.symbols.join(", ")}</span> : null}
                </span>
              </div>
            ))}
          </div>
        )}
        {!!insights.sources?.length && (
          <div className="flex flex-wrap gap-x-3 gap-y-1 border-t pt-3 text-xs">
            {insights.sources.map((s) => (
              <a key={s.url} href={s.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground">
                {s.title} <ExternalLink className="size-3" />
              </a>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
