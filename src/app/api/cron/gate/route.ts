import { cronAuthorized } from "@/lib/cron-auth";
import { withCronLog } from "@/lib/cron-log";
import { dbStatus } from "@/lib/db/client";
import { recordGateDaily } from "@/lib/gate/state";

// Daily gate record (outside the book), after the KRX close: net worth per account
// (account_equity_snapshots) and the gate state (gate_snapshots). Re-running the same
// day overwrites. Vercel Cron sends `Authorization: Bearer $CRON_SECRET`.
//
//   GET /api/cron/gate

export const maxDuration = 60;

export async function GET(request: Request) {
  if (!process.env.CRON_SECRET) return Response.json({ error: "CRON_SECRET 환경변수가 설정되지 않았습니다." }, { status: 503 });
  if (!cronAuthorized(request)) return Response.json({ error: "unauthorized" }, { status: 401 });
  const db = dbStatus();
  if (!db.ok) return Response.json({ error: db.message }, { status: 503 });
  return withCronLog("gate", "", async () => {
    try {
      const r = await recordGateDaily();
      // Amounts stay out of the response body (it lands in Vercel's logs): dates and states only.
      return Response.json({ date: r.date, allMet: r.record.allMet, conditions: r.record.conditions, nextStageReady: r.record.nextStageReady }, { headers: { "Cache-Control": "no-store" } });
    } catch (e) {
      return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
    }
  });
}
