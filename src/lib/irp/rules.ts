// IRP allocation rules. This is a layer OUTSIDE 「차트로 결정한다」: the book
// covers chart judgement (trend, A–F position, breadth, RS, wait flags,
// stop/size, expectancy), not asset allocation or pension rules. The only
// input taken from the book's side is the market stage (1st step, ch02/ch10);
// how a stage maps to a risk-asset weight or an investment speed is our own
// assumption (가정값, `IRP_ASSUMPTIONS_VERSION`), never a validated rule.
//
// Pure module: no fetching, no DB, no Next imports (checked by scripts/check-irp.ts).

import {
  IRP_ASSET_CLASSES,
  IRP_ASSET_LABEL,
  type IrpAssetClass,
  type IrpSettings,
} from "../portfolio-types";

export type Stage = "active" | "reduce" | "hold";
export const STAGE_SHORT: Record<Stage, string> = { active: "적극", reduce: "축소", hold: "보류" };
export type RiskClass = "risk" | "safe";
/** How the product gets its exposure. Only plain (현물) products may be registered or bought. */
export type ProductStructure = "plain" | "leveraged" | "inverse" | "futures";

export const STRUCTURE_LABEL: Record<ProductStructure, string> = {
  plain: "현물형 (일반)",
  leveraged: "레버리지",
  inverse: "인버스",
  futures: "선물형",
};

export type IrpProduct = {
  id: string;
  /** KRX code (e.g. 360750.KS). null for unlisted products (예금, 펀드) valued by hand. */
  symbol: string | null;
  name: string;
  assetClass: IrpAssetClass;
  /** Regulatory class for the risk-asset ceiling (set by the owner per product). */
  riskClass: RiskClass;
  qty: number;
  /** Value entered by hand (unlisted products). Overrides qty × price when set. */
  manualValue: number | null;
  note: string;
  createdAt: string;
  updatedAt: string;
};

export const RISK_CLASS_LABEL: Record<RiskClass, string> = { risk: "위험자산", safe: "안전자산" };

/** Default regulatory class for an asset class; the owner can override it per product (e.g. 채권혼합형). */
export function defaultRiskClass(c: IrpAssetClass): RiskClass {
  return c === "krEquity" || c === "usEquity" ? "risk" : "safe";
}

const BLOCK_PATTERNS: { re: RegExp; label: string }[] = [
  { re: /레버리지|leverage|\b[23]x\b|울트라|ultra/i, label: "레버리지" },
  { re: /인버스|inverse|곱버스|\bbear\b|숏/i, label: "인버스" },
  { re: /선물|futures/i, label: "선물형" },
];

/**
 * Why a product may not be registered or bought, or null. The owner's declared
 * structure is checked first; the name is checked as a second line of defence
 * (KRX ETF names carry 레버리지/인버스/선물 in them).
 */
export function blockedReason(name: string, structure: ProductStructure): string | null {
  if (structure !== "plain") return `${STRUCTURE_LABEL[structure]} 상품은 IRP 매수 목록에 넣지 않습니다.`;
  const hit = BLOCK_PATTERNS.find((p) => p.re.test(name));
  return hit ? `상품명에 '${hit.label}' 표시가 있어 차단합니다. 현물형 상품만 등록할 수 있습니다.` : null;
}

// ---------------------------------------------------------------- stage → targets

export type StageInput = { kr: Stage | null; us: Stage | null };

export type StageTargets = {
  /** Risk-asset target after the stage mapping and the ceiling. */
  riskTargetPct: number;
  /** Target per asset class, %, sums to 100. */
  targets: Record<IrpAssetClass, number>;
  /** How the risk target was built: each market's stage, its share of the equity mix, the mapped %. */
  parts: { market: "kr" | "us"; stage: Stage; assumed: boolean; share: number; pct: number }[];
  /** Blended split-investment speed (share of the base amount per round). */
  speed: number;
  notes: string[];
};

/**
 * Stage-adjusted targets. The risk-asset target is the stage mapping
 * (적극/축소/보류 → stageRiskPct) of the KR and US markets, weighted by their
 * shares of the equity part of the strategic mix, capped at maxRiskPct. The
 * ratios inside risk (국내/미국) and inside safe (채권/안전자산) follow the mix.
 * An unknown stage is treated as 보류 (the most conservative).
 */
