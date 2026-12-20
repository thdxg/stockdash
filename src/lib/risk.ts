// Risk math for the private operations side, following 「차트로 결정한다」
// ch03 (stop → size → max loss), ch16 (ATR), ch26 (trade plan), ch27 (exits),
// ch28 (win rate, payoff, expectancy, drawdown). Pure functions only: no I/O,
// safe for client components and unit checks.
//
// Every threshold passed in (risk %, weight limit, max stop distance, ATR
// multiple…) is a user setting labeled 가정값, never a validated optimum.

export type OHLC = { h: number; l: number; c: number };

// ---------------------------------------------------------------------------
// Volatility (ch16)

/**
 * True range per bar, including overnight gaps: max(h−l, |h−prevC|, |l−prevC|).
 * The first bar has no previous close, so its TR is h−l.
 */
export function trueRanges(bars: OHLC[]): number[] {
  return bars.map((b, i) => {
    if (i === 0) return b.h - b.l;
    const pc = bars[i - 1].c;
    return Math.max(b.h - b.l, Math.abs(b.h - pc), Math.abs(b.l - pc));
  });
}

/**
 * Wilder's ATR series. Seed = simple mean of the first `period` true ranges,
 * then ATR_t = (ATR_{t−1}·(period−1) + TR_t) / period. Entries before the seed are null.
 */
export function atrSeries(bars: OHLC[], period = 14): (number | null)[] {
  const tr = trueRanges(bars);
  const out: (number | null)[] = new Array(bars.length).fill(null);
  if (bars.length < period || period < 1) return out;
  let a = 0;
  for (let i = 0; i < period; i++) a += tr[i];
  a /= period;
  out[period - 1] = a;
  for (let i = period; i < bars.length; i++) {
    a = (a * (period - 1) + tr[i]) / period;
    out[i] = a;
  }
  return out;
}

/** Latest Wilder ATR(period), or null when there are fewer than `period` bars. */
export function atr(bars: OHLC[], period = 14): number | null {
  const s = atrSeries(bars, period);
  return s.length ? s[s.length - 1] : null;
}

// ---------------------------------------------------------------------------
// Position size (ch03, ch26)

export type SizeInput = {
  equity: number;
  riskPct: number; // e.g. 1 = 1% of equity
  entry: number;
  stop: number;
  /** Cash available for this buy (same currency). Omit / null = not limiting. */
  cash?: number | null;
  /** Max weight of a single position, % of equity. Omit / null = not limiting. */
  maxWeightPct?: number | null;
  /** Refuse when the stop is farther than this % of entry. */
  maxStopDistancePct?: number | null;
  /** Conservative cost/slippage buffer per share added to the per-share risk. */
  costPerShare?: number;
  /** Allow fractional quantities (US fractional shares). Default whole shares. */
  fractional?: boolean;
  /** ATR for the comparison/noise checks only (never sets the stop). */
  atr?: number | null;
  atrMultiple?: number;
  /** First resistance / target for the reward:risk ratio. */
  target?: number | null;
};

export type SizeLimit = "risk" | "cash" | "weight";

export type SizeResult = {
  ok: boolean;
  /** Why the trade is refused (stop above entry, stop too far, zero quantity…). */
  refusal: string | null;
  warnings: string[];
  riskBudget: number;
  perShareRisk: number;
  stopDistancePct: number;
  qtyByRisk: number;
  qtyByCash: number | null;
  qtyByWeight: number | null;
  qty: number;
  binding: SizeLimit;
  positionValue: number;
  /** Position weight (투자금/계좌) — a different number from account risk. */
  weightPct: number;
  /** Planned loss at the stop (1R in money) for the final quantity. */
  plannedLoss: number;
  /** Planned loss as % of equity (계좌 위험). */
  accountRiskPct: number;
  rr: number | null;
  /** Stop distance in ATR units, for comparison only. */
  stopInAtr: number | null;
  /** entry − k·ATR, for comparison only. */
  atrStop: number | null;
};

const floorQty = (x: number, fractional?: boolean) => {
  if (!Number.isFinite(x) || x <= 0) return 0;
  return fractional ? Math.floor(x * 10000) / 10000 : Math.floor(x + 1e-9);
};

