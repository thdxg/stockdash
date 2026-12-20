"use server";

import { updateTag } from "next/cache";

/** Re-runs the market analysis now instead of waiting for the hourly refresh. */
export async function refreshMarketData() {
  updateTag("market");
  updateTag("insights");
}
