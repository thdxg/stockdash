"use server";

import { updateTag } from "next/cache";
import { cookies } from "next/headers";
import { MARKET_COOKIE, isMarketId } from "@/lib/markets";
import { getMarketId } from "@/lib/market-pref";
import { dbStatus } from "@/lib/db/client";
import { claimBuild } from "@/lib/snapshot-store";
import { buildAndStore } from "@/lib/snapshot";

/**
 * Re-runs the market analysis now instead of waiting for the scheduled rebuild.
 * Rebuilds the stored snapshot of the market on screen (unless a rebuild is
 * already running) and drops the caches built from it.
 */
export async function refreshMarketData() {
  if (dbStatus().ok) {
    const marketId = await getMarketId();
    if (await claimBuild(marketId)) await buildAndStore(marketId);
  }
  updateTag("market");
  updateTag("insights");
}

/** Remembers the US/Korea switch for a year. */
export async function setMarket(id: string) {
  if (!isMarketId(id)) return;
  (await cookies()).set(MARKET_COOKIE, id, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
}