export function rewardRisk(entry: number, stop: number, target: number | null | undefined): number | null {
  if (target == null || !Number.isFinite(target)) return null;
  const risk = entry - stop;
  if (!(risk > 0)) return null;
  return (target - entry) / risk;
}

/**
 * qty = min( ⌊riskBudget ÷ (entry − stop + cost)⌋, ⌊cash ÷ entry⌋, ⌊equity·maxWeight ÷ entry⌋ ).
 * The structural stop comes first; ATR is reported for comparison only.
 */
export function positionSize(input: SizeInput): SizeResult {
  const { equity, riskPct, entry, stop } = input;
  const cost = Math.max(0, input.costPerShare ?? 0);
  const warnings: string[] = [];
  const riskBudget = Math.max(0, equity) * (Math.max(0, riskPct) / 100);
  const perShareRisk = entry - stop + cost;
  const stopDistancePct = entry > 0 ? ((entry - stop) / entry) * 100 : NaN;
  const a = input.atr != null && input.atr > 0 ? input.atr : null;
  const k = input.atrMultiple ?? 2;

  const base: SizeResult = {
    ok: false,
    refusal: null,
    warnings,
    riskBudget,
    perShareRisk,
    stopDistancePct,
    qtyByRisk: 0,
    qtyByCash: null,
    qtyByWeight: null,
    qty: 0,
    binding: "risk",
    positionValue: 0,
    weightPct: 0,
    plannedLoss: 0,
    accountRiskPct: 0,
    rr: rewardRisk(entry, stop, input.target),
    stopInAtr: a && entry > stop ? (entry - stop) / a : null,
    atrStop: a ? entry - k * a : null,
  };

  if (!(entry > 0)) return { ...base, refusal: "진입가를 입력하세요." };
  if (!Number.isFinite(stop) || stop <= 0) return { ...base, refusal: "손절가를 먼저 정하세요 (손절이 먼저, 수량은 그다음)." };
  if (stop >= entry) return { ...base, refusal: "손절가가 진입가 이상입니다. 매수 포지션은 손절가가 진입가보다 낮아야 합니다." };
  if (!(equity > 0)) return { ...base, refusal: "계좌 평가금액을 설정하세요." };
  if (!(riskPct > 0)) return { ...base, refusal: "거래당 위험 %를 설정하세요." };

  if (input.maxStopDistancePct != null && input.maxStopDistancePct > 0 && stopDistancePct > input.maxStopDistancePct) {
    return {
      ...base,
      refusal: `손절 거리 ${stopDistancePct.toFixed(1)}%가 설정 한도 ${input.maxStopDistancePct}%(가정값)보다 멉니다 — 현재 위치에서 위험 거리 과대, 관망.`,
    };
  }

  const qtyByRisk = floorQty(riskBudget / perShareRisk, input.fractional);
  const qtyByCash = input.cash != null && input.cash >= 0 ? floorQty(input.cash / entry, input.fractional) : null;
  const qtyByWeight =
    input.maxWeightPct != null && input.maxWeightPct > 0 ? floorQty((equity * input.maxWeightPct) / 100 / entry, input.fractional) : null;

  let qty = qtyByRisk;
  let binding: SizeLimit = "risk";
  if (qtyByCash != null && qtyByCash < qty) {
    qty = qtyByCash;
    binding = "cash";
  }
  if (qtyByWeight != null && qtyByWeight < qty) {
    qty = qtyByWeight;
    binding = "weight";
  }

  const positionValue = qty * entry;
  const plannedLoss = qty * perShareRisk;
  const res: SizeResult = {
    ...base,
    ok: qty > 0,
    qtyByRisk,
    qtyByCash,
    qtyByWeight,
    qty,
    binding,
    positionValue,
    weightPct: (positionValue / equity) * 100,
    plannedLoss,
    accountRiskPct: (plannedLoss / equity) * 100,
  };

  if (qty <= 0) {
    res.refusal =
      binding === "risk"
        ? "위험 예산으로 1주도 살 수 없습니다 — 손절 거리가 예산에 비해 멉니다. 매매하지 않습니다."
        : binding === "cash"
          ? "가용 현금이 부족합니다."
          : "종목 비중 한도로 1주도 살 수 없습니다.";
  }
  if (a && entry - stop < a) {
    warnings.push(`손절 거리(${(entry - stop).toFixed(2)})가 ATR(14) ${a.toFixed(2)}보다 가깝습니다 — 평소 하루 변동폭에 걸릴 수 있습니다.`);
  }
  if (res.rr != null && res.rr < 1) warnings.push(`손익비 ${res.rr.toFixed(2)} : 1 — 1 미만입니다. 목표가를 올려 맞추지 마세요.`);
  return res;
}

