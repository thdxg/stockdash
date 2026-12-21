// Stored market snapshots (table market_snapshots, schema v14).
//
// The snapshot is public market analysis, not personal data. It is built ahead of
// time (the record-decisions cron after each close, the Refresh button, and
// background rebuilds when a page finds it stale) and pages only read it, so a
// page never waits for the 10–20 s full-universe analysis.
//
// Rows hold the gzipped JSON in base64 (`packed`, ~0.6 MB KR / ~0.9 MB US).

import { getDb } from "./db/client";
import type { MarketId } from "./universe";

export type StoredMeta = { generatedAt: number; buildingSince: number | null };

const ms = (v: unknown): number | null => (v == null ? null : new Date(v as string | Date).getTime());

/** When the stored snapshot was generated and whether a rebuild is running; null when there is none. */
export async function loadStoredMeta(marketId: MarketId): Promise<StoredMeta | null> {
  const db = await getDb();
  const rows = await db.query<{ generated_at: unknown; building_since: unknown }>(
    `SELECT generated_at, building_since FROM market_snapshots WHERE market_id = $1 AND data IS NOT NULL`,
    [marketId],
  );
  const r = rows[0];
  const generatedAt = r ? ms(r.generated_at) : null;
  return generatedAt == null ? null : { generatedAt, buildingSince: ms(r.building_since) };
}

/** The stored packed snapshot with its generation time; null when there is none. */
export async function loadStoredPacked(marketId: MarketId): Promise<{ generatedAt: number; packed: string } | null> {
  const db = await getDb();
  const rows = await db.query<{ generated_at: unknown; data: string | null }>(
    `SELECT generated_at, data FROM market_snapshots WHERE market_id = $1 AND data IS NOT NULL`,
    [marketId],
  );
  const r = rows[0];
  const generatedAt = r ? ms(r.generated_at) : null;
  return generatedAt == null || !r.data ? null : { generatedAt, packed: r.data };
}

/**
 * Saves a snapshot and ends any build claim. A snapshot older than the stored one
 * is ignored, so a slow rebuild cannot overwrite a newer one.
 */
export async function saveStoredPacked(marketId: MarketId, generatedAt: number, packed: string): Promise<void> {
  const db = await getDb();
  await db.query(
    `INSERT INTO market_snapshots (market_id, generated_at, data, building_since, updated_at)
     VALUES ($1, $2, $3, NULL, now())
     ON CONFLICT (market_id) DO UPDATE
       SET generated_at = EXCLUDED.generated_at, data = EXCLUDED.data, building_since = NULL, updated_at = now()
       WHERE market_snapshots.generated_at IS NULL OR market_snapshots.generated_at <= EXCLUDED.generated_at`,
    [marketId, new Date(generatedAt).toISOString(), packed],
  );
}

/** How long a build claim holds before another instance may take over (a crashed build). */
const CLAIM_TTL_SEC = 180;

/**
 * Single-flight across instances: true when this caller may build now. Atomic, so
 * of several instances that find the snapshot stale at once only one rebuilds.
 */
export async function claimBuild(marketId: MarketId): Promise<boolean> {
  const db = await getDb();
  const rows = await db.query(
    `INSERT INTO market_snapshots (market_id, building_since) VALUES ($1, now())
     ON CONFLICT (market_id) DO UPDATE SET building_since = now()
       WHERE market_snapshots.building_since IS NULL
          OR market_snapshots.building_since < now() - make_interval(secs => $2)
     RETURNING market_id`,
    [marketId, CLAIM_TTL_SEC],
  );
  return rows.length > 0;
}

/** Releases a claim after a failed build so the next request can retry. */
export async function releaseBuild(marketId: MarketId): Promise<void> {
  const db = await getDb();
  await db.query(`UPDATE market_snapshots SET building_since = NULL WHERE market_id = $1`, [marketId]);
}
