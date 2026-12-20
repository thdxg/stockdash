import Link from "next/link";
import { AlertTriangle, ChevronRight } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import type { Snapshot } from "@/lib/snapshot";
import { fmtDateTime } from "@/lib/format";

export function Section({
  title,
  description,
  href,
  children,
}: {
  title: string;
  description?: string;
  href?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-3">
      <div className="flex items-end justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
          {description && <p className="text-sm text-muted-foreground">{description}</p>}
        </div>
        {href && (
          <Link href={href} className="flex shrink-0 items-center text-sm text-muted-foreground hover:text-foreground">
            전체 보기 <ChevronRight className="size-4" />
          </Link>
        )}
      </div>
      {children}
    </section>
  );
}

export function AsOf({ snap }: { snap: Snapshot }) {
  return (
    <p className="text-xs text-muted-foreground sm:text-sm">
      {snap.marketId === "kr" ? "🇰🇷" : "🇺🇸"} {snap.marketLabel} 시장 · {fmtDateTime(snap.asOf)} 기준 · {snap.sectors.length}개 섹터 {snap.stocks.length}개 종목 · 매시간 갱신
      {snap.errors.length > 0 && (
        <span title={snap.errors.join("\n")}> · {snap.errors.length}개 종목 불러오기 실패</span>
      )}
    </p>
  );
}

export function DataError({ snap }: { snap: Snapshot }) {
  return (
    <Alert variant="destructive">
      <AlertTriangle />
      <AlertTitle>시장 데이터를 불러올 수 없습니다</AlertTitle>
      <AlertDescription>
        데이터 제공처에서 시세를 가져오지 못했습니다. 잠시 후 새로고침해 주세요.
        {snap.errors[0] && <span className="block font-mono text-xs">{snap.errors[0]}</span>}
      </AlertDescription>
    </Alert>
  );
}

export function PageSkeleton({ tiles = false }: { tiles?: boolean }) {
  return (
    <div className="space-y-6">
      <Skeleton className="h-4 w-72 max-w-full" />
      {tiles && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {Array.from({ length: 10 }, (_, i) => (
            <Skeleton key={i} className="h-24" />
          ))}
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-3">
        <Skeleton className="h-80" />
        <Skeleton className="h-80 lg:col-span-2" />
      </div>
      <p className="text-center text-sm text-muted-foreground">약 90개 종목의 1년치 시세를 불러와 분석하는 중…</p>
    </div>
  );
}
