"use server";

// Server actions for the private operations side. Every action checks access
// itself (requireAccess) — proxy.ts is not the only guard — and returns an
// ActionResult instead of throwing, so client forms can show the error.

import { refresh } from "next/cache";
import { InvalidInput, guarded, isDate, optNum, reqNum, text } from "@/lib/action-guard";
import {
  type Backup,
  closePosition,
  createPositionFromPlan,
  deletePlan,
  deletePosition,
  deleteTrade,
  getPlan,
  getPosition,
  getSettings,
  getTrade,
  importAll,
  newId,
  saveSettings,
  today,
  upsertPlan,
  upsertPosition,
  upsertTrade,
} from "@/lib/portfolio-store";
import {
  ACCOUNT_CURRENCIES,
  ACCOUNT_IDS,
  ACCOUNT_LABEL,
  type AccountId,
  type AccountRules,
  type ActionResult,
  CHECKLIST_STEPS,
  type Currency,
  DEFAULT_ACCOUNT,
  accountSupports,
  balanceOf,
  isAccountId,
  type CheckState,
  type Checklist,
  MARKET_CURRENCY,
  type Market,
  type Plan,
  type PlanDecision,
  type PlanStatus,
  type Position,
  RULE_KEYS,
  type RuleFlag,
  type RuleFlags,
  type Settings,
  marketOf,
  mergeSettings,
  normalizeSymbol,
} from "@/lib/portfolio-types";
import { positionSize } from "@/lib/risk";
import { DEFAULT_EXIT_PLAN, normalizeExitPlan } from "@/lib/exits/rules";
import { normalizeHoldCard } from "@/lib/hold/rules";
import { loadBudgetBundle } from "@/lib/risk-budget/account";
import type { BudgetBundle } from "@/lib/risk-budget/bundle";
import { fmtMoney, fmtPx } from "@/components/portfolio/fmt";

// --- form parsing helpers ---------------------------------------------------

const numList = (s: string) =>
  s
    .split(/[\s,/]+/)
    .map((x) => Number(x.replace(/,/g, "")))
    .filter((x) => Number.isFinite(x) && x > 0);

// --- settings ----------------------------------------------------------------

export async function saveSettingsAction(_prev: unknown, f: FormData): Promise<ActionResult> {
  return guarded(async () => {
    const pct = (k: string, label: string, max = 100) => {
      const n = reqNum(f, k, label);
      if (n < 0 || n > max) throw new InvalidInput(`${label}은(는) 0~${max} 사이여야 합니다.`);
      return n;
    };
    const money = (k: string, label: string) => {
      const n = reqNum(f, k, label);
      if (n < 0) throw new InvalidInput(`${label}은(는) 0 이상이어야 합니다.`);
      return n;
    };
    // IRP allocation rules are edited on /irp; keep them as stored.
    const current = await getSettings();
    const accounts = Object.fromEntries(
      ACCOUNT_IDS.map((id) => {
        const label = ACCOUNT_LABEL[id];
        const bal = (c: Currency) =>
          ACCOUNT_CURRENCIES[id].includes(c)
            ? { equity: money(`${id}.${c}.equity`, `${label} ${c} 평가금액`), cash: money(`${id}.${c}.cash`, `${label} ${c} 현금`) }
            : { equity: 0, cash: 0 };
        const rules: AccountRules = {
          riskPerTradePct: pct(`${id}.riskPerTradePct`, `${label} 거래당 위험 %`, 10),
          maxOpenRiskPct: pct(`${id}.maxOpenRiskPct`, `${label} 총 열린 위험 한도 %`),
          maxPositionWeightPct: pct(`${id}.maxPositionWeightPct`, `${label} 종목 비중 한도 %`),
          maxStopDistancePct: pct(`${id}.maxStopDistancePct`, `${label} 최대 손절 거리 %`),
        };
        return [id, { balances: { KRW: bal("KRW"), USD: bal("USD") }, rules }];
      }),
    ) as Settings["accounts"];
    const s: Settings = {
      ...current,
      accounts,
      atrMultiple: pct("atrMultiple", "ATR 배수", 10),
      minSampleSize: Math.round(pct("minSampleSize", "최소 표본 수", 10_000)),
      fxUsdKrw: reqNum(f, "fxUsdKrw", "원/달러 환율"),
      costs: {
        kr: {
          commissionPct: pct("kr.commissionPct", "한국 수수료 %", 5),
          sellTaxPct: pct("kr.sellTaxPct", "한국 매도세 %", 5),
          slippagePct: pct("kr.slippagePct", "한국 슬리피지 %", 5),
        },
        us: {
          commissionPct: pct("us.commissionPct", "미국 수수료 %", 5),
          sellTaxPct: pct("us.sellTaxPct", "미국 매도 비용 %", 5),
          slippagePct: pct("us.slippagePct", "미국 슬리피지 %", 5),
        },
      },
      fractionalUs: f.get("fractionalUs") === "on",
    };
    await saveSettings(s);
    refresh();
  });
}

