// The 강한종목 list as pages show it: the stored snapshot's list plus the foreign flows the
// worker saved after the close. Without a database or a value, 미확인 as computed.

import { dbStatus } from "../db/client";
import type { Snapshot } from "../snapshot";
import { applyForeign, type StrongList } from "./rules";
import { loadForeignFlows } from "./store";

export async function strongForDisplay(snap: Snapshot): Promise<StrongList | null> {
  const list = snap.strong ?? null;
  if (!list?.tradeDate || !dbStatus().ok) return list;
  try {
    const flows = await loadForeignFlows(list.tradeDate);
    return flows.size ? applyForeign(list, flows) : list;
  } catch (e) {
    console.warn("[strong] foreign flows unavailable", e instanceof Error ? e.message : e);
    return list;
  }
}
