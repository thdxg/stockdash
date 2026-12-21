import { revalidateTag } from "next/cache";
import { dbStatus } from "@/lib/db/client";
import { cronAuthorized } from "@/lib/cron-auth";
import { withCronLog } from "@/lib/cron-log";
import { hasDartKey } from "@/lib/events/sources";
import { refreshDartCorpCodes } from "@/lib/events/dart-corp";

// Weekly refresh of DART's stock code → corp code table (dart_corp_codes). The
// download is slow from outside Korea, hence the long maxDuration; stock pages
// only read the stored table.
//
//   GET /api/cron/dart-corp

export const maxDuration = 300;

export async function GET(request: Request) {
  if (!process.env.CRON_SECRET) return Response.json({ error: "CRON_SECRET 환경변수가 설정되지 않았습니다." }, { status: 503 });
  if (!cronAuthorized(request)) return Response.json({ error: "unauthorized" }, { status: 401 });
  const db = dbStatus();
  if (!db.ok) return Response.json({ error: db.message }, { status: 503 });
  if (!hasDartKey()) return Response.json({ error: "DART_API_KEY 환경변수가 설정되지 않았습니다." }, { status: 503 });
  return withCronLog("dart-corp", "kr", async () => {
    try {
      const r = await refreshDartCorpCodes(270_000);
      // Korean snapshot and stock pages are cached for hours; let them pick up the new table.
      revalidateTag("market:kr", "max");
      revalidateTag("stocks:kr", "max");
      return Response.json(r, { headers: { "Cache-Control": "no-store" } });
    } catch (e) {
      return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 });
    }
  });
}