/**
 * Chase check (ch03/ch26): same stop and target, higher entry → recompute.
 * Returns the planned vs new R:R and quantity so the UI can show "2.0 → 0.8".
 */
export function chaseCheck(
  base: Omit<SizeInput, "entry">,
  plannedEntry: number,
  newEntry: number,
): { planned: SizeResult; current: SizeResult; chased: boolean; rrDrop: number | null } {
  const planned = positionSize({ ...base, entry: plannedEntry });
  const current = positionSize({ ...base, entry: newEntry });
  const chased = newEntry > plannedEntry;
  const rrDrop = planned.rr != null && current.rr != null ? planned.rr - current.rr : null;
  return { planned, current, chased, rrDrop };
}

/** Loss if the exit fills below the stop by 1× and 2× ATR (gap / limit-down scenarios). */
export function gapScenarios(entry: number, stop: number, qty: number, atrValue: number | null | undefined) {
  if (!atrValue || !(qty > 0)) return [];
  return [1, 2].map((m) => {
    const exit = stop - m * atrValue;
    return { label: `손절가 −${m}×ATR`, exit, loss: (entry - exit) * qty };
  });
}

// ---------------------------------------------------------------------------
// Open positions (ch27, ch28)

/** R multiple of the current (or exit) price against the initial stop: (price − entry) / (entry − stop). */
export function rMultiple(entry: number, initialStop: number | null | undefined, price: number): number | null {
  if (initialStop == null) return null;
  const r = entry - initialStop;
  if (!(r > 0)) return null;
  return (price - entry) / r;
}

/** Remaining risk to the current stop (0 when the stop is at or above entry: locked-in). */
export function openRisk(entry: number, stop: number | null | undefined, qty: number): number | null {
  if (stop == null) return null;
  return Math.max(0, entry - stop) * qty;
}

/** Risk to the stop measured from the current price (what a gap-free exit at the stop would give back). */
export function riskFromPrice(price: number, stop: number | null | undefined, qty: number): number | null {
  if (stop == null) return null;
  return Math.max(0, price - stop) * qty;
}

/** Round-trip cost in money, from per-side % settings. */
export function tradeCosts(
  costs: { commissionPct: number; sellTaxPct: number; slippagePct: number },
  entry: number,
  exit: number,
  qty: number,
): { buy: number; sell: number; total: number } {
  const buy = (entry * qty * (costs.commissionPct + costs.slippagePct)) / 100;
  const sell = (exit * qty * (costs.commissionPct + costs.slippagePct + costs.sellTaxPct)) / 100;
  return { buy, sell, total: buy + sell };
}

// ---------------------------------------------------------------------------
// Account statistics (ch28)

/** Break-even win rate p* = L / (G + L). */
export function breakEvenWinRate(avgWin: number, avgLoss: number): number | null {
  const g = Math.abs(avgWin);
  const l = Math.abs(avgLoss);
  if (!(g + l > 0)) return null;
  return l / (g + l);
}

/** E = p·G − (1−p)·L − costs. G and L are positive magnitudes. */
export function expectancy(p: number, avgWin: number, avgLoss: number, costPerTrade = 0): number {
  return p * Math.abs(avgWin) - (1 - p) * Math.abs(avgLoss) - costPerTrade;
}

/** Gain needed to recover a drawdown d (0..1): d / (1 − d). */
export function recoveryNeeded(d: number): number {
  if (d >= 1) return Infinity;
  return d / (1 - d);
}

/** Max peak-to-trough drawdown of an equity series, as a fraction of the peak and in money. */
export function maxDrawdown(equity: number[]): { pct: number; amount: number; peakIndex: number; troughIndex: number } {
  let peak = -Infinity;
  let peakI = 0;
  let best = { pct: 0, amount: 0, peakIndex: 0, troughIndex: 0 };
  equity.forEach((v, i) => {
    if (v > peak) {
      peak = v;
      peakI = i;
    }
    const amount = peak - v;
    const pct = peak > 0 ? amount / peak : 0;
    if (amount > best.amount) best = { pct, amount, peakIndex: peakI, troughIndex: i };
  });
  return best;
}

