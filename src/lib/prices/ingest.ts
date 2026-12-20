// Daily-bar ingest into price_bars: the first run backfills two years per symbol,
// later runs fetch only the last couple of weeks after each market's close.
//
// - One call handles one market inside a time budget (Vercel function limit):
//   symbols never stored and symbols that failed come first, the rest by oldest
//   successful update. What does not fit is `remaining` for the next call.
// - Requests are paced per provider (throttle.ts); a failure is recorded on the
//   symbol and retried first in the next run.
// - Split / bonus-issue / revision detection: the stored closes of the overlap
//   window are compared with the fresh ones. If any differs by more than
//   PRICE_ASSUMED.revisionTolerance, the provider has re-adjusted history: the
//   symbol is re-backfilled (all stored bars replaced), and the reason recorded.

import { MARKETS, marketForSymbol } from "../markets";
import { sessionFor } from "../market-data";
import type { MarketId } from "../universe";
import { loadUniverse } from "../stock-universe";
import { fetchBarsSince, type DayBar } from "./fetch";
import { PROVIDER_PACE } from "./throttle";
import { loadStates, markFailed, saveRun, storedCloses, writeBars, type PriceRun, type SymbolState } from "./store";

/** 가정값 (ingest mechanics, not analysis rules). */
export const PRICE_ASSUMED = {
  /** Years of history kept per symbol (SMA200 slope + 252-day RS need more than one). */
  years: 2,
  /** Incremental fetch starts this many calendar days before the last stored date (overlap check). */
  overlapDays: 14,
  /** Overlap close difference that counts as a re-adjusted history (split, 무상증자…). */
  revisionTolerance: 0.02,
  /** Work budget per call, below the 60 s function limit. */
  budgetMs: 45_000,
  /** After this many consecutive failures a symbol moves to the back of the queue. */
  maxFailFirst: 5,
  /** Minutes after the regular close before the day's bar counts as final. */
  closeBufferMin: 10,
} as const;

const REF_SYMBOL: Record<MarketId, string> = { kr: "005930.KS", us: "AAPL" };

function localParts(date: Date, tz: string) {
  const p = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? "";
  return { day: `${g("year")}-${g("month")}-${g("day")}`, weekday: g("weekday"), minutes: Number(g("hour")) * 60 + Number(g("minute")) };
}

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const weekday = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay();

/**
 * The latest trading date whose close should be final by `now` (weekdays only;
 * holidays are not modeled: on a holiday no bar appears and the symbol is
 * simply checked again next run).
 */
export function expectedSessionDate(market: MarketId, now = new Date()): string {
  const s = sessionFor(REF_SYMBOL[market])!;
  const p = localParts(now, s.tz);
  let d = p.minutes >= s.close + PRICE_ASSUMED.closeBufferMin ? p.day : addDays(p.day, -1);
  while (weekday(d) === 0 || weekday(d) === 6) d = addDays(d, -1);
  return d;
}

/** Overlap check: the first date whose stored close differs beyond the tolerance. */
export function detectRevision(stored: Map<string, number>, fresh: DayBar[], tol: number = PRICE_ASSUMED.revisionTolerance) {
  for (const b of fresh) {
    const old = stored.get(b.d);
    if (old == null || old <= 0) continue;
    const diff = Math.abs(b.c / old - 1);
    if (diff > tol) return { d: b.d, old, fresh: b.c, diff };
  }
  return null;
}

export type IngestTarget = { symbol: string; name: string };

/** Index-member universe + the market's benchmarks, sector ETFs and tickers + extra (watch/held). */
export async function ingestTargets(market: MarketId, extra: string[] = []): Promise<IngestTarget[]> {
  const cfg = MARKETS[market];
  const u = await loadUniverse(market);
  const out = new Map<string, string>();
  for (const m of u.members) out.set(m.symbol, m.name);
  for (const s of cfg.sectors) {
    out.set(s.etf, s.name);
    for (const x of s.stocks) if (!out.has(x)) out.set(x, cfg.names?.[x] ?? x);
  }
  for (const s of extra) if (!out.has(s) && marketForSymbol(s).id === market) out.set(s, s);
  return Array.from(out, ([symbol, name]) => ({ symbol, name }));
}

/** What is to be done for one symbol now. */
export function plan(st: SymbolState | undefined, expectedD: string): "backfill" | "update" | "fresh" {
  if (!st || st.bars === 0 || !st.lastD) return "backfill";
  if (st.checkedD && st.checkedD >= expectedD) return "fresh";
  return "update";
}