export function stageTargets(irp: IrpSettings, stages: StageInput): StageTargets {
  const notes: string[] = [];
  const eq = irp.mix.krEquity + irp.mix.usEquity;
  const sf = irp.mix.bond + irp.mix.safe;
  const shares = { kr: eq > 0 ? irp.mix.krEquity / eq : 0.5, us: eq > 0 ? irp.mix.usEquity / eq : 0.5 };
  const parts = (["kr", "us"] as const).map((m) => {
    const assumed = stages[m] == null;
    const stage: Stage = stages[m] ?? "hold";
    if (assumed) notes.push(`${m === "kr" ? "한국" : "미국"} 시장 단계를 불러오지 못해 '보류'로 간주했습니다.`);
    return { market: m, stage, assumed, share: shares[m], pct: irp.stageRiskPct[stage] };
  });
  let risk = eq > 0 ? parts.reduce((a, p) => a + p.share * p.pct, 0) : 0;
  if (risk > irp.maxRiskPct) {
    notes.push(`단계 목표 ${risk.toFixed(1)}%가 위험자산 한도 ${irp.maxRiskPct}%를 넘어 한도로 낮췄습니다.`);
    risk = irp.maxRiskPct;
  }
  risk = Math.max(0, Math.min(100, risk));
  const targets: Record<IrpAssetClass, number> = {
    krEquity: risk * shares.kr,
    usEquity: risk * shares.us,
    bond: (100 - risk) * (sf > 0 ? irp.mix.bond / sf : 0.5),
    safe: (100 - risk) * (sf > 0 ? irp.mix.safe / sf : 0.5),
  };
  if (eq === 0) notes.push("전략 배분에 주식 비중이 없어 위험자산 목표는 0%입니다.");
  const speed = eq > 0 ? parts.reduce((a, p) => a + p.share * irp.dcaSpeed[p.stage], 0) : irp.dcaSpeed.hold;
  return { riskTargetPct: risk, targets, parts, speed, notes };
}

// ---------------------------------------------------------------- current allocation

export type PricedHolding = { product: IrpProduct; price: number | null };

export function holdingValue(h: PricedHolding): number | null {
  if (h.product.manualValue != null) return h.product.manualValue;
  if (h.product.qty === 0) return 0;
  return h.price != null ? h.product.qty * h.price : null;
}

export type Allocation = {
  total: number; // holdings + cash (KRW)
  cash: number;
  byClass: Record<IrpAssetClass, number>; // cash counted in 안전자산
  pctByClass: Record<IrpAssetClass, number | null>;
  riskValue: number;
  riskPct: number | null;
  /** How much more risk assets fit under the ceiling (negative = over). */
  roomKrw: number;
  status: "ok" | "near" | "over" | "empty";
  /** Held products without a price: left out of the totals. */
  unpriced: string[];
};

export function allocation(holdings: PricedHolding[], cash: number, irp: IrpSettings): Allocation {
  const byClass = Object.fromEntries(IRP_ASSET_CLASSES.map((c) => [c, 0])) as Record<IrpAssetClass, number>;
  let riskValue = 0;
  const unpriced: string[] = [];
  for (const h of holdings) {
    const v = holdingValue(h);
    if (v == null) {
      unpriced.push(h.product.name);
      continue;
    }
    byClass[h.product.assetClass] += v;
    if (h.product.riskClass === "risk") riskValue += v;
  }
  byClass.safe += cash;
  const total = IRP_ASSET_CLASSES.reduce((a, c) => a + byClass[c], 0);
  const riskPct = total > 0 ? (riskValue / total) * 100 : null;
  const status: Allocation["status"] =
    riskPct == null ? "empty" : riskPct > irp.maxRiskPct ? "over" : riskPct >= irp.maxRiskPct - irp.nearLimitPp ? "near" : "ok";
  return {
    total,
    cash,
    byClass,
    pctByClass: Object.fromEntries(IRP_ASSET_CLASSES.map((c) => [c, total > 0 ? (byClass[c] / total) * 100 : null])) as Record<
      IrpAssetClass,
      number | null
    >,
    riskValue,
    riskPct,
    roomKrw: (total * irp.maxRiskPct) / 100 - riskValue,
    status,
    unpriced,
  };
}

// ---------------------------------------------------------------- rebalance draft

export type Order = {
  side: "sell" | "buy";
  productId: string;
  name: string;
  symbol: string | null;
  assetClass: IrpAssetClass;
  /** Whole shares for listed products; null for unlisted ones (amount order). */
  qty: number | null;
  price: number | null;
  amount: number;
};

export type RebalanceDraft = {
  orders: Order[];
  /** Cash left after the draft (existing + added + sells − buys). */
  cashAfter: number;
  byClassAfter: Record<IrpAssetClass, number>;
  riskPctAfter: number | null;
  /** Per class: target value, current, gap (after the band filter). */
  gaps: { assetClass: IrpAssetClass; target: number; current: number; gap: number; withinBand: boolean }[];
  warnings: string[];
};

