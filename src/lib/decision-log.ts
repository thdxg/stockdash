// Daily record of the app's 매수 검토 / 관망 / 배제 decisions, so they can be
// checked against what prices did afterwards (docs/chart-lessons/ch29).
//
// - Only decisions on confirmed daily closes are stored. If any bar in the
//   snapshot is 장중 잠정 (the session is open), nothing is stored.
// - The row is keyed by the trading date of the last confirmed bar in the
//   market's own time zone, not by the date the job ran.
// - Re-running on the same trading day overwrites (upsert). When the last
//   confirmed bar is older than today (holiday, weekend, provider lag) and that
//   date is already recorded, the run is skipped instead.
//
// Market data is public, but the table lives in the private database, so this
// module is only called from the cron route (CRON_SECRET) and private pages.

import { getDb } from "./db/client";
import { computeSnapshot, type Snapshot } from "./snapshot";
import type { Decision, MarketStage, WaitFlagId } from "./analysis";
import type { CoverageStatus } from "./events/types";
import type { MaPositionCode } from "./ma-position";
import type { MarketId } from "./universe";

export const MARKET_TZ: Record<MarketId, string> = { us: "America/New_York", kr: "Asia/Seoul" };

/** 'YYYY-MM-DD' of a bar time (unix seconds) or a Date in the market's time zone. */
export function marketDate(t: number | Date, marketId: MarketId): string {
  const d = typeof t === "number" ? new Date(t * 1000) : t;
  return d.toLocaleDateString("en-CA", { timeZone: MARKET_TZ[marketId] });
}

export type DecisionRow = {
  tradeDate: string;
  market: MarketId;
  symbol: string;
  close: number;
  decision: Decision;
  waitFlags: WaitFlagId[];
  maType: MaPositionCode;
  score: number;
  marketStage: MarketStage | null;
  sectorId: string | null;
  assumptionsVersion: string;
  /** Disclosure coverage at decision time; null on rows recorded before schema v4. */
  eventCheck: CoverageStatus | null;
  /** Population the decision came from (snapshot.universe.tag); null before schema v7. */
  universe: string | null;
  /** Confirmed sessions in the current A–F type at the trade date (1 = changed that day); null before schema v12 or when longer than the lookback is unknown. */
  typeDays: number | null;
  /** Type before the current run; null when unknown. */
  prevType: MaPositionCode | null;
  createdAt?: string;
};

/**
 * Rows for one snapshot. The trading date is the newest confirmed bar among the
 * stocks; stocks whose last confirmed bar is older (halted, missing data) are
 * left out rather than stored under a date they did not trade.
 */
export function rowsFromSnapshot(snap: Snapshot): { tradeDate: string | null; rows: DecisionRow[]; stale: string[] } {
  const dated = snap.stocks.map((s) => ({ s, date: marketDate(s.closeTime, snap.marketId) }));
  const tradeDate = dated.reduce<string | null>((max, x) => (max == null || x.date > max ? x.date : max), null);
  const rows: DecisionRow[] = [];
  const stale: string[] = [];
  for (const { s, date } of dated) {
    if (date !== tradeDate) {
      stale.push(s.symbol);
      continue;
    }
    rows.push({
      tradeDate: date,
      market: snap.marketId,
      symbol: s.symbol,
      close: s.close,
      decision: s.decision.decision,
      waitFlags: s.decision.flags.map((f) => f.id),
      maType: s.position.code,
      score: s.score,
      marketStage: s.stage,
      sectorId: s.sectorId,
      assumptionsVersion: snap.assumptions,
      eventCheck: s.decision.eventCheck,
      universe: snap.universe.tag,
      typeDays: s.position.code === "na" ? null : s.typeHistory.days,
      prevType: s.typeHistory.prev,
    });
  }
  return { tradeDate, rows, stale };
}

export type RecordResult =
  | { status: "recorded"; market: MarketId; tradeDate: string; count: number; overwritten: number; stale: string[]; errors: number }
  | { status: "skipped"; market: MarketId; reason: "provisional" | "already-recorded"; tradeDate: string | null; message: string }
  | { status: "failed"; market: MarketId; message: string };

