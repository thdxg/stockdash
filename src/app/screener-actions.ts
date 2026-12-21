"use server";

// Save / reset the owner's selection-funnel cutoffs per market (settings.funnel).
// They apply to /screener's funnel only: decisions, breadth and the decision record
// keep the 가정값 (FUNNEL_ASSUMED / ASSUMED).

import { redirect } from "next/navigation";
import { guarded } from "@/lib/action-guard";
import { FUNNEL_NUMERIC_KEYS, cleanFunnelOverrides } from "@/lib/funnel";
import { getSettings, saveSettings } from "@/lib/portfolio-store";
import type { Market } from "@/lib/portfolio-types";

const isMarket = (m: unknown): m is Market => m === "kr" || m === "us";

export async function saveFunnelSettingsAction(f: FormData): Promise<void> {
  const market = f.get("market");
  if (!isMarket(market)) return;
  const raw: Record<string, unknown> = {};
  for (const k of FUNNEL_NUMERIC_KEYS) {
    const v = String(f.get(k) ?? "").replace(/,/g, "").trim();
    if (v !== "") raw[k] = Number(v);
  }
  const types = String(f.get("allowedTypes") ?? "").trim();
  if (types) raw.allowedTypes = types.split(",").map((t) => t.trim());
  const res = await guarded(async () => {
    const s = await getSettings();
    await saveSettings({ ...s, funnel: { ...s.funnel, [market]: cleanFunnelOverrides(market, raw) } });
  });
  redirect(res.ok ? "/screener?saved=1" : `/screener?saveError=${encodeURIComponent(res.error)}`);
}

export async function resetFunnelSettingsAction(f: FormData): Promise<void> {
  const market = f.get("market");
  if (!isMarket(market)) return;
  const res = await guarded(async () => {
    const s = await getSettings();
    await saveSettings({ ...s, funnel: { ...s.funnel, [market]: {} } });
  });
  redirect(res.ok ? "/screener?reset=1" : `/screener?saveError=${encodeURIComponent(res.error)}`);
}
