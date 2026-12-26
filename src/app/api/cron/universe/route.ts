import { dbStatus } from "@/lib/db/client";
import { cronAuthorized } from "@/lib/cron-auth";
import { runUniverseJob } from "@/lib/market-jobs";
import { isMarketId } from "@/lib/markets";

// Weekly universe refresh (Korea: 시총 5천억 원 이상 보통주, US: index members; sector mapping) into
// universe_members. The committed data/universe/*.json stays as the fallback;
// refresh it with scripts/refresh-universe.ts. A changed universe changes
// breadth and RS percentiles: the decision log records the universe tag.
// The same job can be started by hand on /settings (src/lib/market-jobs.ts).
//
//   GET /api/cron/universe?market=kr

export const maxDuration = 60;

export async function GET(request: Request) {
  if (!process.env.CRON_SECRET) return Response.json({ error: "CRON_SECRET 환경변수가 설정되지 않았습니다." }, { status: 503 });
  if (!cronAuthorized(request)) return Response.json({ error: "unauthorized" }, { status: 401 });
  const db = dbStatus();
  if (!db.ok) return Response.json({ error: db.message }, { status: 503 });
  const market = new URL(request.url).searchParams.get("market");
  if (!isMarketId(market)) return Response.json({ error: "market=kr|us 필요" }, { status: 400 });
  return runUniverseJob(market);
}
