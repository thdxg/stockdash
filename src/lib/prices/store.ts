// price_bars / price_symbols / price_runs access. Public market data only (no
// personal data), so the cached snapshot may read it.

import { getDb, type Queryable } from "../db/client";
import type { DayBar } from "./fetch";

export type SymbolState = {
  symbol: string;
  market: string;
  name: string;
  currency: string;
  exchange: string;
  bars: number;
  firstD: string | null;
  lastD: string | null;
  checkedD: string | null;
  lastOkAt: number | null;
  lastAttemptAt: number | null;
  failCount: number;
  lastError: string | null;
  backfilledAt: number | null;
  rebackfills: number;
};

// Symbol lists go in as one JSON text parameter cast `$1::text::jsonb`. A bare
// `$1::jsonb` lets the `postgres` driver type the parameter as jsonb and
// JSON-encode the already-stringified array again, so Postgres sees a string
// scalar ("cannot extract elements from a scalar").

const ms = (v: unknown) => (v == null ? null : new Date(v as string).getTime());
const str = (v: unknown) => (v == null ? null : String(v));

export async function loadStates(symbols: string[]): Promise<Map<string, SymbolState>> {
  const out = new Map<string, SymbolState>();
  if (!symbols.length) return out;
  const db = await getDb();
  const rows = await db.query(`SELECT * FROM price_symbols WHERE symbol IN (SELECT jsonb_array_elements_text($1::text::jsonb))`, [JSON.stringify(symbols)]);
  for (const r of rows)
    out.set(String(r.symbol), {
      symbol: String(r.symbol),
      market: String(r.market),
      name: String(r.name ?? ""),
      currency: String(r.currency ?? ""),
      exchange: String(r.exchange ?? ""),
      bars: Number(r.bars ?? 0),
      firstD: str(r.first_d),
      lastD: str(r.last_d),
      checkedD: str(r.checked_d),
      lastOkAt: ms(r.last_ok_at),
      lastAttemptAt: ms(r.last_attempt_at),
      failCount: Number(r.fail_count ?? 0),
      lastError: str(r.last_error),
      backfilledAt: ms(r.backfilled_at),
      rebackfills: Number(r.rebackfills ?? 0),
    });
  return out;
}

/** Stored closes for the overlap check (split / revision detection). */
export async function storedCloses(symbol: string, fromD: string): Promise<Map<string, number>> {
  const db = await getDb();
  const rows = await db.query<{ d: string; c: number }>(`SELECT d, c FROM price_bars WHERE symbol = $1 AND d >= $2`, [symbol, fromD]);
  return new Map(rows.map((r) => [String(r.d), Number(r.c)]));
}

async function upsertBarRows(q: Queryable, symbol: string, bars: DayBar[], chunk = 250) {
  for (let i = 0; i < bars.length; i += chunk) {
    const part = bars.slice(i, i + chunk);
    const params: unknown[] = [];
    const values = part
      .map((b) => {
        params.push(symbol, b.d, b.t, b.o, b.h, b.l, b.c, b.v);
        const k = params.length - 8;
        return `($${k + 1}, $${k + 2}, $${k + 3}, $${k + 4}, $${k + 5}, $${k + 6}, $${k + 7}, $${k + 8})`;
      })
      .join(", ");
    await q.query(
      `INSERT INTO price_bars (symbol, d, t, o, h, l, c, v) VALUES ${values}
       ON CONFLICT (symbol, d) DO UPDATE SET t = EXCLUDED.t, o = EXCLUDED.o, h = EXCLUDED.h, l = EXCLUDED.l, c = EXCLUDED.c, v = EXCLUDED.v`,
      params,
    );
  }
}

export type WriteMeta = {
  market: string;
  name: string | null;
  currency: string;
  exchange: string;
  checkedD: string | null;
  /** "full": the stored history was replaced (first backfill or re-backfill). */
  mode: "full" | "incremental";
  rebackfillReason?: string;
};

