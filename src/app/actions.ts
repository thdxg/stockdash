"use server";

import { updateTag } from "next/cache";
import { cookies } from "next/headers";
import { MARKET_COOKIE, isMarketId } from "@/lib/markets";

/** Re-runs the market analysis now instead of waiting for the hourly refresh. */
export async function refreshMarketData() {
  updateTag("market");
  updateTag("insights");
}

/** Remembers the US/Korea switch for a year. */
export async function setMarket(id: string) {
  if (!isMarketId(id)) return;
  (await cookies()).set(MARKET_COOKIE, id, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
}
