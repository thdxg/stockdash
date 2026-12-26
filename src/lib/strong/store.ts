// Database side of 강한종목발굴: the daily record (strong_snapshots) and the candidates'
// foreign flows (stock_foreign_flows). Also used by the Kiwoom worker, so nothing here
// may import Next modules or the snapshot at runtime.

import { getDb, type Queryable } from "../db/client";
import { rankStrong, withForeign, type ForeignFlows, type StrongFacts, type StrongList, type StrongTier } from "./rules";

export type StrongRow = {
  tradeDate: string;
  symbol: string;
  name: string;
  tier: StrongTier;
  rank: number;
  /** On the page that day (within the per-tier cap). */
  listed: boolean;
  early: boolean;
  n: number;
  signals: StrongFacts["signals"];
  dayExcess: number;
  close: number;
  assumptionsVersion: string;
  universe: string;
};

type StoredRow = Omit<StrongRow, "tradeDate">;

const parse = <T>(v: unknown): T => (typeof v === "string" ? JSON.parse(v) : v) as T;

async function replaceRows(tx: Queryable, tradeDate: string, rows: StoredRow[]) {
  await tx.query(`DELETE FROM strong_snapshots WHERE trade_date = $1`, [tradeDate]);
  for (const r of rows)
    await tx.query(
      `INSERT INTO strong_snapshots
         (trade_date, symbol, name, tier, rank, listed, early, n, signals, day_excess, close, assumptions_version, universe)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::text::jsonb, $10, $11, $12, $13)`,
      [tradeDate, r.symbol, r.name, r.tier, r.rank, r.listed, r.early, r.n, JSON.stringify(r.signals), r.dayExcess, r.close, r.assumptionsVersion, r.universe],
    );
}

const rerank = (rows: StoredRow[], flows: ForeignFlows): StoredRow[] => {
  const { picks, rest } = rankStrong(withForeign(rows, flows));
  return [...picks.map((r) => ({ ...r, listed: true })), ...rest.map((r) => ({ ...r, listed: false }))];
};

export type StrongRecordResult =
  | { status: "recorded"; tradeDate: string; listed: number; candidates: number }
  | { status: "skipped"; message: string }
  | { status: "failed"; message: string };

/** Stores the day's list on confirmed closes. Re-running the same date replaces it. */
export async function recordStrong(list: StrongList | null | undefined, tradeDate: string, universe: string): Promise<StrongRecordResult> {
  if (!list) return { status: "skipped", message: "강한종목 목록이 계산되지 않았습니다 (가격 저장소 없음 또는 지수 시세 실패)." };
  if (list.tradeDate !== tradeDate) return { status: "skipped", message: `목록 기준일(${list.tradeDate ?? "없음"})이 기록일(${tradeDate})과 다릅니다.` };
  const db = await getDb();
  const flows = await loadForeignFlows(tradeDate, db);
  const rows = rerank(
    [...list.picks, ...(list.rest ?? [])].map((p) => ({
      symbol: p.symbol,
      name: p.name,
      tier: p.tier,
      rank: p.rank,
      listed: true,
      early: p.early,
      n: p.n,
      signals: p.signals,
      dayExcess: p.dayExcess,
      close: p.close,
      assumptionsVersion: list.version,
      universe,
    })),
    flows,
  );
  await db.transaction((tx) => replaceRows(tx, tradeDate, rows));
  return { status: "recorded", tradeDate, listed: rows.filter((r) => r.listed).length, candidates: rows.length };
}

type DbRow = Record<string, unknown>;
const fromDb = (r: DbRow): StrongRow => ({
  tradeDate: String(r.trade_date),
  symbol: String(r.symbol),
  name: String(r.name),
  tier: r.tier as StrongTier,
  rank: Number(r.rank),
  listed: Boolean(r.listed),
  early: Boolean(r.early),
  n: Number(r.n),
  signals: parse(r.signals),
  dayExcess: Number(r.day_excess),
  close: Number(r.close),
  assumptionsVersion: String(r.assumptions_version),
  universe: String(r.universe),
});

/** Every recorded list, oldest first (listed stocks only). */
export async function listStrongRows(): Promise<StrongRow[]> {
  const db = await getDb();
  return (await db.query(`SELECT * FROM strong_snapshots WHERE listed ORDER BY trade_date, tier, rank`)).map(fromDb);
}

// ---------------------------------------------------------------- foreign flows

export async function loadForeignFlows(tradeDate: string, q?: Queryable): Promise<ForeignFlows> {
  const db = q ?? (await getDb());
  const rows = await db.query<{ symbol: string; net_5d: unknown }>(`SELECT symbol, net_5d FROM stock_foreign_flows WHERE trade_date = $1`, [tradeDate]);
  return new Map(rows.map((r) => [r.symbol, r.net_5d == null ? null : Number(r.net_5d)]));
}

/** The latest recorded list's candidates that have not been looked up yet, list order first. */
export async function pendingFlows(): Promise<{ tradeDate: string | null; symbols: string[] }> {
  const db = await getDb();
  const rows = await db.query<{ trade_date: string; symbol: string; done: unknown }>(
    `SELECT s.trade_date, s.symbol, f.symbol AS done
       FROM strong_snapshots s LEFT JOIN stock_foreign_flows f ON f.trade_date = s.trade_date AND f.symbol = s.symbol
      WHERE s.trade_date = (SELECT max(trade_date) FROM strong_snapshots)
      ORDER BY s.rank, s.tier`,
  );
  return { tradeDate: rows[0]?.trade_date ?? null, symbols: rows.filter((r) => r.done == null).map((r) => r.symbol) };
}

export async function saveForeignFlow(tradeDate: string, symbol: string, r: { net: number | null; note: string | null }, source: string) {
  const db = await getDb();
  await db.query(
    `INSERT INTO stock_foreign_flows (trade_date, symbol, net_5d, source, note, fetched_at) VALUES ($1, $2, $3, $4, $5, now())
     ON CONFLICT (trade_date, symbol) DO UPDATE SET net_5d = EXCLUDED.net_5d, source = EXCLUDED.source, note = EXCLUDED.note, fetched_at = now()`,
    [tradeDate, symbol, r.net, source, r.note],
  );
}

/** Re-ranks a recorded list once its flows are in, by the same rule as the page. */
export async function applyFlowsToRecord(tradeDate: string): Promise<number> {
  const db = await getDb();
  return db.transaction(async (tx) => {
    const rows = (await tx.query(`SELECT * FROM strong_snapshots WHERE trade_date = $1 FOR UPDATE`, [tradeDate])).map(fromDb);
    if (rows.length) await replaceRows(tx, tradeDate, rerank(rows, await loadForeignFlows(tradeDate, tx)));
    return rows.length;
  });
}