/** Stores fetched bars and marks the symbol as successfully updated. */
export async function writeBars(symbol: string, bars: DayBar[], meta: WriteMeta) {
  const db = await getDb();
  await db.transaction(async (tx) => {
    if (meta.mode === "full") await tx.query(`DELETE FROM price_bars WHERE symbol = $1`, [symbol]);
    if (bars.length) await upsertBarRows(tx, symbol, bars);
    const agg = (
      await tx.query<{ n: number; first_d: string | null; last_d: string | null }>(
        `SELECT count(*)::int AS n, min(d) AS first_d, max(d) AS last_d FROM price_bars WHERE symbol = $1`,
        [symbol],
      )
    )[0];
    const re = meta.rebackfillReason ?? null;
    await tx.query(
      `INSERT INTO price_symbols (symbol, market, name, currency, exchange, bars, first_d, last_d, checked_d, last_ok_at, last_attempt_at,
                                  fail_count, last_error, backfilled_at, rebackfills, last_rebackfill_reason)
       VALUES ($1, $2, COALESCE($3, ''), $4, $5, $6, $7, $8, $9, now(), now(), 0, NULL, CASE WHEN $10 THEN now() END, CASE WHEN $11::text IS NULL THEN 0 ELSE 1 END, $11)
       ON CONFLICT (symbol) DO UPDATE SET
         market = EXCLUDED.market,
         name = COALESCE($3, price_symbols.name),
         currency = EXCLUDED.currency,
         exchange = EXCLUDED.exchange,
         bars = EXCLUDED.bars,
         first_d = EXCLUDED.first_d,
         last_d = EXCLUDED.last_d,
         checked_d = COALESCE(EXCLUDED.checked_d, price_symbols.checked_d),
         last_ok_at = now(),
         last_attempt_at = now(),
         fail_count = 0,
         last_error = NULL,
         backfilled_at = CASE WHEN $10 THEN now() ELSE price_symbols.backfilled_at END,
         rebackfills = price_symbols.rebackfills + CASE WHEN $11::text IS NULL THEN 0 ELSE 1 END,
         last_rebackfill_reason = COALESCE($11, price_symbols.last_rebackfill_reason)`,
      [symbol, meta.market, meta.name, meta.currency, meta.exchange, agg.n, agg.first_d, agg.last_d, meta.checkedD, meta.mode === "full", re],
    );
  });
}

export async function markFailed(symbol: string, market: string, error: string) {
  const db = await getDb();
  await db.query(
    `INSERT INTO price_symbols (symbol, market, last_attempt_at, fail_count, last_error) VALUES ($1, $2, now(), 1, $3)
     ON CONFLICT (symbol) DO UPDATE SET last_attempt_at = now(), fail_count = price_symbols.fail_count + 1, last_error = $3`,
    [symbol, market, error.slice(0, 300)],
  );
}

export type PriceRun = {
  id: string;
  market: string;
  startedAt: number;
  durationMs: number;
  targets: number;
  processed: number;
  ok: number;
  failed: number;
  backfilled: number;
  rebackfilled: number;
  remaining: number;
  errors: string[];
};

export async function saveRun(r: PriceRun) {
  const db = await getDb();
  await db.query(
    `INSERT INTO price_runs (id, market, started_at, duration_ms, targets, processed, ok, failed, backfilled, rebackfilled, remaining, errors)
     VALUES ($1, $2, to_timestamp($3 / 1000.0), $4, $5, $6, $7, $8, $9, $10, $11, $12::text::jsonb)`,
    [r.id, r.market, r.startedAt, r.durationMs, r.targets, r.processed, r.ok, r.failed, r.backfilled, r.rebackfilled, r.remaining, JSON.stringify(r.errors.slice(0, 30))],
  );
}

export async function recentRuns(market: string, limit = 20): Promise<PriceRun[]> {
  const db = await getDb();
  const rows = await db.query(`SELECT * FROM price_runs WHERE market = $1 ORDER BY started_at DESC LIMIT $2`, [market, limit]);
  return rows.map((r) => ({
    id: String(r.id),
    market: String(r.market),
    startedAt: ms(r.started_at) ?? 0,
    durationMs: Number(r.duration_ms),
    targets: Number(r.targets),
    processed: Number(r.processed),
    ok: Number(r.ok),
    failed: Number(r.failed),
    backfilled: Number(r.backfilled),
    rebackfilled: Number(r.rebackfilled),
    remaining: Number(r.remaining),
    errors: typeof r.errors === "string" ? JSON.parse(r.errors) : ((r.errors as string[]) ?? []),
  }));
}

export type StoredSeries = { symbol: string; name: string; currency: string; exchange: string; lastD: string | null; bars: DayBar[] };

/** Stored confirmed bars from `fromD` for many symbols (one query). */
export async function readBars(symbols: string[], fromD: string): Promise<Map<string, StoredSeries>> {
  const out = new Map<string, StoredSeries>();
  if (!symbols.length) return out;
  const db = await getDb();
  const [meta, rows] = await Promise.all([
    db.query(`SELECT symbol, name, currency, exchange, last_d FROM price_symbols WHERE symbol IN (SELECT jsonb_array_elements_text($1::text::jsonb)) AND bars > 0`, [JSON.stringify(symbols)]),
    db.query<{ symbol: string; d: string; t: number; o: number; h: number; l: number; c: number; v: number }>(
      `SELECT symbol, d, t, o, h, l, c, v FROM price_bars WHERE symbol IN (SELECT jsonb_array_elements_text($1::text::jsonb)) AND d >= $2 ORDER BY symbol, d`,
      [JSON.stringify(symbols), fromD],
    ),
  ]);
  for (const m of meta)
    out.set(String(m.symbol), {
      symbol: String(m.symbol),
      name: String(m.name ?? ""),
      currency: String(m.currency ?? ""),
      exchange: String(m.exchange ?? ""),
      lastD: str(m.last_d),
      bars: [],
    });
  for (const r of rows) {
    const s = out.get(r.symbol);
    if (s) s.bars.push({ d: String(r.d), t: Number(r.t), o: Number(r.o), h: Number(r.h), l: Number(r.l), c: Number(r.c), v: Number(r.v) });
  }
  return out;
}
