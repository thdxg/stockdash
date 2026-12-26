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
    <section className="space-y-2.5">
      <div className="flex items-end justify-between gap-3 border-b pb-1.5">
        <div className="min-w-0">
          <h2 className="text-[15px] leading-tight font-semibold tracking-tight">{title}</h2>
          {description && <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>}
        </div>
        {href && (
          <Link
            href={href}
            className="flex shrink-0 items-center gap-0.5 rounded-sm text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            전체 보기 <ChevronRight className="size-3.5" aria-hidden />
          </Link>
        )}
      </div>
      {children}
    </section>
  );
}

const UNIVERSE_LABEL: Record<Snapshot["universe"]["origin"], string> = {
  db: "확장 유니버스",
  baseline: "확장 유니버스 (기준 목록)",
  curated: "기본 추적 종목 (근사)",
};

export function AsOf({ snap }: { snap: Snapshot }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
      <span className="inline-flex items-center gap-1.5 rounded-sm border bg-card px-1.5 py-0.5 font-medium text-foreground">
        <span aria-hidden>{snap.marketId === "kr" ? "🇰🇷" : "🇺🇸"}</span>
        {snap.marketLabel}
      </span>
      <span>
        기준 <span className="num text-foreground">{fmtDateTime(snap.asOf)}</span>
      </span>
      <span>
        섹터 <span className="num text-foreground">{snap.sectors.length}</span> · 종목{" "}
        <span className="num text-foreground">{snap.stocks.length}</span>
      </span>
      <span title={snap.universe.notes.join("\n")}>
        {UNIVERSE_LABEL[snap.universe.origin]}
        {snap.universe.asOf && <span className="num"> ({snap.universe.asOf})</span>}
        {snap.universe.prices === "store" && snap.universe.latestD && (
          <>
            {" "}
            · 저장 일봉 <span className="num text-foreground">{snap.universe.latestD}</span>
          </>
        )}
      </span>
      <span>매시간 갱신 · 지연 시세</span>
      {snap.errors.length > 0 && (
        <span title={snap.errors.join("\n")} className="inline-flex items-center gap-1 text-warning">
          <AlertTriangle className="size-3" aria-hidden />
          <span className="num">{snap.errors.length}</span>개 종목 불러오기 실패
        </span>
      )}
    </div>
  );
}

export function DataError({ snap }: { snap: Snapshot }) {
  return (
    <Alert variant="destructive">
      <AlertTriangle />
      <AlertTitle>시장 데이터를 불러올 수 없습니다</AlertTitle>
      <AlertDescription>
        데이터 제공처에서 시세를 가져오지 못했습니다. 잠시 후 새로고침해 주세요.
        {snap.errors[0] && <span className="num block text-xs">{snap.errors[0]}</span>}
      </AlertDescription>
    </Alert>
  );
}

export function PageSkeleton({ tiles = false }: { tiles?: boolean }) {
  return (
    <div className="space-y-4" aria-busy="true" aria-live="polite">
      <Skeleton className="h-4 w-80 max-w-full" />
      {tiles && (
        <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg bg-border ring-1 ring-border sm:grid-cols-3 lg:grid-cols-5 2xl:grid-cols-10">
          {Array.from({ length: 10 }, (_, i) => (
            <div key={i} className="space-y-2 bg-card px-3 py-2">
              <Skeleton className="h-3 w-16" />
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-6 w-full" />
            </div>
          ))}
        </div>
      )}
      <div className="grid gap-3 lg:grid-cols-3">
        <Skeleton className="h-72" />
        <Skeleton className="h-72 lg:col-span-2" />
      </div>
      <p className="text-center text-xs text-muted-foreground">유니버스 종목의 일봉 시세를 불러와 분석하는 중…</p>
    </div>
  );
}
