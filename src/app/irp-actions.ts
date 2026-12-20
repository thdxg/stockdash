"use server";

// Server actions for the IRP module. Every action checks access itself
// (guarded → requireAccess). Nothing here places orders: the rebalance draft
// and split-investment amounts are suggestions the owner executes by hand.

import { refresh } from "next/cache";
import { InvalidInput, guarded, isDate, optNum, reqNum, text } from "@/lib/action-guard";
import { getSettings, newId, saveSettings, today } from "@/lib/portfolio-store";
import { IRP_ASSET_CLASSES, type ActionResult, type IrpAssetClass, type IrpSettings, normalizeSymbol } from "@/lib/portfolio-types";
import {
  type DcaInterval,
  type DcaPlan,
  type IrpProduct,
  type ProductStructure,
  type RiskClass,
  blockedReason,
  defaultRiskClass,
} from "@/lib/irp/rules";
import { deleteDcaPlan, deleteIrpProduct, getDcaPlan, getIrpProduct, listIrpProducts, upsertDcaPlan, upsertIrpProduct } from "@/lib/irp/store";
import { getQuote } from "@/lib/portfolio-market";

const STRUCTURES: ProductStructure[] = ["plain", "leveraged", "inverse", "futures"];

/** Register or edit a buyable product. Leveraged, inverse and futures-based products are refused. */
export async function saveIrpProductAction(_prev: unknown, f: FormData): Promise<ActionResult<{ id: string }>> {
  return guarded(async () => {
    const id = text(f, "id");
    const existing = id ? await getIrpProduct(id) : null;
    const rawSymbol = text(f, "symbol").toUpperCase();
    // KRX codes: 6 characters (digits, or digits and letters for newer listings); .KS is added when missing.
    const symbol = rawSymbol ? (/^[0-9A-Z]{6}$/.test(rawSymbol) ? `${rawSymbol}.KS` : normalizeSymbol(rawSymbol)) : null;
    if (symbol && !/^[0-9A-Z]{6}\.(KS|KQ)$/.test(symbol)) {
      throw new InvalidInput("IRP 상품은 국내 상장 종목 코드(6자리, 예: 360750)이거나, 비상장 상품이면 코드를 비워 두세요.");
    }
    const structure = (STRUCTURES.includes(text(f, "structure") as ProductStructure) ? text(f, "structure") : "plain") as ProductStructure;
    let name = text(f, "name");
    if (!name && symbol) name = (await getQuote(symbol))?.name ?? "";
    if (!name) throw new InvalidInput("상품명을 입력하세요 (상장 상품은 코드로 자동 조회).");
    const blocked = blockedReason(name, structure);
    if (blocked) throw new InvalidInput(blocked);
    const assetClass = text(f, "assetClass") as IrpAssetClass;
    if (!IRP_ASSET_CLASSES.includes(assetClass)) throw new InvalidInput("자산군을 고르세요.");
    const rc = text(f, "riskClass");
    const riskClass: RiskClass = rc === "risk" || rc === "safe" ? rc : defaultRiskClass(assetClass);
    const qty = optNum(f, "qty") ?? existing?.qty ?? 0;
    const manualValue = optNum(f, "manualValue");
    if (qty < 0 || (manualValue != null && manualValue < 0)) throw new InvalidInput("수량·평가금액은 0 이상이어야 합니다.");
    if (!symbol && manualValue == null && qty > 0) throw new InvalidInput("비상장 상품은 평가금액을 직접 입력하세요.");
    if (symbol && qty !== Math.floor(qty)) throw new InvalidInput("상장 상품 수량은 정수(주)입니다.");
    if (symbol && !existing) {
      const dup = (await listIrpProducts()).find((p) => p.symbol === symbol);
      if (dup) throw new InvalidInput(`${symbol}은(는) 이미 등록돼 있습니다 (${dup.name}).`);
    }
    const now = new Date().toISOString();
    const p: IrpProduct = {
      id: existing?.id ?? newId(),
      symbol,
      name,
      assetClass,
      riskClass,
      qty,
      manualValue,
      note: text(f, "note"),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    await upsertIrpProduct(p);
    refresh();
    return { id: p.id };
  });
}

export async function deleteIrpProductAction(id: string): Promise<ActionResult> {
  return guarded(async () => {
    await deleteIrpProduct(id);
    refresh();
  });
}

/** Manual balance input: IRP cash. */
export async function saveIrpCashAction(_prev: unknown, f: FormData): Promise<ActionResult> {
  return guarded(async () => {
    const cash = reqNum(f, "cash", "IRP 현금");
    if (cash < 0) throw new InvalidInput("현금은 0 이상이어야 합니다.");
    const s = await getSettings();
    s.accounts.irp.balances.KRW.cash = cash;
    await saveSettings(s);
    refresh();
  });
}

/** IRP allocation rules (가정값). */
export async function saveIrpSettingsAction(_prev: unknown, f: FormData): Promise<ActionResult> {
  return guarded(async () => {
    const pct = (k: string, label: string) => {
      const n = reqNum(f, k, label);
      if (n < 0 || n > 100) throw new InvalidInput(`${label}은(는) 0~100 사이여야 합니다.`);
      return n;
    };
    const speed = (k: string, label: string) => {
      const n = reqNum(f, k, label);
      if (n < 0 || n > 2) throw new InvalidInput(`${label}은(는) 0~2 사이여야 합니다 (1 = 기본 회차 금액).`);
      return n;
    };
    const mix = Object.fromEntries(IRP_ASSET_CLASSES.map((c) => [c, pct(`mix.${c}`, `목표 배분 ${c}`)])) as Record<IrpAssetClass, number>;
    const sum = IRP_ASSET_CLASSES.reduce((a, c) => a + mix[c], 0);
    if (Math.abs(sum - 100) > 0.01) throw new InvalidInput(`목표 배분 합계가 ${sum}%입니다. 100%가 되게 입력하세요.`);
    const irp: IrpSettings = {
      maxRiskPct: pct("maxRiskPct", "위험자산 한도 %"),
      nearLimitPp: pct("nearLimitPp", "한도 근접 경고 %p"),
      stageRiskPct: {
        active: pct("stage.active", "적극 단계 위험자산 목표 %"),
        reduce: pct("stage.reduce", "축소 단계 위험자산 목표 %"),
        hold: pct("stage.hold", "보류 단계 위험자산 목표 %"),
      },
      mix,
      rebalanceBandPp: pct("rebalanceBandPp", "리밸런싱 허용 범위 %p"),
      minOrderKrw: Math.max(0, reqNum(f, "minOrderKrw", "최소 주문 금액")),
      dcaSpeed: {
        active: speed("speed.active", "적극 단계 투입 속도"),
        reduce: speed("speed.reduce", "축소 단계 투입 속도"),
        hold: speed("speed.hold", "보류 단계 투입 속도"),
      },
    };
    const s = await getSettings();
    await saveSettings({ ...s, irp });
    refresh();
  });
}

// --- split investment --------------------------------------------------------

const INTERVALS: DcaInterval[] = ["weekly", "biweekly", "monthly"];

export async function createDcaPlanAction(_prev: unknown, f: FormData): Promise<ActionResult<{ id: string }>> {
  return guarded(async () => {
    const total = reqNum(f, "totalAmount", "총 투입액");
    const rounds = Math.round(reqNum(f, "rounds", "회차"));
    const startDate = text(f, "startDate") || today();
    const interval = text(f, "interval") as DcaInterval;
    if (!(total > 0)) throw new InvalidInput("총 투입액은 0보다 커야 합니다.");
    if (rounds < 1 || rounds > 260) throw new InvalidInput("회차는 1~260 사이입니다.");
    if (!isDate(startDate)) throw new InvalidInput("시작일 형식은 YYYY-MM-DD 입니다.");
    if (!INTERVALS.includes(interval)) throw new InvalidInput("투입 간격을 고르세요.");
    const now = new Date().toISOString();
    const d: DcaPlan = {
      id: newId(),
      name: text(f, "name") || "분할 투입",
      totalAmount: total,
      rounds,
      startDate,
      interval,
      executions: [],
      note: text(f, "note"),
      status: "active",
      createdAt: now,
      updatedAt: now,
    };
    await upsertDcaPlan(d);
    refresh();
    return { id: d.id };
  });
}

/** Record that a round was invested (the actual amount the owner put in). */
export async function recordDcaExecutionAction(_prev: unknown, f: FormData): Promise<ActionResult> {
  return guarded(async () => {
    const d = await getDcaPlan(text(f, "id"));
    if (!d || d.status !== "active") throw new InvalidInput("진행 중인 분할 투입 계획이 아닙니다.");
    const amount = reqNum(f, "amount", "투입 금액");
    if (!(amount > 0)) throw new InvalidInput("투입 금액은 0보다 커야 합니다.");
    const invested = d.executions.reduce((a, e) => a + e.amount, 0);
    if (invested + amount > d.totalAmount + 1) throw new InvalidInput("총 투입액을 넘습니다.");
    const date = text(f, "date") || today();
    if (!isDate(date)) throw new InvalidInput("날짜 형식은 YYYY-MM-DD 입니다.");
    const executions = [...d.executions, { date, amount, speed: optNum(f, "speed"), note: text(f, "note") }];
    const done = invested + amount >= d.totalAmount - 1;
    await upsertDcaPlan({ ...d, executions, status: done ? "done" : "active", updatedAt: new Date().toISOString() });
    refresh();
  });
}

export async function setDcaStatusAction(id: string, status: DcaPlan["status"]): Promise<ActionResult> {
  return guarded(async () => {
    const d = await getDcaPlan(id);
    if (!d) throw new InvalidInput("계획을 찾을 수 없습니다.");
    await upsertDcaPlan({ ...d, status, updatedAt: new Date().toISOString() });
    refresh();
  });
}

export async function deleteDcaPlanAction(id: string): Promise<ActionResult> {
  return guarded(async () => {
    await deleteDcaPlan(id);
    refresh();
  });
}
