import { timingSafeEqual } from "node:crypto";
import { dbStatus } from "@/lib/db/client";
import { recordDecisions, type RecordResult } from "@/lib/decision-log";
import { MARKET_IDS, isMarketId } from "@/lib/markets";
import type { MarketId } from "@/lib/universe";

// Daily decision recorder (ch29). Called by Vercel Cron (vercel.json) after each
// market's close with `Authorization: Bearer $CRON_SECRET`; proxy.ts lets
// /api/cron/* through without a login session, so this secret is the only guard.
//
//   GET /api/cron/record-decisions?market=kr        one market
//   GET /api/cron/record-decisions                  both markets
//   …&force=1   re-record the last confirmed date even if it is older than today

export const maxDuration = 60;

function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const header = request.headers.get("authorization") ?? "";
  const a = Buffer.from(header);
  const b = Buffer.from(`Bearer ${secret}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function GET(request: Request) {
  if (!process.env.CRON_SECRET) {
    return Response.json({ error: "CRON_SECRET 환경변수가 설정되지 않았습니다." }, { status: 503 });
  }
  if (!authorized(request)) return Response.json({ error: "unauthorized" }, { status: 401 });
  const db = dbStatus();
  if (!db.ok) return Response.json({ error: db.message }, { status: 503 });

  const url = new URL(request.url);
  const m = url.searchParams.get("market");
  if (m != null && !isMarketId(m)) return Response.json({ error: `unknown market: ${m}` }, { status: 400 });
  const markets: MarketId[] = m ? [m] : MARKET_IDS;
  const force = url.searchParams.get("force") === "1";

  const results: RecordResult[] = [];
  for (const id of markets) {
    try {
      results.push(await recordDecisions(id, { force }));
    } catch (e) {
      results.push({ status: "failed", market: id, message: e instanceof Error ? e.message : String(e) });
    }
  }
  const failed = results.some((r) => r.status === "failed");
  return Response.json({ results }, { status: failed ? 500 : 200, headers: { "Cache-Control": "no-store" } });
}
