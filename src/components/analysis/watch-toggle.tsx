"use client";

import { useEffect, useState, useTransition } from "react";
import { Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { isWatched, toggleWatchlist } from "@/app/watchlist-actions";

/** Add/remove the stock from the private watchlist. Hidden when the DB is unavailable or login is required. */
export function WatchToggle({ symbol, name }: { symbol: string; name: string }) {
  const [watched, setWatched] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    isWatched(symbol)
      .then(setWatched)
      .catch(() => setWatched(null));
  }, [symbol]);

  if (error) return <span className="text-xs text-muted-foreground">{error}</span>;
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={pending}
      aria-pressed={watched === true}
      onClick={() =>
        start(async () => {
          const r = await toggleWatchlist(symbol, name);
          if (r.ok) setWatched(r.data.watched);
          else setError(r.code === "unauthorized" ? "관심종목은 로그인 후 사용" : "관심종목 저장 불가");
        })
      }
    >
      <Star className={watched ? "fill-current text-warning" : undefined} aria-hidden />
      {watched ? "관심종목" : "관심종목 추가"}
    </Button>
  );
}