export type StatTrade = { pnl: number; r: number | null; plannedRR?: number | null; fees?: number; date: string };

export type JournalStats = {
  n: number;
  wins: number;
  losses: number;
  winRate: number | null;
  avgWin: number | null;
  avgLoss: number | null;
  payoff: number | null;
  expectancy: number | null;
  breakEven: number | null;
  /** Same quantities in R units (trades without an initial stop are excluded). */
  nR: number;
  avgWinR: number | null;
  avgLossR: number | null;
  expectancyR: number | null;
  avgPlannedRR: number | null;
  totalPnl: number;
  totalFees: number;
  maxConsecutiveLosses: number;
  /** Trades worse than −1R (ch30: investigate separately). */
  beyondMinusOneR: number;
};

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/**
 * Journal statistics. Pnl is net of costs, so the expectancy already includes
 * them (costs argument of `expectancy` = 0). Breakeven trades (pnl = 0) count as losses.
 */
export function journalStats(trades: StatTrade[]): JournalStats {
  const sorted = [...trades].sort((a, b) => a.date.localeCompare(b.date));
  const winsT = sorted.filter((t) => t.pnl > 0);
  const lossT = sorted.filter((t) => t.pnl <= 0);
  const n = sorted.length;
  const p = n ? winsT.length / n : null;
  const avgWin = mean(winsT.map((t) => t.pnl));
  const avgLoss = mean(lossT.map((t) => Math.abs(t.pnl)));
  const withR = sorted.filter((t) => t.r != null) as (StatTrade & { r: number })[];
  const winR = withR.filter((t) => t.r > 0).map((t) => t.r);
  const lossR = withR.filter((t) => t.r <= 0).map((t) => Math.abs(t.r));
  const pR = withR.length ? winR.length / withR.length : null;
  const avgWinR = mean(winR);
  const avgLossR = mean(lossR);

  let streak = 0;
  let maxStreak = 0;
  for (const t of sorted) {
    streak = t.pnl <= 0 ? streak + 1 : 0;
    maxStreak = Math.max(maxStreak, streak);
  }

  return {
    n,
    wins: winsT.length,
    losses: lossT.length,
    winRate: p,
    avgWin,
    avgLoss,
    payoff: avgWin != null && avgLoss ? avgWin / avgLoss : null,
    expectancy: p != null ? expectancy(p, avgWin ?? 0, avgLoss ?? 0) : null,
    breakEven: avgWin != null && avgLoss != null ? breakEvenWinRate(avgWin, avgLoss) : null,
    nR: withR.length,
    avgWinR,
    avgLossR,
    expectancyR: pR != null ? expectancy(pR, avgWinR ?? 0, avgLossR ?? 0) : null,
    avgPlannedRR: mean(sorted.map((t) => t.plannedRR).filter((x): x is number => x != null && Number.isFinite(x))),
    totalPnl: sorted.reduce((a, t) => a + t.pnl, 0),
    totalFees: sorted.reduce((a, t) => a + (t.fees ?? 0), 0),
    maxConsecutiveLosses: maxStreak,
    beyondMinusOneR: withR.filter((t) => t.r < -1).length,
  };
}

/** Histogram of R multiples in 1R-wide buckets, clamped to [−3, +5]. */
export function rDistribution(rs: number[]): { bucket: string; lo: number; count: number }[] {
  const lo = -3;
  const hi = 5;
  const out: { bucket: string; lo: number; count: number }[] = [];
  for (let b = lo; b < hi; b++) {
    const label = b === lo ? `≤${b + 1}R` : b === hi - 1 ? `≥${b}R` : `${b}~${b + 1}R`;
    out.push({ bucket: label, lo: b, count: 0 });
  }
  for (const r of rs) {
    if (!Number.isFinite(r)) continue;
    const i = Math.min(hi - lo - 1, Math.max(0, Math.floor(r) - lo));
    out[i].count++;
  }
  return out;
}