/** Settings slice the position calculator needs, per account and market. null = not available (no access / no DB). */
export type CalculatorSettings = {
  account: AccountId;
  market: Market;
  currency: string;
  equity: number;
  cash: number;
  riskPerTradePct: number;
  maxOpenRiskPct: number;
  maxPositionWeightPct: number;
  maxStopDistancePct: number;
  atrMultiple: number;
  fractional: boolean;
  costs: Settings["costs"][Market];
  /** Risk budget (outside the book); null when it could not be loaded. */
  budget: BudgetBundle | null;
};

export async function getCalculatorSettings(symbol: string, account: AccountId = DEFAULT_ACCOUNT): Promise<CalculatorSettings | null> {
  const r = await guarded(async () => {
    const [s, budget] = await Promise.all([getSettings(), loadBudgetBundle().catch(() => null)]);
    return calculatorSettingsFrom(s, marketOf(symbol), account, budget);
  });
  return r.ok ? r.data : null;
}

function calculatorSettingsFrom(s: Settings, market: Market, account: AccountId, budget: BudgetBundle | null): CalculatorSettings {
  const b = balanceOf(s, account, market);
  const rules = s.accounts[account].rules;
  return {
    account,
    market,
    currency: MARKET_CURRENCY[market],
    equity: b.equity,
    cash: b.cash,
    riskPerTradePct: rules.riskPerTradePct,
    maxOpenRiskPct: rules.maxOpenRiskPct,
    maxPositionWeightPct: rules.maxPositionWeightPct,
    maxStopDistancePct: rules.maxStopDistancePct,
    atrMultiple: s.atrMultiple,
    fractional: market === "us" && s.fractionalUs,
    costs: s.costs[market],
    budget,
  };
}

/** Account from a form field; refuses an account that cannot hold the market's currency (e.g. a US stock in IRP). */
function accountFrom(f: FormData, market: Market, fallback: AccountId = DEFAULT_ACCOUNT): AccountId {
  const raw = text(f, "accountId");
  const id = isAccountId(raw) ? raw : fallback;
  if (!accountSupports(id, market)) {
    throw new InvalidInput(`${ACCOUNT_LABEL[id]} 계좌는 ${MARKET_CURRENCY[market]} 종목을 보유할 수 없습니다.`);
  }
  return id;
}

// --- plans -------------------------------------------------------------------

