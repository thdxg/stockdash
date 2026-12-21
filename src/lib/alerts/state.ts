// alert_events: de-duplication and status for /api/alerts (outside the book: notification plumbing).
//
// - A detected alert is upserted by key: first_seen_at / last_seen_at.
// - `state` is the fingerprint severity|state. When it changes, sent_at and acked_at are
//   cleared, so the alert is sent again; while it stays the same it is never re-sent.
// - An open row whose key is no longer detected gets resolved_at, but only if the section
//   that produces it ran successfully this time (a failed check must not "resolve" alerts).
// - A resolved key that is detected again is reopened as new (first_seen_at = now, not sent).
// - mark=sent sets sent_at on the given keys; mark=ack sets acked_at (확인). Both only on open rows.

import type { Queryable } from "../db/client";
import type { Alert, AlertSection } from "./rules";

export type AlertRow = {
  key: string;
  state: string;
  section: string;
  firstSeenAt: string;
  lastSeenAt: string;
  sentAt: string | null;
  ackedAt: string | null;
  resolvedAt: string | null;
};

export const fingerprint = (a: Pick<Alert, "severity" | "state">) => `${a.severity}|${a.state}`;

/** Pure: next rows for the detected alerts, and the open keys to resolve. */
export function reconcileAlertState(
  existing: AlertRow[],
  alerts: Alert[],
  okSections: ReadonlySet<AlertSection>,
  now: string,
): { rows: AlertRow[]; resolve: string[] } {
  const byKey = new Map(existing.map((r) => [r.key, r]));
  const rows: AlertRow[] = [];
  const seen = new Set<string>();
  for (const a of alerts) {
    if (seen.has(a.key)) continue;
    seen.add(a.key);
    const fp = fingerprint(a);
    const r = byKey.get(a.key);
    if (!r || r.resolvedAt != null) {
      rows.push({ key: a.key, state: fp, section: a.section, firstSeenAt: now, lastSeenAt: now, sentAt: null, ackedAt: null, resolvedAt: null });
    } else if (r.state !== fp) {
      rows.push({ ...r, state: fp, section: a.section, lastSeenAt: now, sentAt: null, ackedAt: null });
    } else {
      rows.push({ ...r, section: a.section, lastSeenAt: now });
    }
  }
  const resolve = existing
    .filter((r) => r.resolvedAt == null && !seen.has(r.key) && okSections.has(r.section as AlertSection))
    .map((r) => r.key);
  return { rows, resolve };
}

/** Alerts that should be pushed: open, not sent in this state, not acknowledged. */
export function pendingAlerts(alerts: Alert[], rows: Map<string, AlertRow>): Alert[] {
  return alerts.filter((a) => {
    const r = rows.get(a.key);
    return !r || (r.sentAt == null && r.ackedAt == null);
  });
}

const iso = (v: unknown) => (v == null ? null : new Date(v as string).toISOString());

function toRow(r: Record<string, unknown>): AlertRow {
  return {
    key: String(r.key),
    state: String(r.state),
    section: String(r.section),
    firstSeenAt: iso(r.first_seen_at)!,
    lastSeenAt: iso(r.last_seen_at)!,
    sentAt: iso(r.sent_at),
    ackedAt: iso(r.acked_at),
    resolvedAt: iso(r.resolved_at),
  };
}

/** Writes the detection result; returns the current row of every detected alert. */
export async function syncAlertState(db: Queryable & { transaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T> }, alerts: Alert[], okSections: ReadonlySet<AlertSection>, now = new Date()): Promise<Map<string, AlertRow>> {
  const keys = [...new Set(alerts.map((a) => a.key))];
  return db.transaction(async (tx) => {
    const existing = (
      await tx.query(`SELECT * FROM alert_events WHERE resolved_at IS NULL OR key IN (SELECT jsonb_array_elements_text($1::text::jsonb))`, [JSON.stringify(keys)])
    ).map(toRow);
    const { rows, resolve } = reconcileAlertState(existing, alerts, okSections, now.toISOString());
    const byKey = new Map(alerts.map((a) => [a.key, a]));
    for (const r of rows) {
      const a = byKey.get(r.key)!;
      await tx.query(
        `INSERT INTO alert_events (key, kind, category, section, severity, state, title, payload, first_seen_at, last_seen_at, sent_at, acked_at, resolved_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::text::jsonb, $9, $10, $11, $12, NULL)
         ON CONFLICT (key) DO UPDATE SET
           kind = EXCLUDED.kind, category = EXCLUDED.category, section = EXCLUDED.section, severity = EXCLUDED.severity,
           state = EXCLUDED.state, title = EXCLUDED.title, payload = EXCLUDED.payload,
           first_seen_at = EXCLUDED.first_seen_at, last_seen_at = EXCLUDED.last_seen_at,
           sent_at = EXCLUDED.sent_at, acked_at = EXCLUDED.acked_at, resolved_at = NULL`,
        [r.key, a.kind, a.category, r.section, a.severity, r.state, a.title, JSON.stringify({ details: a.details, symbol: a.symbol ?? null, name: a.name ?? null, version: a.version }), r.firstSeenAt, r.lastSeenAt, r.sentAt, r.ackedAt],
      );
    }
    if (resolve.length)
      await tx.query(`UPDATE alert_events SET resolved_at = $2 WHERE key IN (SELECT jsonb_array_elements_text($1::text::jsonb)) AND resolved_at IS NULL`, [JSON.stringify(resolve), now.toISOString()]);
    // Housekeeping: resolved rows older than 90 days carry no de-duplication value.
    await tx.query(`DELETE FROM alert_events WHERE resolved_at < $1`, [new Date(now.getTime() - 90 * 86_400_000).toISOString()]);
    return new Map(rows.map((r) => [r.key, r]));
  });
}