/**
 * A draft only: the owner places the orders. Listed products trade in whole
 * shares at the last price (real fills differ); unlisted ones by amount.
 * Classes within ±band %p of their target are left alone. Sells come first and
 * fund the buys together with cash and `extraCash` (new contribution). Cash
 * counts toward 안전자산, so excess safe weight is spent from cash before any
 * safe product is sold. Buys never push the risk-asset weight over the ceiling.
 */
export function rebalanceDraft(input: {
  holdings: PricedHolding[];
  cash: number;
  extraCash: number;
  targets: Record<IrpAssetClass, number>;
  irp: IrpSettings;
  /** Products that may be bought, per class, in preference order (registered, not blocked). */
  buyable: PricedHolding[];
}): RebalanceDraft {
  const { holdings, irp } = input;
  const warnings: string[] = [];
  const cur = allocation(holdings, input.cash + input.extraCash, irp);
  if (cur.unpriced.length) warnings.push(`시세가 없는 상품은 계산에서 빠졌습니다: ${cur.unpriced.join(", ")}`);
  const total = cur.total;
  const orders: Order[] = [];
  if (!(total > 0)) return { orders, cashAfter: input.cash + input.extraCash, byClassAfter: cur.byClass, riskPctAfter: null, gaps: [], warnings };

  const gaps = IRP_ASSET_CLASSES.map((c) => {
    const target = (total * input.targets[c]) / 100;
    const current = cur.byClass[c];
    const withinBand = Math.abs(target - current) / total * 100 < irp.rebalanceBandPp;
    return { assetClass: c, target, current, gap: withinBand ? 0 : target - current, withinBand };
  });

  let cash = input.cash + input.extraCash;
  const after = { ...cur.byClass };
  let riskAfter = cur.riskValue;

  // 1) Sells: classes above target. For 안전자산, cash covers the excess first.
  for (const g of gaps.filter((x) => x.gap < 0)) {
    let toSell = -g.gap;
    if (g.assetClass === "safe") toSell = Math.max(0, toSell - cash);
    const held = holdings
      .filter((h) => h.product.assetClass === g.assetClass && (holdingValue(h) ?? 0) > 0)
      .sort((a, b) => (holdingValue(b) ?? 0) - (holdingValue(a) ?? 0));
    const classValue = held.reduce((a, h) => a + (holdingValue(h) ?? 0), 0);
    for (const h of held) {
      if (toSell < irp.minOrderKrw) break;
      const v = holdingValue(h) ?? 0;
      const share = classValue > 0 ? (toSell * v) / classValue : 0;
      const want = Math.min(v, share);
      const o = makeOrder("sell", h, want);
      if (!o || o.amount < irp.minOrderKrw) continue;
      orders.push(o);
      cash += o.amount;
      after[g.assetClass] -= o.amount;
      if (h.product.riskClass === "risk") riskAfter -= o.amount;
    }
  }
  // Cash itself sits in 안전자산.
  after.safe += cash - (input.cash + input.extraCash);

  // 2) Buys: classes below target, largest gap first, within cash and the risk ceiling.
  const ceiling = (total * irp.maxRiskPct) / 100;
  for (const g of gaps.filter((x) => x.gap > 0).sort((a, b) => b.gap - a.gap)) {
    const product = pickBuyProduct(g.assetClass, holdings, input.buyable);
    if (!product) {
      warnings.push(`${IRP_ASSET_LABEL[g.assetClass]}: 매수할 수 있는 등록 상품이 없습니다 (매수 가능 목록에 추가하세요).`);
      continue;
    }
    let budget = Math.min(g.gap, cash);
    if (product.product.riskClass === "risk") budget = Math.min(budget, Math.max(0, ceiling - riskAfter));
    if (budget < irp.minOrderKrw) {
      if (cash < irp.minOrderKrw) warnings.push(`${IRP_ASSET_LABEL[g.assetClass]}: 현금이 부족해 매수하지 못했습니다.`);
      continue;
    }
    const o = makeOrder("buy", product, budget);
    if (!o || o.amount < irp.minOrderKrw) {
      if (product.price != null && budget < product.price) warnings.push(`${product.product.name}: 1주 가격이 매수 가능 금액보다 큽니다.`);
      continue;
    }
    orders.push(o);
    cash -= o.amount;
    after[g.assetClass] += o.amount;
    after.safe -= o.amount;
    if (product.product.riskClass === "risk") riskAfter += o.amount;
  }

  return {
    orders,
    cashAfter: cash,
    byClassAfter: after,
    riskPctAfter: (riskAfter / total) * 100,
    gaps,
    warnings,
  };
}

