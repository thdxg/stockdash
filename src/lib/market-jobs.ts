// The market-data jobs that can run from two places: Vercel Cron (/api/cron/universe,
// /api/cron/prices) and the "지금 실행" buttons on /settings. Both use the same code and
// write the same cron_runs log row. Outside the book: operations, no analysis rules here.

import { withCronLog } from "./cron-log";
import { getDb } from "./db/client";
import { runIngest } from "./prices";
import { personalSymbols } from "./prices/personal";
import { UNIVERSE_MIN_MEMBERS, buildUniverse, saveUniverse, universeCounts } from "./stock-universe";
import type { MarketId } from "./universe";

/** Jobs a logged-in user may start by hand. The decision record is left out on purpose. */
export const MANUAL_JOBS = ["universe", "prices"] as const;
export type ManualJob = (typeof MANUAL_JOBS)[number];
export const isManualJob = (v: unknown): v is ManualJob => MANUAL_JOBS.includes(v as ManualJob);

const errorResponse = (e: unknown) => Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });

/** Refreshes the tracked stock list of one market into universe_members. */
export function runUniverseJob(market: MarketId): Promise<Response> {
  return withCronLog("universe", market, async () => {
    try {
      const asOf = new Date().toLocaleDateString("en-CA", { timeZone: market === "kr" ? "Asia/Seoul" : "America/New_York" });
      const r = await buildUniverse(market, asOf);
      // Guard: a broken source must not shrink the universe.
      if (r.members.length < UNIVERSE_MIN_MEMBERS[market]) {
        return Response.json({ error: `구성종목이 ${r.members.length}개뿐이라 저장하지 않음`, notes: r.notes }, { status: 502 });
      }
      await saveUniverse(market, r, asOf);
      return Response.json({ market, asOf, ms: r.ms, counts: universeCounts(r.members), notes: r.notes }, { headers: { "Cache-Control": "no-store" } });
    } catch (e) {
      return errorResponse(e);
    }
  });
}

/** Collects confirmed daily bars of one market within the time budget; `remaining` is left for the next run. */
export function runPricesJob(market: MarketId, budgetMs?: number): Promise<Response> {
  return withCronLog("prices", market, async () => {
    try {
      const extra = await personalSymbols().catch(() => []);
      const r = await runIngest(market, { budgetMs, extra, log: (l) => console.log(l) });
      const { errors, ...rest } = r;
      return Response.json({ ...rest, errors: errors.slice(0, 10) }, { headers: { "Cache-Control": "no-store" } });
    } catch (e) {
      return errorResponse(e);
    }
  });
}

/** A lock older than this belongs to a run that died (functions stop well before). */
const LOCK_TTL_SEC = 360;

/**
 * Runs `fn` unless the same key is already running on any instance; null when it is.
 * Only the holder's own token releases the lock, so a late finisher cannot free a newer run.
 */
export async function withJobLock<T>(key: string, fn: () => Promise<T>): Promise<{ value: T } | null> {
  const db = await getDb();
  const token = crypto.randomUUID();
  const rows = await db.query(
    `INSERT INTO job_locks (key, token, locked_at) VALUES ($1, $2, now())
     ON CONFLICT (key) DO UPDATE SET token = EXCLUDED.token, locked_at = now()
       WHERE job_locks.locked_at < now() - make_interval(secs => $3)
     RETURNING key`,
    [key, token, LOCK_TTL_SEC],
  );
  if (rows.length === 0) return null;
  try {
    return { value: await fn() };
  } finally {
    // A failed release only delays the next manual run until the TTL.
    await db.query(`DELETE FROM job_locks WHERE key = $1 AND token = $2`, [key, token]).catch((e) => console.warn("[job-lock] release failed", e));
  }
}

/** One line for the button from the job's response body. Throws with the job's error message on failure. */
export async function manualJobMessage(job: ManualJob, res: Response): Promise<string> {
  const b = (await res.json()) as { error?: string; counts?: { total?: number }; ok?: number; failed?: number; remaining?: number; expectedD?: string };
  if (!res.ok) throw new Error(b.error ?? `HTTP ${res.status}`);
  if (job === "universe") return `완료: ${b.counts?.total ?? "?"}종목`;
  if (!b.ok && !b.failed && !b.remaining) return `이미 최신입니다 (${b.expectedD} 종가 기준)`;
  return [`${b.ok ?? 0}종목 갱신`, b.failed ? `실패 ${b.failed}` : "", b.remaining ? `남음 ${b.remaining} (한 번 더 실행하세요)` : ""].filter(Boolean).join(" · ");
}
