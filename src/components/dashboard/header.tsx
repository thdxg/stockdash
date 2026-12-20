"use client";

import { Suspense, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import { ChevronLeft, LineChart, Moon, RefreshCw, Search, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { refreshMarketData } from "@/app/actions";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { useCommand } from "@/components/shell/command-provider";
import { MarketClock } from "@/components/shell/market-clock";
import { titleFor } from "@/lib/nav";
import { cn } from "@/lib/utils";

const DELAY_NOTE = "시세는 한국 네이버 증권(KRX)·미국 Yahoo Finance 기준이며 15~20분 이상 지연될 수 있습니다. 분석은 매시간 갱신됩니다.";

export function Header({ marketSwitch }: { marketSwitch?: React.ReactNode }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const { resolvedTheme, setTheme } = useTheme();
  const { openPalette } = useCommand();

  return (
    <header className="sticky top-0 z-30 border-b bg-background/90 pt-[env(safe-area-inset-top)] backdrop-blur supports-backdrop-filter:bg-background/75">
      <div className="flex h-12 items-center gap-2 px-3 sm:px-4">
        <SidebarTrigger className="-ml-1 hidden md:inline-flex" />
        <span aria-hidden className="hidden h-4 w-px bg-border md:block" />
        <Suspense fallback={<HeaderTitle pathname="" onBack={() => router.back()} />}>
          <HeaderTitleWithPath onBack={() => router.back()} />
        </Suspense>
        <MarketClock className="ml-3 hidden lg:flex" />
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="hidden cursor-help rounded-sm border px-1.5 py-0.5 text-[10px] text-muted-foreground xl:inline">
              지연 시세
            </span>
          </TooltipTrigger>
          <TooltipContent className="max-w-64">{DELAY_NOTE}</TooltipContent>
        </Tooltip>
        <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
          {marketSwitch}
          <button
            type="button"
            onClick={openPalette}
            aria-label="종목·페이지 검색 (단축키 /, Ctrl+K)"
            aria-keyshortcuts="Control+K Meta+K /"
            className="flex h-8 items-center gap-2 rounded-md border border-input bg-background px-2 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none sm:w-56 dark:bg-input/20"
          >
            <Search className="size-4 shrink-0" />
            <span className="hidden flex-1 truncate text-left sm:inline">종목·티커·페이지 검색</span>
            <Kbd className="hidden sm:inline-flex">⌘K</Kbd>
          </button>
          <Button
            variant="outline"
            size="sm"
            disabled={pending}
            onClick={() => start(() => refreshMarketData())}
            aria-label="데이터 새로고침"
            className="h-8"
          >
            <RefreshCw className={cn("size-4", pending && "animate-spin")} />
            <span className="hidden lg:inline">{pending ? "갱신 중…" : "새로고침"}</span>
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            className="hidden md:inline-flex"
            aria-label="테마 전환 (T)"
            onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
          >
            <Sun className="hidden size-4 dark:block" />
            <Moon className="size-4 dark:hidden" />
          </Button>
        </div>
      </div>
      <div className="flex h-7 items-center justify-between gap-2 border-t px-3 lg:hidden">
        <MarketClock compact={false} className="gap-2.5 text-[10px]" />
        <span className="truncate text-[10px] text-muted-foreground">지연 시세</span>
      </div>
    </header>
  );
}

function HeaderTitleWithPath({ onBack }: { onBack: () => void }) {
  return <HeaderTitle pathname={usePathname()} onBack={onBack} />;
}

function HeaderTitle({ pathname, onBack }: { pathname: string; onBack: () => void }) {
  const isStock = pathname.startsWith("/stock/");
  return (
    <>
      {isStock ? (
        <Button variant="ghost" size="icon-sm" className="-ml-1 md:hidden" aria-label="뒤로" onClick={onBack}>
          <ChevronLeft className="size-5" />
        </Button>
      ) : (
        <LineChart className="size-5 md:hidden" aria-hidden />
      )}
      <h1 className={cn("truncate text-sm font-semibold tracking-tight sm:text-[15px]", isStock && "num")}>{titleFor(pathname)}</h1>
    </>
  );
}