function makeOrder(side: Order["side"], h: PricedHolding, amount: number): Order | null {
  const p = h.product;
  if (amount <= 0) return null;
  if (p.symbol && h.price != null && h.price > 0 && p.manualValue == null) {
    let qty = Math.floor(amount / h.price);
    if (side === "sell") qty = Math.min(qty, Math.floor(p.qty));
    if (qty <= 0) return null;
    return { side, productId: p.id, name: p.name, symbol: p.symbol, assetClass: p.assetClass, qty, price: h.price, amount: qty * h.price };
  }
  if (p.manualValue != null || !p.symbol) {
    const amt = Math.floor(amount / 1000) * 1000; // amount orders, rounded down to 1,000원
    return amt > 0 ? { side, productId: p.id, name: p.name, symbol: p.symbol, assetClass: p.assetClass, qty: null, price: null, amount: amt } : null;
  }
  return null; // listed but unpriced
}

/** The class's largest current holding, else the first registered priced product of that class. */
function pickBuyProduct(c: IrpAssetClass, holdings: PricedHolding[], buyable: PricedHolding[]): PricedHolding | null {
  const ok = (h: PricedHolding) => h.product.assetClass === c && (h.price != null || h.product.manualValue != null || !h.product.symbol);
  const held = holdings.filter((h) => ok(h) && (holdingValue(h) ?? 0) > 0).sort((a, b) => (holdingValue(b) ?? 0) - (holdingValue(a) ?? 0));
  return held[0] ?? buyable.find(ok) ?? null;
}

// ---------------------------------------------------------------- split investment (분할 투입)

export type DcaInterval = "weekly" | "biweekly" | "monthly";
export const DCA_INTERVAL_LABEL: Record<DcaInterval, string> = { weekly: "매주", biweekly: "2주마다", monthly: "매월" };

export type DcaExecution = { date: string; amount: number; speed: number | null; note: string };

export type DcaPlan = {
  id: string;
  name: string;
  totalAmount: number;
  rounds: number;
  startDate: string; // YYYY-MM-DD
  interval: DcaInterval;
  executions: DcaExecution[];
  note: string;
  status: "active" | "done" | "cancelled";
  createdAt: string;
  updatedAt: string;
};

export function addInterval(date: string, interval: DcaInterval, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  if (interval === "monthly") {
    const day = d.getUTCDate();
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() + n);
    const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    d.setUTCDate(Math.min(day, last));
  } else {
    d.setUTCDate(d.getUTCDate() + n * (interval === "weekly" ? 7 : 14));
  }
  return d.toISOString().slice(0, 10);
}

export type DcaStatus = {
  base: number; // total ÷ rounds
  invested: number;
  remaining: number;
  done: number; // executed rounds
  nextRound: number;
  nextDate: string | null;
  /** This round's amount at the current speed, rounded down to 10,000원 (never above remaining). */
  suggested: number;
  speed: number;
  /** Planned-by-now (base × rounds due) minus invested: positive = behind the even schedule. */
  behind: number;
  /** Rounds left at the current speed (the schedule stretches instead of catching up). */
  roundsLeftAtSpeed: number;
  finished: boolean;
};

/**
 * Each round invests base × speed, where speed comes from the market stage
 * (가정값). What a slow round leaves out is not lost: it stays in `remaining`
 * and the schedule gets longer. No catch-up when the stage improves.
 */
export function dcaStatus(plan: DcaPlan, speed: number, today: string): DcaStatus {
  const base = plan.rounds > 0 ? plan.totalAmount / plan.rounds : plan.totalAmount;
  const invested = plan.executions.reduce((a, e) => a + e.amount, 0);
  const remaining = Math.max(0, plan.totalAmount - invested);
  const done = plan.executions.length;
  const finished = remaining < 1 || plan.status !== "active";
  const nextDate = finished ? null : addInterval(plan.startDate, plan.interval, done);
  let due = 0;
  while (due < plan.rounds && addInterval(plan.startDate, plan.interval, due) <= today) due++;
  const raw = Math.min(remaining, base * speed);
  const suggested = remaining <= base * speed ? remaining : Math.floor(raw / 10_000) * 10_000;
  const per = base * speed;
  return {
    base,
    invested,
    remaining,
    done,
    nextRound: done + 1,
    nextDate,
    suggested: finished ? 0 : suggested,
    speed,
    behind: Math.max(0, base * due - invested),
    roundsLeftAtSpeed: per > 0 ? Math.ceil(remaining / per) : Infinity,
    finished,
  };
}
