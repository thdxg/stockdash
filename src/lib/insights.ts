// Optional qualitative layer written by an agent workflow (news, catalysts,
// macro notes), shown when the file exists. The quantitative scores never
// depend on it. One file per market:
// data/insights/us.json and data/insights/kr.json. See README for the format.

import { readFile } from "node:fs/promises";
import path from "node:path";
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

export async function getInsights(marketId: MarketId): Promise<Insights | null> {
  "use cache";
  cacheLife("minutes");
  cacheTag("insights");
  try {
    const raw = await readFile(path.join(process.cwd(), "data", "insights", `${marketId}.json`), "utf8");
    const parsed: unknown = JSON.parse(raw);
    return isInsights(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
