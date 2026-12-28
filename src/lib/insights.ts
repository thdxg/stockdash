// Optional qualitative layer written by an agent workflow (news, catalysts,
// macro notes), shown when the file exists. The quantitative scores never
// depend on it. One file per market:
// data/insights/us.json and data/insights/kr.json. See README for the format.
//
// Read from GitHub (main) at runtime, not from the deployed bundle, so new notes show up
// without a redeploy. This is the raw file host, not the GitHub API with its hourly quota, and
// one shared cache keeps the requests to about two an hour per market however many visits.

import { cacheLife, cacheTag } from "next/cache";
import type { MarketId } from "./universe";

export type Sentiment = "bullish" | "neutral" | "bearish";

export type Insights = {
  generatedAt: string; // ISO timestamp
  summary: string;
  marketNotes?: string[];
  sectors?: { sectorId: string; view: Sentiment; note: string }[];
  stocks?: { symbol: string; sentiment: Sentiment; note: string; catalysts?: string[] }[];
  events?: { date: string; title: string; symbols?: string[] }[];
  sources?: { title: string; url: string }[];
};

function isInsights(x: unknown): x is Insights {
  const o = x as Insights;
  return !!o && typeof o.generatedAt === "string" && typeof o.summary === "string";
}

const SOURCE = "https://raw.githubusercontent.com/youngseonglee-create/stockdash/main/data/insights";

const RETRY_AFTER = 5 * 60_000;
const failedAt = new Map<MarketId, number>();

/**
 * Throws on a failed request, so a failure is never cached in place of the notes (the last good
 * ones stay). After a failure this server waits before asking GitHub again.
 * `remote`: plain `use cache` is per server instance on Vercel, which would multiply the requests.
 */
async function fetchInsights(marketId: MarketId): Promise<Insights | null> {
  "use cache: remote";
  cacheLife({ stale: 300, revalidate: 30 * 60, expire: 7 * 86_400 }); // the notes change twice a day
  cacheTag("insights");
  if (Date.now() - (failedAt.get(marketId) ?? 0) < RETRY_AFTER) throw new Error("waiting after a failed request");
  try {
    const res = await fetch(`${SOURCE}/${marketId}.json`, { cache: "no-store", signal: AbortSignal.timeout(8_000) });
    if (res.status === 404) return null; // no notes for this market
    if (!res.ok) throw new Error(`GitHub HTTP ${res.status}`);
    const parsed: unknown = await res.json();
    if (!isInsights(parsed)) throw new Error("unexpected format");
    return parsed;
  } catch (e) {
    failedAt.set(marketId, Date.now());
    throw e;
  }
}

export async function getInsights(marketId: MarketId): Promise<Insights | null> {
  try {
    return await fetchInsights(marketId);
  } catch (e) {
    console.warn(`[insights] ${marketId}: ${e instanceof Error ? e.message : String(e)}`);
    return null;
  }
}