/** Marks open alerts as sent / acknowledged. Returns the keys actually changed. */
export async function markAlerts(db: Queryable, keys: string[], what: "sent" | "ack", now = new Date()): Promise<string[]> {
  if (!keys.length) return [];
  const col = what === "sent" ? "sent_at" : "acked_at";
  const rows = await db.query<{ key: string }>(
    `UPDATE alert_events SET ${col} = $2 WHERE key IN (SELECT jsonb_array_elements_text($1::text::jsonb)) AND resolved_at IS NULL RETURNING key`,
    [JSON.stringify(keys), now.toISOString()],
  );
  return rows.map((r) => String(r.key));
}

/** Rows resolved within the last `hours` (for the response's `resolved` list). */
export async function recentlyResolved(db: Queryable, hours = 24, now = new Date()): Promise<{ key: string; title: string; severity: string; resolvedAt: string }[]> {
  const rows = await db.query(`SELECT key, title, severity, resolved_at FROM alert_events WHERE resolved_at >= $1 ORDER BY resolved_at DESC LIMIT 50`, [
    new Date(now.getTime() - hours * 3_600_000).toISOString(),
  ]);
  return rows.map((r) => ({ key: String(r.key), title: String(r.title), severity: String(r.severity), resolvedAt: iso(r.resolved_at)! }));
}

// ---------------------------------------------------------------- feed reads and the /alerts page

/** Records that the scheduled task read the feed (and how many alerts it marked sent). */
export async function noteFeedRead(db: Queryable, now: Date, markedSent: number | null) {
  await db.query(
    `INSERT INTO alert_feed_state (id, last_read_at, last_mark_at, last_mark_count) VALUES (1, $1, $2, $3)
     ON CONFLICT (id) DO UPDATE SET last_read_at = EXCLUDED.last_read_at,
       last_mark_at = COALESCE(EXCLUDED.last_mark_at, alert_feed_state.last_mark_at),
       last_mark_count = CASE WHEN EXCLUDED.last_mark_at IS NULL THEN alert_feed_state.last_mark_count ELSE EXCLUDED.last_mark_count END`,
    [now.toISOString(), markedSent == null ? null : now.toISOString(), markedSent ?? 0],
  );
}

export type FeedState = { lastReadAt: string | null; lastMarkAt: string | null; lastMarkCount: number; /** The database's clock, for "n분 전". */ now: string };

export async function getFeedState(db: Queryable): Promise<FeedState> {
  const r = (await db.query(`SELECT f.*, now() AS db_now FROM (SELECT 1) one LEFT JOIN alert_feed_state f ON f.id = 1`))[0];
  return { lastReadAt: iso(r?.last_read_at), lastMarkAt: iso(r?.last_mark_at), lastMarkCount: Number(r?.last_mark_count ?? 0), now: iso(r?.db_now)! };
}

export type StoredAlert = AlertRow & {
  kind: string;
  category: string;
  severity: "urgent" | "warning" | "info";
  title: string;
  details: string[];
  symbol: string | null;
  version: string | null;
};

function toStored(r: Record<string, unknown>): StoredAlert {
  const p = (typeof r.payload === "string" ? JSON.parse(r.payload) : r.payload) as { details?: string[]; symbol?: string | null; version?: string } | null;
  return {
    ...toRow(r),
    kind: String(r.kind),
    category: String(r.category),
    severity: String(r.severity) as StoredAlert["severity"],
    title: String(r.title),
    details: Array.isArray(p?.details) ? p.details.map(String) : [],
    symbol: p?.symbol ?? null,
    version: p?.version ?? null,
  };
}

const SEVERITY_ORDER = `CASE severity WHEN 'urgent' THEN 0 WHEN 'warning' THEN 1 ELSE 2 END`;

/** Open alerts as of the last detection, most severe first. */
export async function listOpenAlerts(db: Queryable): Promise<StoredAlert[]> {
  const rows = await db.query(`SELECT * FROM alert_events WHERE resolved_at IS NULL ORDER BY ${SEVERITY_ORDER}, first_seen_at DESC`);
  return rows.map(toStored);
}

/** Recent history: every row ordered by its latest event (detected, sent, acknowledged, resolved). */
export async function listAlertHistory(db: Queryable, limit = 60): Promise<StoredAlert[]> {
  const rows = await db.query(
    `SELECT * FROM alert_events
      ORDER BY GREATEST(first_seen_at, COALESCE(sent_at, first_seen_at), COALESCE(acked_at, first_seen_at), COALESCE(resolved_at, first_seen_at)) DESC
      LIMIT $1`,
    [limit],
  );
  return rows.map(toStored);
}
