// Optional qualitative layer written by an agent workflow (news, catalysts,
// macro notes), shown when the file exists. The quantitative scores never
// depend on it. One file per market:
// data/insights/us.json and data/insights/kr.json. See README for the format.
//
// Read from GitHub (main) at runtime, not from the deployed bundle, so new notes show up
// within minutes without a redeploy.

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

/** Throws on a failed request, so a failure is never cached in place of the notes. */
async function fetchInsights(marketId: MarketId): Promise<Insights | null> {
  "use cache";
  cacheLife("minutes");
  cacheTag("insights");
  const res = await fetch(`${SOURCE}/${marketId}.json`, { cache: "no-store", signal: AbortSignal.timeout(8_000) });
  if (res.status === 404) return null; // no notes for this market
  if (!res.ok) throw new Error(`GitHub HTTP ${res.status}`);
  const parsed: unknown = await res.json();
  if (!isInsights(parsed)) throw new Error("research notes: unexpected format");
  return parsed;
}

export async function getInsights(marketId: MarketId): Promise<Insights | null> {
  try {
    return await fetchInsights(marketId);
  } catch (e) {
    console.warn(`[insights] ${marketId}: ${e instanceof Error ? e.message : String(e)}`);
    return null;
  }
}
