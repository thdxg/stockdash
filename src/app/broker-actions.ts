"use server";

// Server actions for the Kiwoom status page (/broker). The web app never talks to
// Kiwoom: it only leaves a request for the worker and clears mock data.

import { refresh } from "next/cache";
import { guarded } from "@/lib/action-guard";
import { cleanupMock, requestSync } from "@/lib/broker/store";
import type { ActionResult } from "@/lib/portfolio-types";

export async function requestSyncAction(): Promise<ActionResult> {
  return guarded(async () => {
    await requestSync();
    refresh();
  });
}

export async function cleanupMockAction(): Promise<ActionResult<{ positions: number; trades: number; plans: number; balanceRestored: boolean }>> {
  return guarded(async () => {
    const r = await cleanupMock();
    refresh();
    return { positions: r.positions, trades: r.trades, plans: r.plans, balanceRestored: r.balanceRestored };
  });
}