export async function recordDecisions(
  marketId: MarketId,
  opts: { force?: boolean; now?: Date; snap?: Snapshot } = {},
): Promise<RecordResult> {
  const snap = opts.snap ?? (await computeSnapshot(marketId));
  if (snap.provisional) {
    return {
      status: "skipped",
      market: marketId,
      reason: "provisional",
      tradeDate: null,
      message: "장중 잠정 봉이 있어 기록하지 않습니다 (확정 종가만 기록).",
    };
  }
  const { tradeDate, rows, stale } = rowsFromSnapshot(snap);
  if (!tradeDate || rows.length === 0) {
    return { status: "failed", market: marketId, message: `기록할 종목이 없습니다 (${snap.errors.length}개 불러오기 실패).` };
  }

  const db = await getDb();
  const existing = await db.query<{ n: string | number }>(
    `SELECT count(*) AS n FROM decision_snapshots WHERE market = $1 AND trade_date = $2`,
    [marketId, tradeDate],
  );
  const already = Number(existing[0]?.n ?? 0);
  const today = marketDate(opts.now ?? new Date(), marketId);
  if (already > 0 && tradeDate < today && !opts.force) {
    return {
      status: "skipped",
      market: marketId,
      reason: "already-recorded",
      tradeDate,
      message: `마지막 확정 봉(${tradeDate})이 이미 기록돼 있습니다 (휴장일 또는 데이터 미갱신).`,
    };
  }

  // Multi-row upserts: the wide universe is several hundred rows per market and day.
  await db.transaction(async (tx) => {
    for (let i = 0; i < rows.length; i += 200) {
      const part = rows.slice(i, i + 200);
      const params: unknown[] = [];
      const values = part
        .map((r) => {
          params.push(r.tradeDate, r.market, r.symbol, r.close, r.decision, JSON.stringify(r.waitFlags), r.maType, r.score, r.marketStage, r.sectorId, r.assumptionsVersion, r.eventCheck, r.universe, r.typeDays, r.prevType);
          const k = params.length - 15;
          const ph = Array.from({ length: 15 }, (_, j) => (j === 5 ? `$${k + j + 1}::text::jsonb` : `$${k + j + 1}`));
          return `(${ph.join(", ")}, now())`;
        })
        .join(", ");
      await tx.query(
        `INSERT INTO decision_snapshots
           (trade_date, market, symbol, close, decision, wait_flags, ma_type, score, market_stage, sector_id, assumptions_version, event_check, universe, type_days, prev_type, created_at)
         VALUES ${values}
         ON CONFLICT (trade_date, market, symbol) DO UPDATE SET
           close = EXCLUDED.close,
           decision = EXCLUDED.decision,
           wait_flags = EXCLUDED.wait_flags,
           ma_type = EXCLUDED.ma_type,
           score = EXCLUDED.score,
           market_stage = EXCLUDED.market_stage,
           sector_id = EXCLUDED.sector_id,
           assumptions_version = EXCLUDED.assumptions_version,
           event_check = EXCLUDED.event_check,
           universe = EXCLUDED.universe,
           type_days = EXCLUDED.type_days,
           prev_type = EXCLUDED.prev_type,
           created_at = now()`,
        params,
      );
    }
  });
  return { status: "recorded", market: marketId, tradeDate, count: rows.length, overwritten: already, stale, errors: snap.errors.length };
}

type DbRow = {
  trade_date: string;
  market: string;
  symbol: string;
  close: number;
  decision: string;
  wait_flags: unknown;
  ma_type: string;
  score: number;
  market_stage: string | null;
  sector_id: string | null;
  assumptions_version: string;
  event_check: string | null;
  universe: string | null;
  type_days: number | null;
  prev_type: string | null;
  created_at: Date | string;
};

export async function listDecisionRows(marketId: MarketId): Promise<DecisionRow[]> {
  const db = await getDb();
  const rows = await db.query<DbRow>(
    `SELECT * FROM decision_snapshots WHERE market = $1 ORDER BY trade_date, symbol`,
    [marketId],
  );
  return rows.map((r) => ({
    tradeDate: r.trade_date,
    market: r.market as MarketId,
    symbol: r.symbol,
    close: Number(r.close),
    decision: r.decision as Decision,
    waitFlags: (typeof r.wait_flags === "string" ? JSON.parse(r.wait_flags) : r.wait_flags) as WaitFlagId[],
    maType: r.ma_type as MaPositionCode,
    score: Number(r.score),
    marketStage: r.market_stage as MarketStage | null,
    sectorId: r.sector_id,
    assumptionsVersion: r.assumptions_version,
    eventCheck: (r.event_check as CoverageStatus | null) ?? null,
    universe: r.universe ?? null,
    typeDays: r.type_days == null ? null : Number(r.type_days),
    prevType: (r.prev_type as MaPositionCode | null) ?? null,
    createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
  }));
}
