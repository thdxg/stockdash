// One row per authorized cron call in cron_runs, so /api/alerts can report a failed job
// (outside the book: operations). Logging never changes the cron's response and never throws.

import { dbStatus, getDb } from "./db/client";

export type CronJob = "prices" | "record-decisions" | "universe" | "gate" | "dart-corp";

export const CRON_JOB_KO: Record<CronJob, string> = {
  prices: "가격 수집",
  "record-decisions": "판정 기록",
  universe: "유니버스 갱신",
  gate: "게이트 기록",
  "dart-corp": "DART 고유번호 갱신",
};

/** Runs the handler body and records its outcome (HTTP status < 400 = ok). */
export async function withCronLog(job: CronJob, market: string, fn: () => Promise<Response>): Promise<Response> {
  const started = new Date();
  let res: Response;
  try {
    res = await fn();
  } catch (e) {
    res = Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
  let message: string | null = null;
  if (res.status >= 400) {
    try {
      const body = (await res.clone().json()) as { error?: unknown; results?: { status?: string; message?: string }[]; budgets?: { status?: string; message?: string }[] };
      const failed = [...(body.results ?? []), ...(body.budgets ?? [])].filter((r) => r.status === "failed").map((r) => r.message);
      message = String(body.error ?? (failed.join(" / ") || `HTTP ${res.status}`)).slice(0, 300);
    } catch {
      message = `HTTP ${res.status}`;
    }
  }
  if (dbStatus().ok) {
    try {
      const db = await getDb();
      await db.query(
        `INSERT INTO cron_runs (id, job, market, started_at, duration_ms, ok, status, message) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [crypto.randomUUID(), job, market, started.toISOString(), Date.now() - started.getTime(), res.status < 400, res.status, message],
      );
      // Keep the table small: 90 days is plenty for "did the last run fail".
      if (Math.random() < 0.05) await db.query(`DELETE FROM cron_runs WHERE started_at < now() - interval '90 days'`);
    } catch (e) {
      console.warn("[cron-log] write failed", e instanceof Error ? e.message : e);
    }
  }
  return res;
}

export type CronRunRow = { job: CronJob; market: string; startedAt: string; ok: boolean; status: number; message: string | null };

/** The latest run of each (job, market). */
export async function latestCronRuns(): Promise<CronRunRow[]> {
  const db = await getDb();
  const rows = await db.query(
    `SELECT DISTINCT ON (job, market) job, market, started_at, ok, status, message
       FROM cron_runs ORDER BY job, market, started_at DESC`,
  );
  return rows.map((r) => ({
    job: String(r.job) as CronJob,
    market: String(r.market ?? ""),
    startedAt: new Date(r.started_at as string).toISOString(),
    ok: Boolean(r.ok),
    status: Number(r.status),
    message: r.message == null ? null : String(r.message),
  }));
}
