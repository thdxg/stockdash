"use server";

// "지금 실행" on /settings: the market-data cron jobs, started by a logged-in user.
// guarded() checks access; CRON_SECRET is not involved and never reaches the browser.

import { refresh } from "next/cache";
import { InvalidInput, guarded } from "@/lib/action-guard";
import { isManualJob, manualJobMessage, runPricesJob, runUniverseJob, withJobLock } from "@/lib/market-jobs";
import { isMarketId } from "@/lib/markets";
import type { ActionResult } from "@/lib/portfolio-types";

export async function runJobAction(job: string, market: string): Promise<ActionResult<{ message: string }>> {
  return guarded(async () => {
    if (!isManualJob(job) || !isMarketId(market)) throw new InvalidInput("알 수 없는 작업입니다.");
    const r = await withJobLock(`${job}:${market}`, async () => manualJobMessage(job, await (job === "universe" ? runUniverseJob(market) : runPricesJob(market))));
    if (!r) throw new InvalidInput("같은 작업이 이미 실행 중입니다. 잠시 후 다시 시도하세요.");
    refresh();
    return { message: r.value };
  });
}
