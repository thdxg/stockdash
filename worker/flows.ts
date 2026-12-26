// Foreign net buying over 5 sessions for the day's 강한종목 candidates (outside the book).
// Once per trade date after the close: one ka10059 call per candidate through the client's
// serialized, spaced queue. Results go to stock_foreign_flows, then the recorded list is
// re-ranked. A stock without a usable answer is stored as 미확인 and not asked again.

import { BROKER_ASSUMED, flowsDue, krCode } from "../src/lib/broker/rules";
import { prevTradingDay } from "../src/lib/calendar";
import { applyFlowsToRecord, pendingFlows, saveForeignFlow } from "../src/lib/strong/store";
import type { KiwoomClient } from "./kiwoom/client";
import { fetchForeignNet } from "./kiwoom/tr";
import type { Logger } from "./log";

/** Runs so far for one trade date (in memory: a restart may retry). */
export type FlowsState = { tradeDate: string | null; runs: number; lastRunAt: Date | null };
export type FlowsResult = { ok: boolean; tradeDate: string; saved: number; unknown: number; left: number };

/** The 5 KRX sessions ending on `last`, newest first. */
export function recentSessions(last: string, n = 5): string[] {
  const out = [last];
  while (out.length < n) out.push(prevTradingDay("kr", out[out.length - 1]));
  return out;
}

export async function runFlows(
  client: KiwoomClient,
  log: Logger,
  state: FlowsState,
  source: string,
  opts: { now?: Date; force?: boolean; stopping?: () => boolean } = {},
): Promise<FlowsResult | null> {
  const now = opts.now ?? new Date();
  const { tradeDate, symbols } = await pendingFlows();
  if (state.tradeDate !== tradeDate) Object.assign(state, { tradeDate, runs: 0, lastRunAt: null });
  if (!tradeDate || !symbols.length) return null;
  if (!opts.force && !flowsDue(now, { tradeDate, pending: symbols.length, runs: state.runs, lastRunAt: state.lastRunAt })) return null;
  state.runs++;
  state.lastRunAt = now;

  const sessions = recentSessions(tradeDate);
  const todo = symbols.slice(0, BROKER_ASSUMED.flowsMaxSymbols);
  let saved = 0;
  let unknown = 0;
  let failures = 0;
  for (const symbol of todo) {
    if (opts.stopping?.()) break;
    try {
      const r = await fetchForeignNet(client, krCode(symbol), sessions);
      await saveForeignFlow(tradeDate, symbol, r, source);
      if (r.net == null) unknown++;
      else saved++;
      failures = 0;
    } catch (e) {
      // Not stored: the next run asks again.
      failures++;
      log.warn("foreign flow failed", { symbol, error: String((e as Error).message ?? e) });
      if (failures >= BROKER_ASSUMED.flowsMaxFailures) break;
    }
  }
  if (saved) await applyFlowsToRecord(tradeDate);
  const left = todo.length - saved - unknown;
  log.info("foreign flows", { tradeDate, saved, unknown, left });
  return { ok: left === 0, tradeDate, saved, unknown, left };
}
