"use client";

import { Suspense, useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import { ChevronLeft, LineChart, Moon, RefreshCw, Search, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import { refreshMarketData } from "@/app/actions";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { titleFor } from "@/lib/nav";
import { cn } from "@/lib/utils";

const PLACEHOLDER = "티커 검색";
const SEARCH_LABEL = "종목 티커 검색";
const REFRESH = "새로고침";
const REFRESHING = "새로고침 중…";
const REFRESH_LABEL = "데이터 새로고침";
const THEME_LABEL = "테마 전환";


export function Header({ marketSwitch }: { marketSwitch?: React.ReactNode }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [pending, start] = useTransition();
  const { resolvedTheme, setTheme } = useTheme();

  return (
    <header className="sticky top-0 z-30 border-b bg-background/85 pt-[env(safe-area-inset-top)] backdrop-blur">
      <div className="flex h-14 items-center gap-2 px-3 sm:gap-3 sm:px-4">
        <SidebarTrigger className="-ml-1 hidden md:inline-flex" />
        <Suspense fallback={<HeaderTitle pathname="" onBack={() => router.back()} />}>
          <HeaderTitleWithPath onBack={() => router.back()} />
        </Suspense>
        <div className="ml-auto">{marketSwitch}</div>
        <form
          className="relative min-w-0 max-w-60 flex-1 sm:flex-none"
          onSubmit={(e) => {
            e.preventDefault();
            const sym = q.trim().toUpperCase();
            if (sym) router.push(`/stock/${encodeURIComponent(sym)}`);
            setQ("");
          }}
        >
          <Search className="pointer-events-none absolute top-1/2 left-2 size-4 -translate-y-1/2 text-muted-foreground" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={PLACEHOLDER}
            aria-label={SEARCH_LABEL}
            autoCapitalize="characters"
            autoCorrect="off"
            className="h-8 w-full rounded-md border border-input bg-transparent pr-2 pl-8 text-base outline-none focus-visible:ring-2 focus-visible:ring-ring/50 sm:w-60 sm:text-sm"
          />
        </form>
        <Button variant="outline" size="sm" disabled={pending} onClick={() => start(() => refreshMarketData())} aria-label={REFRESH_LABEL}>
          <RefreshCw className={cn("size-4", pending && "animate-spin")} />
          <span className="hidden lg:inline">{pending ? REFRESHING : REFRESH}</span>
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          className="hidden md:inline-flex"
          aria-label={THEME_LABEL}
          onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
        >
          <Sun className="hidden size-4 dark:block" />
          <Moon className="size-4 dark:hidden" />
        </Button>
      </div>
    </header>
  );
}

function HeaderTitleWithPath({ onBack }: { onBack: () => void }) {
  return <HeaderTitle pathname={usePathname()} onBack={onBack} />;
}

function HeaderTitle({ pathname, onBack }: { pathname: string; onBack: () => void }) {
  return (
    <>
      {pathname.startsWith("/stock/") ? (
        <Button variant="ghost" size="icon-sm" className="-ml-1 md:hidden" aria-label="뒤로" onClick={onBack}>
          <ChevronLeft className="size-5" />
        </Button>
      ) : (
        <LineChart className="size-5 md:hidden" aria-hidden />
      )}
      <h1 className="truncate text-base font-semibold">{titleFor(pathname)}</h1>
    </>
  );
}