function priority(st: SymbolState | undefined): number {
  if (!st || st.bars === 0) return 0; // never stored
  if (st.failCount > 0 && st.failCount < PRICE_ASSUMED.maxFailFirst) return 1; // retry first
  if (st.failCount >= PRICE_ASSUMED.maxFailFirst) return 3; // chronic failure: after the rest
  return 2;
}

export type IngestOptions = {
  budgetMs?: number;
  /** Extra symbols to keep (watch list / holdings), any market: filtered to this one. */
  extra?: string[];
  /** Only these symbols (tests, manual repair). */
  only?: string[];
  now?: Date;
  log?: (line: string) => void;
};

export type IngestResult = PriceRun & { expectedD: string; fresh: number };

export async function runIngest(market: MarketId, opts: IngestOptions = {}): Promise<IngestResult> {
  const started = Date.now();
  const budget = opts.budgetMs ?? PRICE_ASSUMED.budgetMs;
  const expectedD = expectedSessionDate(market, opts.now);
  const all = opts.only ? opts.only.map((symbol) => ({ symbol, name: symbol })) : await ingestTargets(market, opts.extra);
  const states = await loadStates(all.map((t) => t.symbol));

  const work = all
    .map((t) => ({ t, st: states.get(t.symbol), what: plan(states.get(t.symbol), expectedD) }))
    .filter((w) => w.what !== "fresh")
    .sort(
      (a, b) =>
        priority(a.st) - priority(b.st) ||
        (a.st?.lastOkAt ?? 0) - (b.st?.lastOkAt ?? 0) ||
        (a.st?.lastAttemptAt ?? 0) - (b.st?.lastAttemptAt ?? 0),
    );

  const r: IngestResult = {
    id: `${market}-${new Date(started).toISOString()}`,
    market,
    startedAt: started,
    durationMs: 0,
    targets: all.length,
    processed: 0,
    ok: 0,
    failed: 0,
    backfilled: 0,
    rebackfilled: 0,
    remaining: 0,
    errors: [],
    expectedD,
    fresh: all.length - work.length,
  };

  const fullFrom = addDays(expectedD, -Math.round(PRICE_ASSUMED.years * 365.25) - 7);
  async function one(w: (typeof work)[number]) {
    const sym = w.t.symbol;
    try {
      if (w.what === "backfill") {
        const f = await fetchBarsSince(sym, fullFrom);
        if (!f.bars.length) throw new Error(`${sym}: empty history`);
        await writeBars(sym, f.bars, { market, name: f.name ?? w.t.name, currency: f.currency, exchange: f.exchange, checkedD: checked(f.bars), mode: "full" });
        r.backfilled++;
      } else {
        const from = addDays(w.st!.lastD!, -PRICE_ASSUMED.overlapDays);
        const f = await fetchBarsSince(sym, from);
        const rev = detectRevision(await storedCloses(sym, from), f.bars);
        if (rev) {
          const full = await fetchBarsSince(sym, fullFrom);
          const reason = `${rev.d} 종가 ${rev.old} → ${rev.fresh} (${(rev.diff * 100).toFixed(1)}% 차이): 과거 가격 재조정(분할·무상증자 등) 추정`;
          await writeBars(sym, full.bars, {
            market,
            name: full.name ?? w.t.name,
            currency: full.currency,
            exchange: full.exchange,
            checkedD: checked(full.bars),
            mode: "full",
            rebackfillReason: reason,
          });
          r.rebackfilled++;
          opts.log?.(`[${market}] re-backfill ${sym}: ${reason}`);
        } else {
          await writeBars(sym, f.bars, { market, name: f.name, currency: f.currency, exchange: f.exchange, checkedD: checked(f.bars), mode: "incremental" });
        }
      }
      r.ok++;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      r.failed++;
      r.errors.push(msg);
      await markFailed(sym, market, msg).catch(() => {});
    } finally {
      r.processed++;
    }
  }
  // The day counts as checked only when its bar is there (else retried next run).
  const checked = (bars: DayBar[]) => (bars.at(-1)?.d === expectedD ? expectedD : null);

  const provider = market === "kr" ? "naver" : "yahoo";
  const lanes = PROVIDER_PACE[provider].concurrency + 1;
  let next = 0;
  await Promise.all(
    Array.from({ length: lanes }, async () => {
      while (next < work.length && Date.now() - started < budget) {
        await one(work[next++]);
      }
    }),
  );
  r.remaining = work.length - r.processed;
  r.durationMs = Date.now() - started;
  await saveRun(r).catch((e) => opts.log?.(`[${market}] run log failed: ${e instanceof Error ? e.message : e}`));
  return r;
}