/** Quick plan from the calculator (draft). Returns the new plan id. */
export async function createPlanFromCalculator(input: {
  symbol: string;
  name?: string;
  entry: number;
  stop: number;
  stopReason?: string;
  target?: number | null;
  qty: number;
  account?: AccountId;
}): Promise<ActionResult<{ id: string }>> {
  return guarded(async () => {
    const symbol = normalizeSymbol(input.symbol);
    if (!symbol) throw new InvalidInput("종목 코드가 없습니다.");
    const market = marketOf(symbol);
    const accountId = input.account && isAccountId(input.account) ? input.account : DEFAULT_ACCOUNT;
    if (!accountSupports(accountId, market)) throw new InvalidInput(`${ACCOUNT_LABEL[accountId]} 계좌는 이 종목을 보유할 수 없습니다.`);
    const now = new Date().toISOString();
    const plan: Plan = {
      id: newId(),
      accountId,
      symbol,
      name: input.name ?? "",
      market,
      currency: MARKET_CURRENCY[market],
      strategy: "",
      status: "draft",
      decision: "watch",
      checklist: {},
      entry: input.entry,
      maxEntry: null,
      stop: input.stop,
      stopReason: input.stopReason ?? "",
      targets: input.target ? [input.target] : [],
      qty: input.qty,
      invalidation: "",
      cancelConditions: "",
      scenarios: { up: "", side: "", down: "" },
      notes: "",
      positionId: null,
      createdAt: now,
      updatedAt: now,
    };
    await upsertPlan(plan);
    return { id: plan.id };
  });
}

/**
 * Create or update a plan. Rules (ch26): a plan can only become 'active'
 * (실행 대기) when the decision is 매수 검토, entry/stop/stop reason/qty are
 * filled, no checklist step is 미확인, and the size calculator does not refuse it.
 */
