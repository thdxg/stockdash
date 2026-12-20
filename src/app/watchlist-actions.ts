"use server";

// Watchlist server actions — callable from any client component (e.g. a
// "관심 종목" button on the stock page). Each one checks access itself.
//
//   getWatchlist(): Promise<ActionResult<WatchItem[]>>
//   isWatched(symbol): Promise<boolean>
//   addToWatchlist(symbol, note?, name?): Promise<ActionResult<WatchItem>>
//   removeFromWatchlist(symbol): Promise<ActionResult>
//   toggleWatchlist(symbol, name?): Promise<ActionResult<{ watched: boolean }>>
//
// On failure: { ok: false, code: "unauthorized" | "not-configured" | "invalid" | "db", error }.

import { refresh } from "next/cache";
import { AccessError, requireAccess } from "@/lib/portfolio-session";
import { listWatch, removeWatch, upsertWatch } from "@/lib/portfolio-store";
import { type ActionResult, type WatchItem, marketOf, normalizeSymbol } from "@/lib/portfolio-types";

async function run<T>(fn: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    await requireAccess();
    return { ok: true, data: await fn() } as ActionResult<T>;
  } catch (e) {
    if (e instanceof AccessError) return { ok: false, error: e.message, code: e.code };
    console.error("[watchlist action]", e);
    return { ok: false, error: e instanceof Error ? e.message : "처리하지 못했습니다.", code: "db" };
  }
}

export async function getWatchlist(): Promise<ActionResult<WatchItem[]>> {
  return run(() => listWatch());
}

export async function isWatched(symbol: string): Promise<boolean> {
  const r = await run(async () => (await listWatch()).some((w) => w.symbol === normalizeSymbol(symbol)));
  return r.ok ? r.data : false;
}

export async function addToWatchlist(symbol: string, note = "", name = ""): Promise<ActionResult<WatchItem>> {
  const s = normalizeSymbol(String(symbol ?? ""));
  if (!s || s.length > 20 || !/^[A-Z0-9.^=-]+$/.test(s)) return { ok: false, error: "종목 코드가 올바르지 않습니다.", code: "invalid" };
  return run(async () => {
    const item: WatchItem = {
      symbol: s,
      market: marketOf(s),
      name: String(name ?? "").slice(0, 100),
      note: String(note ?? "").slice(0, 500),
      addedAt: new Date().toISOString(),
    };
    await upsertWatch(item);
    refresh();
    return item;
  });
}

export async function removeFromWatchlist(symbol: string): Promise<ActionResult> {
  return run(async () => {
    await removeWatch(normalizeSymbol(String(symbol ?? "")));
    refresh();
  });
}

export async function toggleWatchlist(symbol: string, name = ""): Promise<ActionResult<{ watched: boolean }>> {
  const s = normalizeSymbol(String(symbol ?? ""));
  return run(async () => {
    const watched = (await listWatch()).some((w) => w.symbol === s);
    if (watched) await removeWatch(s);
    else await upsertWatch({ symbol: s, market: marketOf(s), name, note: "", addedAt: new Date().toISOString() });
    refresh();
    return { watched: !watched };
  });
}

/** Form-friendly variant used on /portfolio. */
export async function addToWatchlistForm(_prev: unknown, f: FormData): Promise<ActionResult<WatchItem>> {
  return addToWatchlist(String(f.get("symbol") ?? ""), String(f.get("note") ?? ""), String(f.get("name") ?? ""));
}
