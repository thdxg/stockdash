import { dbStatus } from "@/lib/db/client";
import { cronAuthorized } from "@/lib/cron-auth";
import { withCronLog } from "@/lib/cron-log";
import { isMarketId } from "@/lib/markets";
import { buildUniverse, saveUniverse, universeCounts } from "@/lib/stock-universe";

// Weekly universe refresh (index members, 거래대금 상위, sector mapping) into
// universe_members. The committed data/universe/*.json stays as the fallback;
// refresh it with scripts/refresh-universe.ts. A changed universe changes
// breadth and RS percentiles: the decision log records the universe tag.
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
  return withCronLog("universe", market, async () => {
    try {
      const asOf = new Date().toLocaleDateString("en-CA", { timeZone: market === "kr" ? "Asia/Seoul" : "America/New_York" });
      const r = await buildUniverse(market, asOf);
      // Guard: a broken source must not shrink the universe.
      if (r.members.length < (market === "kr" ? 250 : 400)) {
        return Response.json({ error: `구성종목이 ${r.members.length}개뿐이라 저장하지 않음`, notes: r.notes }, { status: 502 });
      }
      await saveUniverse(market, r, asOf);
      return Response.json({ market, asOf, ms: r.ms, counts: universeCounts(r.members), notes: r.notes }, { headers: { "Cache-Control": "no-store" } });
    } catch (e) {
      return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
    }
  });
}
