import { cronAuthorized } from "@/lib/cron-auth";
import { withCronLog } from "@/lib/cron-log";
import { dbStatus } from "@/lib/db/client";
import { recordDecisions, type RecordResult } from "@/lib/decision-log";
import { computeMacro, type MacroContext } from "@/lib/macro";
import { recordRiskBudget, type BudgetRecordResult } from "@/lib/risk-budget/log";
import { buildAndStore, computeSnapshot } from "@/lib/snapshot";
import { recordStrong, type StrongRecordResult } from "@/lib/strong/store";
import { MARKET_IDS, isMarketId } from "@/lib/markets";
import type { MarketId } from "@/lib/universe";

// Daily decision recorder (ch29). Called by Vercel Cron (vercel.json) after each
// market's close with `Authorization: Bearer $CRON_SECRET`; proxy.ts lets
// /api/cron/* through without a login session, so this secret is the only guard.
//
//   GET /api/cron/record-decisions?market=kr        one market
//   GET /api/cron/record-decisions                  both markets
//   …&force=1   re-record the last confirmed date even if it is older than today
//
// The same run stores the snapshot pages read, and records the day's risk budget per index (risk_budget_snapshots,
// outside the book) from the same snapshot and a fresh macro context. For Korea it also stores the
// day's 강한종목발굴 list (strong_snapshots): a separate strategy, recorded for the same trade date only.

export const maxDuration = 60;

export async function GET(request: Request) {
  if (!process.env.CRON_SECRET) {
    return Response.json({ error: "CRON_SECRET 환경변수가 설정되지 않았습니다." }, { status: 503 });
  }
  if (!cronAuthorized(request)) return Response.json({ error: "unauthorized" }, { status: 401 });
  const db = dbStatus();
  if (!db.ok) return Response.json({ error: db.message }, { status: 503 });

  const url = new URL(request.url);
  const m = url.searchParams.get("market");
  if (m != null && !isMarketId(m)) return Response.json({ error: `unknown market: ${m}` }, { status: 400 });
  const markets: MarketId[] = m ? [m] : MARKET_IDS;
  const force = url.searchParams.get("force") === "1";

  return withCronLog("record-decisions", m ?? "all", async () => {
    const results: RecordResult[] = [];
    const budgets: BudgetRecordResult[] = [];
    const strong: StrongRecordResult[] = [];
    let macro: MacroContext | null = null;
    for (const id of markets) {
      try {
        const snap = await computeSnapshot(id);
        // Pages read this stored copy instead of recomputing (see getSnapshot).
        await buildAndStore(id, snap).catch((e) => console.error(`[record-decisions] ${id} snapshot store failed:`, e));
        const rec = await recordDecisions(id, { force, snap });
        results.push(rec);
        // Same date rule as the decisions (confirmed closes, holidays skipped); the picks themselves are not compared.
        if (id === "kr" && rec.status === "recorded")
          strong.push(
            await recordStrong(snap.strong, rec.tradeDate, snap.universe.tag).catch((e) => ({ status: "failed" as const, message: e instanceof Error ? e.message : String(e) })),
          );
        try {
          macro ??= await computeMacro();
          budgets.push(await recordRiskBudget(snap, macro, { force }));
        } catch (e) {
          budgets.push({ status: "failed", market: id, message: e instanceof Error ? e.message : String(e) });
        }
      } catch (e) {
        results.push({ status: "failed", market: id, message: e instanceof Error ? e.message : String(e) });
      }
    }
    const failed = results.some((r) => r.status === "failed") || budgets.some((r) => r.status === "failed") || strong.some((r) => r.status === "failed");
    return Response.json({ results, budgets, strong }, { status: failed ? 500 : 200, headers: { "Cache-Control": "no-store" } });
  });
}
