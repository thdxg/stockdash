"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Ellipsis } from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { MOBILE_PRIMARY, NAV, NAV_GROUPS, isActive } from "@/lib/nav";
import { cn } from "@/lib/utils";

const PRIMARY = MOBILE_PRIMARY.map((href) => NAV.find((n) => n.href === href)!).filter(Boolean);

/** Mobile tab bar: four pinned pages plus a 더보기 sheet with everything. */
export function BottomNav() {
  return (
    <Suspense fallback={<BottomNavView pathname="" />}>
      <BottomNavWithPath />
    </Suspense>
  );
}

function BottomNavWithPath() {
  return <BottomNavView pathname={usePathname()} />;
}

function BottomNavView({ pathname }: { pathname: string }) {
  const [more, setMore] = useState(false);
  const inMore = !PRIMARY.some((n) => isActive(pathname, n.href)) && NAV.some((n) => isActive(pathname, n.href));
  return (
    <nav
      aria-label="주요 메뉴"
      className="fixed inset-x-0 bottom-0 z-40 border-t bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
    >
      <ul className="grid grid-cols-5">
        {PRIMARY.map((item) => {
          const active = isActive(pathname, item.href);
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "relative flex h-14 flex-col items-center justify-center gap-0.5 text-[11px] transition-colors",
                  active ? "font-semibold text-foreground" : "text-muted-foreground",
                )}
              >
                {active && <span aria-hidden className="absolute inset-x-5 top-0 h-0.5 rounded-b bg-foreground" />}
                <item.icon className={cn("size-5", active && "stroke-[2.5]")} aria-hidden />
                {item.label}
              </Link>
            </li>
          );
        })}
        <li>
          <button
            type="button"
            onClick={() => setMore(true)}
            aria-haspopup="dialog"
            aria-expanded={more}
            className={cn(
              "relative flex h-14 w-full flex-col items-center justify-center gap-0.5 text-[11px] transition-colors",
              inMore ? "font-semibold text-foreground" : "text-muted-foreground",
            )}
          >
            {inMore && <span aria-hidden className="absolute inset-x-5 top-0 h-0.5 rounded-b bg-foreground" />}
            <Ellipsis className="size-5" aria-hidden />
            더보기
          </button>
        </li>
      </ul>
      <Sheet open={more} onOpenChange={setMore}>
        <SheetContent side="bottom" className="rounded-t-xl pb-[calc(1rem+env(safe-area-inset-bottom))]">
          <SheetHeader className="pb-0">
            <SheetTitle>전체 메뉴</SheetTitle>
            <SheetDescription className="sr-only">이동할 페이지를 고르세요</SheetDescription>
          </SheetHeader>
          <div className="space-y-4 px-4">
            {NAV_GROUPS.map((g) => (
              <div key={g.id}>
                <p className="eyebrow mb-1.5">{g.label}</p>
                <ul className="grid grid-cols-4 gap-1">
                  {g.items.map((item) => {
                    const active = isActive(pathname, item.href);
                    return (
                      <li key={item.href}>
                        <Link
                          href={item.href}
                          onClick={() => setMore(false)}
                          aria-current={active ? "page" : undefined}
                          className={cn(
                            "flex h-16 flex-col items-center justify-center gap-1 rounded-lg border text-[11px]",
                            active ? "border-foreground/30 bg-accent font-semibold" : "text-muted-foreground",
                          )}
                        >
                          <item.icon className="size-5" aria-hidden />
                          {item.label}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        </SheetContent>
      </Sheet>
    </nav>
  );
}
