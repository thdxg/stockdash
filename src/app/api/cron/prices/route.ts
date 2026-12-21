import { dbStatus } from "@/lib/db/client";
import { cronAuthorized } from "@/lib/cron-auth";
import { withCronLog } from "@/lib/cron-log";
import { isMarketId } from "@/lib/markets";
import { runIngest } from "@/lib/prices";
import { personalSymbols } from "@/lib/prices/personal";

// Daily-bar ingest into price_bars (Vercel Cron, several calls after each close:
// vercel.json). One call = one market within PRICE_ASSUMED.budgetMs; whatever
// does not fit (first backfill, retries) is picked up by the next call.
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
  return withCronLog("prices", market, async () => {
    try {
      const extra = await personalSymbols().catch(() => []);
      const r = await runIngest(market, { budgetMs, extra, log: (l) => console.log(l) });
      const { errors, ...rest } = r;
      return Response.json({ ...rest, errors: errors.slice(0, 10) }, { headers: { "Cache-Control": "no-store" } });
    } catch (e) {
      return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
    }
  });
}
