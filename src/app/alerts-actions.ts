"use server";

// Server actions for /alerts. Every action checks access itself (guarded). 확인 (ack) is
// the same as /api/alerts?mark=ack: the alert is not sent again until its state changes.

import { refresh } from "next/cache";
import { InvalidInput, guarded } from "@/lib/action-guard";
import { collectAlerts } from "@/lib/alerts/collect";
import { sortAlerts } from "@/lib/alerts/rules";
import { listOpenAlerts, markAlerts, syncAlertState } from "@/lib/alerts/state";
import { getDb } from "@/lib/db/client";
import type { ActionResult } from "@/lib/portfolio-types";

export async function ackAlertAction(key: string): Promise<ActionResult<{ changed: number }>> {
  return guarded(async () => {
    if (!key || key.length > 300) throw new InvalidInput("알림 키가 올바르지 않습니다.");
    const changed = await markAlerts(await getDb(), [key], "ack");
    refresh();
    return { changed: changed.length };
  });
}

export async function ackAllAlertsAction(): Promise<ActionResult<{ changed: number }>> {
  return guarded(async () => {
    const db = await getDb();
    const open = (await listOpenAlerts(db)).filter((a) => a.ackedAt == null).map((a) => a.key);
    const changed = await markAlerts(db, open, "ack");
    refresh();
    return { changed: changed.length };
  });
}

/** Runs every alert check now and stores the result (nothing is marked sent; not counted as a feed read). */
export async function runAlertCheckAction(): Promise<ActionResult<{ alerts: number; failed: number }>> {
  return guarded(async () => {
    const now = new Date();
    const { alerts, sections } = await collectAlerts(now);
    await syncAlertState(await getDb(), sortAlerts(alerts), new Set(sections.filter((s) => s.ok).map((s) => s.section)), now);
    refresh();
    return { alerts: alerts.length, failed: sections.filter((s) => !s.ok).length };
  });
}
