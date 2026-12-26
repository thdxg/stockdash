import { dbStatus } from "@/lib/db/client";
import { cronAuthorized } from "@/lib/cron-auth";
import { runPricesJob } from "@/lib/market-jobs";
import { isMarketId } from "@/lib/markets";

// Daily-bar ingest into price_bars (Vercel Cron, several calls after each close:
// vercel.json). One call = one market within PRICE_ASSUMED.budgetMs; whatever
// does not fit (first backfill, retries) is picked up by the next call.
// The same job can be started by hand on /settings (src/lib/market-jobs.ts).
//
//   GET /api/cron/prices?market=kr
//   GET /api/cron/prices?market=us&budget=20000      shorter budget (ms)

export const maxDuration = 60;

export async function GET(request: Request) {
  if (!process.env.CRON_SECRET) return Response.json({ error: "CRON_SECRET 환경변수가 설정되지 않았습니다." }, { status: 503 });
  if (!cronAuthorized(request)) return Response.json({ error: "unauthorized" }, { status: 401 });
  const db = dbStatus();
  if (!db.ok) return Response.json({ error: db.message }, { status: 503 });

  const url = new URL(request.url);
  const market = url.searchParams.get("market");
  if (!isMarketId(market)) return Response.json({ error: "market=kr|us 필요" }, { status: 400 });
  const budgetParam = Number(url.searchParams.get("budget"));
  const budgetMs = Number.isFinite(budgetParam) && budgetParam > 0 ? Math.min(budgetParam, 50_000) : undefined;
  return runPricesJob(market, budgetMs);
}