export async function savePlanAction(_prev: unknown, f: FormData): Promise<ActionResult<{ id: string }>> {
  return guarded(async () => {
    const id = text(f, "id");
    const existing = id ? await getPlan(id) : null;
    if (existing && (existing.status === "executed" || existing.status === "cancelled")) {
      throw new InvalidInput("체결·취소된 계획은 수정하지 않습니다 (판단 당시 기록 보존). 메모는 매매일지에 남기세요.");
    }
    const symbol = normalizeSymbol(text(f, "symbol"));
    if (!symbol) throw new InvalidInput("종목 코드를 입력하세요.");
    const market = marketOf(symbol);
    const checklist: Checklist = {};
    for (const s of CHECKLIST_STEPS) {
      const st = text(f, `check.${s.key}`) as CheckState;
      checklist[s.key] = { state: ["met", "unmet", "unknown"].includes(st) ? st : "unknown", note: text(f, `note.${s.key}`) };
    }
    const decision = (["buy", "watch", "exclude"].includes(text(f, "decision")) ? text(f, "decision") : "watch") as PlanDecision;
    const status = (["draft", "active", "cancelled"].includes(text(f, "status")) ? text(f, "status") : "draft") as PlanStatus;
    const now = new Date().toISOString();
    const plan: Plan = {
      id: existing?.id ?? newId(),
      accountId: accountFrom(f, market, existing?.accountId),
      symbol,
      name: text(f, "name"),
      market,
      currency: MARKET_CURRENCY[market],
      strategy: text(f, "strategy"),
      status,
      decision,
      checklist,
      entry: optNum(f, "entry"),
      maxEntry: optNum(f, "maxEntry"),
      stop: optNum(f, "stop"),
      stopReason: text(f, "stopReason"),
      targets: numList(text(f, "targets")),
      qty: optNum(f, "qty"),
      invalidation: text(f, "invalidation"),
      cancelConditions: text(f, "cancelConditions"),
      scenarios: { up: text(f, "scenario.up"), side: text(f, "scenario.side"), down: text(f, "scenario.down") },
      notes: text(f, "notes"),
      positionId: existing?.positionId ?? null,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    if (plan.status === "active") {
      const missing = planMissing(plan);
      if (missing.length) throw new InvalidInput(`'실행 대기'로 둘 수 없습니다: ${missing.join(", ")}`);
      const s = await getSettings();
      const rules = s.accounts[plan.accountId].rules;
      const size = positionSize({
        equity: balanceOf(s, plan.accountId, market).equity,
        riskPct: rules.riskPerTradePct,
        entry: plan.entry!,
        stop: plan.stop!,
        maxStopDistancePct: rules.maxStopDistancePct,
      });
      if (size.refusal) throw new InvalidInput(`'실행 대기'로 둘 수 없습니다: ${size.refusal}`);
    }
    await upsertPlan(plan);
    refresh();
    return { id: plan.id };
  });
}

/** What still blocks a plan from being 'active' (shown on the card as well). */
function planMissing(p: Plan): string[] {
  const m: string[] = [];
  if (p.decision !== "buy") m.push("결정이 '매수 검토'가 아님");
  if (!(p.entry && p.entry > 0)) m.push("진입가");
  if (!(p.stop && p.stop > 0)) m.push("손절가");
  if (p.entry && p.stop && p.stop >= p.entry) m.push("손절가 < 진입가");
  if (!p.stopReason) m.push("손절 근거(구조)");
  if (!(p.qty && p.qty > 0)) m.push("수량");
  if (!p.invalidation) m.push("무효화·재검토 조건");
  const unknown = CHECKLIST_STEPS.filter((s) => (p.checklist[s.key]?.state ?? "unknown") === "unknown").map((s) => s.label);
  if (unknown.length) m.push(`미확인 단계(${unknown.join("·")})`);
  return m;
}

export async function setPlanStatusAction(id: string, status: PlanStatus): Promise<ActionResult> {
  return guarded(async () => {
    const p = await getPlan(id);
    if (!p) throw new InvalidInput("계획을 찾을 수 없습니다.");
    if (p.status === "executed") throw new InvalidInput("체결된 계획은 상태를 바꾸지 않습니다.");
    if (status === "active") {
      const missing = planMissing(p);
      if (missing.length) throw new InvalidInput(`'실행 대기'로 둘 수 없습니다: ${missing.join(", ")}`);
    }
    if (status === "executed") throw new InvalidInput("체결 처리는 '포지션으로 전환'을 사용하세요.");
    await upsertPlan({ ...p, status });
    refresh();
  });
}

export async function deletePlanAction(id: string): Promise<ActionResult> {
  return guarded(async () => {
    const p = await getPlan(id);
    if (p?.status === "executed") throw new InvalidInput("체결된 계획은 포지션·일지와 연결되어 있어 삭제하지 않습니다.");
    await deletePlan(id);
    refresh();
  });
}

/**
 * Convert an active plan into an open position with the ACTUAL fill (ch30:
 * a worse fill changes the risk — the result reports the recomputed 1R).
 */
export async function convertPlanAction(_prev: unknown, f: FormData): Promise<ActionResult<{ positionId: string; warnings: string[] }>> {
  return guarded(async () => {
    const plan = await getPlan(text(f, "planId"));
    if (!plan) throw new InvalidInput("계획을 찾을 수 없습니다.");
    if (plan.status !== "active") throw new InvalidInput("'실행 대기' 상태의 계획만 포지션으로 전환합니다.");
    const fill = reqNum(f, "fillPrice", "체결가");
    const qty = reqNum(f, "qty", "체결 수량");
    const date = text(f, "date") || today();
    if (!isDate(date)) throw new InvalidInput("날짜 형식은 YYYY-MM-DD 입니다.");
    if (!(qty > 0) || !(fill > 0)) throw new InvalidInput("체결가·수량은 0보다 커야 합니다.");
    const stop = plan.stop!;
    if (stop >= fill) throw new InvalidInput("체결가가 손절가 이하입니다 — 진입하지 않습니다.");
    const s = await getSettings();
    const warnings: string[] = [];
    if (plan.maxEntry && fill > plan.maxEntry) warnings.push(`체결가가 허용 최대 진입가 ${fmtPx(plan.maxEntry, plan.currency)}를 넘었습니다 (추격).`);
    const plannedRisk = plan.entry && plan.qty ? (plan.entry - stop) * plan.qty : null;
    const actualRisk = (fill - stop) * qty;
    if (plannedRisk && actualRisk > plannedRisk * 1.0001) {
      warnings.push(`체결 차이로 계획 위험이 ${fmtMoney(plannedRisk, plan.currency)} → ${fmtMoney(actualRisk, plan.currency)}로 커졌습니다.`);
    }
    const fees = optNum(f, "fees") ?? (fill * qty * (s.costs[plan.market].commissionPct + s.costs[plan.market].slippagePct)) / 100;
    const now = new Date().toISOString();
    const pos: Position = {
      id: newId(),
      accountId: plan.accountId,
      planId: plan.id,
      symbol: plan.symbol,
      name: plan.name,
      market: plan.market,
      currency: plan.currency,
      strategy: plan.strategy,
      entryDate: date,
      entryPrice: fill,
      initialQty: qty,
      qty,
      initialStop: stop,
      plannedStop: stop,
      stop,
      stopHistory: [{ date, from: null, to: stop, reason: plan.stopReason || "계획 손절" }],
      targets: plan.targets,
      entryFees: fees,
      entryReason: [plan.strategy, plan.stopReason && `손절 근거: ${plan.stopReason}`].filter(Boolean).join(" · "),
      notes: warnings.join("\n"),
      status: "open",
      exitPlan: { ...DEFAULT_EXIT_PLAN, invalidation: plan.invalidation },
      holdCard: null,
      createdAt: now,
      updatedAt: now,
    };
    await createPositionFromPlan(pos, plan.id);
    refresh();
    return { positionId: pos.id, warnings };
  });
}

// --- positions ---------------------------------------------------------------

/** Manual position entry (a trade made without a plan is recorded as such). */
export async function addPositionAction(_prev: unknown, f: FormData): Promise<ActionResult<{ id: string }>> {
  return guarded(async () => {
    const symbol = normalizeSymbol(text(f, "symbol"));
    if (!symbol) throw new InvalidInput("종목 코드를 입력하세요.");
    const market = marketOf(symbol);
    const entry = reqNum(f, "entryPrice", "진입가");
    const qty = reqNum(f, "qty", "수량");
    const stop = optNum(f, "stop");
    const date = text(f, "entryDate") || today();
    if (!isDate(date)) throw new InvalidInput("날짜 형식은 YYYY-MM-DD 입니다.");
    if (!(entry > 0 && qty > 0)) throw new InvalidInput("진입가·수량은 0보다 커야 합니다.");
    if (stop != null && stop >= entry) throw new InvalidInput("손절가는 진입가보다 낮아야 합니다 (매수 포지션).");
    const s = await getSettings();
    const accountId = accountFrom(f, market);
    const now = new Date().toISOString();
    const pos: Position = {
      id: newId(),
      accountId,
      planId: null,
      symbol,
      name: text(f, "name"),
      market,
      currency: MARKET_CURRENCY[market],
      strategy: text(f, "strategy"),
      entryDate: date,
      entryPrice: entry,
      initialQty: qty,
      qty,
      initialStop: stop,
      plannedStop: null,
      stop,
      stopHistory: stop != null ? [{ date, from: null, to: stop, reason: text(f, "stopReason") || "최초 손절" }] : [],
      targets: numList(text(f, "targets")),
      entryFees: optNum(f, "fees") ?? (entry * qty * (s.costs[market].commissionPct + s.costs[market].slippagePct)) / 100,
      entryReason: text(f, "entryReason"),
      notes: "계획서 없이 등록된 포지션",
      status: "open",
      exitPlan: DEFAULT_EXIT_PLAN,
      holdCard: null,
      createdAt: now,
      updatedAt: now,
    };
    await upsertPosition(pos);
    refresh();
    return { id: pos.id };
  });
}

/** Move the stop. Lowering a long stop is allowed but recorded as 위험 확대 (ch27). */
export async function updateStopAction(_prev: unknown, f: FormData): Promise<ActionResult<{ widened: boolean }>> {
  return guarded(async () => {
    const p = await getPosition(text(f, "id"));
    if (!p || p.status !== "open") throw new InvalidInput("열린 포지션이 아닙니다.");
    const to = reqNum(f, "stop", "새 손절가");
    if (!(to > 0)) throw new InvalidInput("손절가는 0보다 커야 합니다.");
    const reason = text(f, "reason");
    const widened = p.stop != null && to < p.stop;
    if (widened && !reason) throw new InvalidInput("손절선을 낮추려면 근거를 적어야 합니다 (위험 확대).");
    const date = today();
    await upsertPosition({
      ...p,
      stop: to,
      initialStop: p.initialStop ?? to,
      stopHistory: [...p.stopHistory, { date, from: p.stop, to, reason: reason || (widened ? "" : "손절 상향") }],
    });
    refresh();
    return { widened };
  });
}

/** Exit criteria (ch27): trailing mode, time review, invalidation. Nothing here places an order. */
export async function updateExitPlanAction(_prev: unknown, f: FormData): Promise<ActionResult<null>> {
  return guarded(async () => {
    const p = await getPosition(text(f, "id"));
    if (!p || p.status !== "open") throw new InvalidInput("열린 포지션이 아닙니다.");
    const days = optNum(f, "reviewDays");
    if (days != null && !(days >= 1 && days <= 2000)) throw new InvalidInput("재검토 거래일은 1 이상이어야 합니다.");
    await upsertPosition({
      ...p,
      exitPlan: normalizeExitPlan({ trail: text(f, "trail"), reviewDays: days, invalidation: text(f, "invalidation") }),
    });
    refresh();
    return null;
  });
}

/** 보유 판단 카드 (outside the book): the owner's reason, re-judge sentence, cycle and chart conditions. */
export async function saveHoldCardAction(_prev: unknown, f: FormData): Promise<ActionResult<null>> {
  return guarded(async () => {
    const p = await getPosition(text(f, "id"));
    if (!p || p.status !== "open") throw new InvalidInput("열린 포지션이 아닙니다.");
    if (f.get("remove") === "1") {
      await upsertPosition({ ...p, holdCard: null });
      refresh();
      return null;
    }
    const reason = text(f, "reason");
    const breakIf = text(f, "breakIf");
    if (!reason || !breakIf) throw new InvalidInput("보유 이유와 '무엇이 깨지면 다시 판단할지'를 모두 적어야 합니다.");
    const cycle = reqNum(f, "cycleDays", "점검 주기");
    const card = normalizeHoldCard({
      reason,
      breakIf,
      cycleDays: cycle,
      conditions: f.getAll("conditions").map(String),
      lastReviewed: f.get("reviewed") === "1" ? today() : (p.holdCard?.lastReviewed ?? null),
    });
    await upsertPosition({ ...p, holdCard: card });
    refresh();
    return null;
  });
}

/** Records that the owner reviewed the hold card today (next review = today + cycle). */
export async function markHoldReviewedAction(id: string): Promise<ActionResult<null>> {
  return guarded(async () => {
    const p = await getPosition(id);
    if (!p || p.status !== "open" || !p.holdCard) throw new InvalidInput("보유 판단 카드가 없습니다.");
    await upsertPosition({ ...p, holdCard: { ...p.holdCard, lastReviewed: today() } });
    refresh();
    return null;
  });
}

export async function closePositionAction(_prev: unknown, f: FormData): Promise<ActionResult<{ tradeId: string }>> {
  return guarded(async () => {
    const id = text(f, "id");
    const p = await getPosition(id);
    if (!p || p.status !== "open") throw new InvalidInput("열린 포지션이 아닙니다.");
    const exitPrice = reqNum(f, "exitPrice", "청산가");
    const qty = reqNum(f, "qty", "청산 수량");
    if (!(exitPrice > 0)) throw new InvalidInput("청산가는 0보다 커야 합니다.");
    if (!(qty > 0) || qty > p.qty + 1e-9) throw new InvalidInput(`청산 수량은 0 초과 ${p.qty} 이하입니다.`);
    const exitDate = text(f, "exitDate") || today();
    if (!isDate(exitDate)) throw new InvalidInput("날짜 형식은 YYYY-MM-DD 입니다.");
    const s = await getSettings();
    const c = s.costs[p.market];
    const fees = optNum(f, "fees") ?? (exitPrice * qty * (c.commissionPct + c.slippagePct + c.sellTaxPct)) / 100;
    const t = await closePosition(id, {
      exitDate,
      exitPrice,
      qty,
      fees,
      exitType: text(f, "exitType"),
      exitReason: text(f, "exitReason"),
    });
    refresh();
    return { tradeId: t.id };
  });
}

export async function deletePositionAction(id: string): Promise<ActionResult> {
  return guarded(async () => {
    await deletePosition(id);
    refresh();
  });
}

// --- journal -----------------------------------------------------------------

export async function saveTradeReviewAction(_prev: unknown, f: FormData): Promise<ActionResult> {
  return guarded(async () => {
    const t = await getTrade(text(f, "id"));
    if (!t) throw new InvalidInput("거래를 찾을 수 없습니다.");
    const ruleFlags: RuleFlags = {};
    for (const r of RULE_KEYS) {
      const v = text(f, `rule.${r.key}`) as RuleFlag;
      if (["met", "unmet", "na"].includes(v)) ruleFlags[r.key] = v;
    }
    await upsertTrade({
      ...t,
      ruleFlags,
      tags: text(f, "tags")
        .split(/[,#\s]+/)
        .map((x) => x.trim())
        .filter(Boolean),
      mistake: text(f, "mistake"),
      exitReason: text(f, "exitReason") || t.exitReason,
      entryReason: text(f, "entryReason") || t.entryReason,
      review: text(f, "review"),
      updatedAt: new Date().toISOString(),
    });
    refresh();
  });
}

export async function deleteTradeAction(id: string): Promise<ActionResult> {
  return guarded(async () => {
    await deleteTrade(id);
    refresh();
  });
}

// --- backup ------------------------------------------------------------------

export async function importBackupAction(_prev: unknown, f: FormData): Promise<ActionResult<{ counts: string }>> {
  return guarded(async () => {
    const file = f.get("file");
    if (!(file instanceof File) || file.size === 0) throw new InvalidInput("백업 JSON 파일을 선택하세요.");
    if (f.get("confirm") !== "on") throw new InvalidInput("기존 데이터를 모두 대체한다는 확인란을 체크하세요.");
    let b: Backup;
    try {
      b = JSON.parse(await file.text()) as Backup;
    } catch {
      throw new InvalidInput("JSON 형식이 아닙니다.");
    }
    if (b?.app !== "stockdash" || !Array.isArray(b.plans) || !Array.isArray(b.positions) || !Array.isArray(b.trades)) {
      throw new InvalidInput("StockDash 백업 파일이 아닙니다.");
    }
    const { irpSkipped } = await importAll({
      ...b,
      settings: mergeSettings(b.settings),
      watchlist: Array.isArray(b.watchlist) ? b.watchlist : [],
      irpProducts: Array.isArray(b.irpProducts) ? b.irpProducts : [],
      irpDcaPlans: Array.isArray(b.irpDcaPlans) ? b.irpDcaPlans : [],
    });
    refresh();
    const irp = b.irpProducts?.length ? ` · IRP 상품 ${b.irpProducts.length - irpSkipped.length}` : "";
    const skipped = irpSkipped.length ? ` (차단 상품 제외: ${irpSkipped.join(", ")})` : "";
    return {
      counts: `계획 ${b.plans.length} · 포지션 ${b.positions.length} · 거래 ${b.trades.length} · 관심 ${b.watchlist?.length ?? 0}${irp}${skipped}`,
    };
  });
}
