"use client";

import { useOptimistic, useTransition } from "react";
import { setMarket } from "@/app/actions";
import type { MarketId } from "@/lib/universe";
import { cn } from "@/lib/utils";

const OPTIONS: { id: MarketId; flag: string; label: string }[] = [
  { id: "us", flag: "🇺🇸", label: "미국" },
  { id: "kr", flag: "🇰🇷", label: "한국" },
];

/** Segmented US / Korea switch. `value` is null while the saved choice is loading. */
export function MarketSwitch({ value }: { value: MarketId | null }) {
  const [pending, start] = useTransition();
  const [current, setCurrent] = useOptimistic(value);

  return (
    <div
      role="radiogroup"
      aria-label="시장 선택"
      className={cn("inline-flex h-8 shrink-0 items-center rounded-lg bg-muted p-[3px]", pending && "opacity-80")}
    >
      {OPTIONS.map((o) => {
        const active = current === o.id;
        return (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={value === null}
            onClick={() => {
              if (active) return;
              start(async () => {
                setCurrent(o.id);
                await setMarket(o.id);
              });
            }}
            className={cn(
              "flex h-full items-center gap-1 rounded-md px-2 text-sm transition-colors",
              active ? "bg-background font-medium text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
            )}
          >
            <span aria-hidden>{o.flag}</span>
            <span className="hidden sm:inline">{o.label}</span>
            <span className="sr-only sm:hidden">{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}
