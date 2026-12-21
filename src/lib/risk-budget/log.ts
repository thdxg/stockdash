// Daily record of the risk budget per index (outside the book), like
// decision_snapshots: stored only on confirmed closes, keyed by the trading date
// of the last confirmed bar, re-running the same day overwrites. Called from the
// cron route right after the decision recorder, with the same snapshot.

import { getDb } from "../db/client";
import { marketDate, rowsFromSnapshot } from "../decision-log";
import type { MacroContext } from "../macro";
import type { ContextFlagId, FlagStatus } from "../macro/rules";
import type { MarketStage } from "../analysis";
import type { Snapshot } from "../snapshot";
import type { MarketId } from "../universe";
import type { BudgetLevel } from "./rules";
import { indexBudgets } from "./state";

export type BudgetRow = {
  tradeDate: string;
  market: MarketId;
  indexSymbol: string;
  indexLabel: string;
  indexClose: number | null;
  marketStage: MarketStage | null;
  volKind: "vix" | "realized" | null;
  volValue: number | null;
  highVol: boolean | null;
  flags: Partial<Record<ContextFlagId, FlagStatus>>;
  flagCount: number;
  level: BudgetLevel;
  exposurePct: number;
  riskMult: number;
  assumptionsVersion: string;
  createdAt?: string;
};

export function budgetRowsFrom(snap: Snapshot, macro: MacroContext, tradeDate: string): BudgetRow[] {
  return indexBudgets(snap, macro.flags).map((ib) => {
    const b = ib.budget;
    const v = snap.regime.volatility;
    return {
      tradeDate,
      market: snap.marketId,
      indexSymbol: ib.symbol,
      indexLabel: ib.label,
      indexClose: ib.close,
      marketStage: b.stage,
      volKind: v ? (snap.marketId === "us" ? "vix" : "realized") : null,
      volValue: v ? (snap.marketId === "us" ? v.value : v.value * 100) : null,
      highVol: b.highVol,
      flags: Object.fromEntries(macro.flags.map((f) => [f.id, f.status])),
      flagCount: b.raised.length,
      level: b.level,
      exposurePct: b.exposurePct,
      riskMult: b.riskMult,
      assumptionsVersion: b.version,
    };
  });
}

export type BudgetRecordResult =
  | { status: "recorded"; market: MarketId; tradeDate: string; count: number }
  | { status: "skipped"; market: MarketId; reason: "provisional" | "already-recorded" | "no-date"; message: string }
  | { status: "failed"; market: MarketId; message: string };

export async function recordRiskBudget(
  snap: Snapshot,
  macro: MacroContext,
  opts: { force?: boolean; now?: Date } = {},
): Promise<BudgetRecordResult> {
  const market = snap.marketId;
  if (snap.provisional) return { status: "skipped", market, reason: "provisional", message: "장중 잠정 봉이 있어 위험 예산을 기록하지 않습니다." };
  const { tradeDate } = rowsFromSnapshot(snap);
  if (!tradeDate) return { status: "skipped", market, reason: "no-date", message: "확정 거래일을 정하지 못했습니다." };
  const db = await getDb();
  const existing = await db.query<{ n: string | number }>(
    `SELECT count(*) AS n FROM risk_budget_snapshots WHERE market = $1 AND trade_date = $2`,
    [market, tradeDate],
  );
  if (Number(existing[0]?.n ?? 0) > 0 && tradeDate < marketDate(opts.now ?? new Date(), market) && !opts.force) {
    return { status: "skipped", market, reason: "already-recorded", message: `${tradeDate} 위험 예산이 이미 기록돼 있습니다.` };
  }
  const rows = budgetRowsFrom(snap, macro, tradeDate);
  await db.transaction(async (tx) => {
    for (const r of rows) {
      await tx.query(
        `INSERT INTO risk_budget_snapshots
           (trade_date, market, index_symbol, index_label, index_close, market_stage, vol_kind, vol_value, high_vol,
            flags, flag_count, level, exposure_pct, risk_mult, assumptions_version, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::text::jsonb, $11, $12, $13, $14, $15, now())
         ON CONFLICT (trade_date, market, index_symbol) DO UPDATE SET
           index_label = EXCLUDED.index_label,
           index_close = EXCLUDED.index_close,
           market_stage = EXCLUDED.market_stage,
           vol_kind = EXCLUDED.vol_kind,
           vol_value = EXCLUDED.vol_value,
           high_vol = EXCLUDED.high_vol,
           flags = EXCLUDED.flags,
           flag_count = EXCLUDED.flag_count,
           level = EXCLUDED.level,
           exposure_pct = EXCLUDED.exposure_pct,
           risk_mult = EXCLUDED.risk_mult,
           assumptions_version = EXCLUDED.assumptions_version,
           created_at = now()`,
        [
          r.tradeDate,
          r.market,
          r.indexSymbol,
          r.indexLabel,
          r.indexClose,
          r.marketStage,
          r.volKind,
          r.volValue,
          r.highVol,
          JSON.stringify(r.flags),
          r.flagCount,
          r.level,
          r.exposurePct,
          r.riskMult,
          r.assumptionsVersion,
        ],
      );
    }
  });
  return { status: "recorded", market, tradeDate, count: rows.length };
}

type DbRow = {
  trade_date: string;
  market: string;
  index_symbol: string;
  index_label: string;
  index_close: number | null;
  market_stage: string | null;
  vol_kind: string | null;
  vol_value: number | null;
  high_vol: boolean | null;
  flags: unknown;
  flag_count: number;
  level: number;
  exposure_pct: number;
  risk_mult: number;
  assumptions_version: string;
  created_at: Date | string;
};

export async function listBudgetRows(market: MarketId): Promise<BudgetRow[]> {
  const db = await getDb();
  const rows = await db.query<DbRow>(`SELECT * FROM risk_budget_snapshots WHERE market = $1 ORDER BY trade_date, index_symbol`, [market]);
  return rows.map((r) => ({
    tradeDate: r.trade_date,
    market: r.market as MarketId,
    indexSymbol: r.index_symbol,
    indexLabel: r.index_label,
    indexClose: r.index_close == null ? null : Number(r.index_close),
    marketStage: r.market_stage as MarketStage | null,
    volKind: r.vol_kind as BudgetRow["volKind"],
    volValue: r.vol_value == null ? null : Number(r.vol_value),
    highVol: r.high_vol,
    flags: (typeof r.flags === "string" ? JSON.parse(r.flags) : r.flags) as BudgetRow["flags"],
    flagCount: Number(r.flag_count),
    level: Number(r.level) as BudgetLevel,
    exposurePct: Number(r.exposure_pct),
    riskMult: Number(r.risk_mult),
    assumptionsVersion: r.assumptions_version,
    createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
  }));
}
