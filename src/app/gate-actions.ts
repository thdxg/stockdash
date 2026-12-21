"use server";

// Server actions for /gate (outside the book, GATE_ASSUMPTIONS_VERSION). Every action checks
// access itself (guarded). Nothing here changes the capital stage on its own: the owner sets it.

import { refresh } from "next/cache";
import { InvalidInput, guarded, isDate, reqNum, text } from "@/lib/action-guard";
import { type CashFlowKind } from "@/lib/gate/rules";
import { type GateAccount, mergeGateSettings, parseStages } from "@/lib/gate/settings";
import { recordGateDaily } from "@/lib/gate/state";
import { deleteCashFlow, insertCashFlow } from "@/lib/gate/store";
import { getSettings, newId, saveSettings } from "@/lib/portfolio-store";
import { type ActionResult, isAccountId } from "@/lib/portfolio-types";

const KINDS: CashFlowKind[] = ["deposit", "withdrawal", "transfer"];

function stagesOrThrow(raw: string) {
  const r = parseStages(raw);
  if ("error" in r) throw new InvalidInput(r.error);
  return r.stages;
}

export async function saveGateSettingsAction(_prev: unknown, f: FormData): Promise<ActionResult> {
  return guarded(async () => {
    const startDate = text(f, "startDate");
    if (startDate && !isDate(startDate)) throw new InvalidInput("시작일은 YYYY-MM-DD 형식입니다.");
    const nonNeg = (k: string, label: string) => {
      const n = reqNum(f, k, label);
      if (n < 0) throw new InvalidInput(`${label}은(는) 0 이상이어야 합니다.`);
      return n;
    };
    const s = await getSettings();
    const gate = mergeGateSettings({
      ...s.gate,
      startDate: startDate || null,
      startEquity: {
        irp: nonNeg("start.irp", "IRP 시작 순자산"),
        "general-long": nonNeg("start.general-long", "일반-장기 시작 순자산"),
        "general-system": nonNeg("start.general-system", "일반-시스템 시작 순자산"),
      },
      profitTargetKrw: nonNeg("profitTargetKrw", "전체 수익 목표"),
      system: {
        ...s.gate.system,
        minTrades: nonNeg("minTrades", "최소 거래 수"),
        maxDrawdownPct: nonNeg("maxDrawdownPct", "최대낙폭 한도"),
        minCompliancePct: nonNeg("minCompliancePct", "규칙 준수율 기준"),
      },
      stages: stagesOrThrow(text(f, "stages")),
      stageIndex: reqNum(f, "stageIndex", "현재 단계"),
    });
    if (gate.profitTargetKrw <= 0) throw new InvalidInput("수익 목표는 0보다 커야 합니다.");
    await saveSettings({ ...s, gate });
    refresh();
  });
}

export async function addCashFlowAction(_prev: unknown, f: FormData): Promise<ActionResult> {
  return guarded(async () => {
    const date = text(f, "date");
    if (!isDate(date)) throw new InvalidInput("날짜는 YYYY-MM-DD 형식입니다.");
    const account = text(f, "account");
    if (!isAccountId(account)) throw new InvalidInput("계좌를 고르세요.");
    const kind = text(f, "kind") as CashFlowKind;
    if (!KINDS.includes(kind)) throw new InvalidInput("구분을 고르세요 (입금·출금·이체).");
    const amount = reqNum(f, "amountKrw", "금액");
    if (!(amount > 0)) throw new InvalidInput("금액은 0보다 커야 합니다 (출금도 양수로 입력).");
    const to = text(f, "toAccount");
    if (kind === "transfer" && (!isAccountId(to) || to === account)) throw new InvalidInput("이체는 받는 계좌를 다른 계좌로 고르세요.");
    await insertCashFlow({
      id: newId(),
      date,
      account: account as GateAccount,
      kind,
      amountKrw: amount,
      toAccount: kind === "transfer" ? (to as GateAccount) : null,
      memo: text(f, "memo").slice(0, 200),
    });
    refresh();
  });
}

export async function deleteCashFlowAction(id: string): Promise<ActionResult> {
  return guarded(async () => {
    await deleteCashFlow(id);
    refresh();
  });
}

/** Same as the daily cron: records today's net worth per account and the gate state. */
export async function recordGateNowAction(): Promise<ActionResult<{ date: string }>> {
  return guarded(async () => {
    const r = await recordGateDaily();
    refresh();
    return { date: r.date };
  });
}
