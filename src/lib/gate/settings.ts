// Settings of the 전업 전환 게이트 (outside the book: goals, capital stages and the system
// account's evidence bar). Every number is a 가정값 tagged GATE_ASSUMPTIONS_VERSION; changing
// a default means a new version. Pure module: safe to import from client components.

export const GATE_ASSUMPTIONS_VERSION = "게이트 가정값 v1";

export type GateAccount = "irp" | "general-long" | "general-system";

/** One capital stage of the system account: the capital and the closed real trades required before it. */
export type CapitalStage = { capitalKrw: number; minTrades: number };

export type GateSettings = {
  /** Pilot start (YYYY-MM-DD). Profit and returns are measured from here; null = not set yet. */
  startDate: string | null;
  /** Net worth per account at the start, KRW, before any cash flow dated on the start day. */
  startEquity: Record<GateAccount, number>;
  /** Total profit target over all accounts (the owner's goal: 3억). */
  profitTargetKrw: number;
  system: {
    /** Closed real trades (rows, partial closes counted like the journal). */
    minTrades: number;
    /** Max drawdown of the system account, % of peak, flow-adjusted. */
    maxDrawdownPct: number;
    /** Rule compliance, % of trades. */
    minCompliancePct: number;
    /** "Recent" window for the trend column. */
    recentN: number;
    /** Bootstrap range of the expectancy (confidence level, resamples). */
    ciLevel: number;
    bootstrapIters: number;
  };
  /** Capital stages of the system account, ascending. */
  stages: CapitalStage[];
  /** Current stage (index into stages), set by the owner: never changed automatically. */
  stageIndex: number;
};

export const DEFAULT_GATE_SETTINGS: GateSettings = {
  startDate: null,
  startEquity: { irp: 0, "general-long": 0, "general-system": 0 },
  profitTargetKrw: 300_000_000,
  system: { minTrades: 30, maxDrawdownPct: 15, minCompliancePct: 90, recentN: 10, ciLevel: 0.95, bootstrapIters: 2000 },
  stages: [
    { capitalKrw: 100_000_000, minTrades: 30 },
    { capitalKrw: 300_000_000, minTrades: 60 },
    { capitalKrw: 600_000_000, minTrades: 100 },
    { capitalKrw: 1_000_000_000, minTrades: 150 },
  ],
  stageIndex: 0,
};

const ACCOUNTS: GateAccount[] = ["irp", "general-long", "general-system"];

export function mergeGateSettings(raw: unknown): GateSettings {
  const d = DEFAULT_GATE_SETTINGS;
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const obj = (v: unknown) => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
  const num = (v: unknown, fb: number, min = -Infinity, max = Infinity) => (typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? v : fb);
  const se = obj(o.startEquity);
  const sy = obj(o.system);
  const stages = Array.isArray(o.stages)
    ? (o.stages as unknown[])
        .map((x) => obj(x))
        .filter((x) => num(x.capitalKrw, -1, 1) > 0)
        .map((x) => ({ capitalKrw: num(x.capitalKrw, 0, 1), minTrades: Math.round(num(x.minTrades, 0, 0)) }))
        .sort((a, b) => a.capitalKrw - b.capitalKrw)
    : d.stages;
  const st = stages.length ? stages : d.stages;
  return {
    startDate: typeof o.startDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(o.startDate) ? o.startDate : null,
    startEquity: Object.fromEntries(ACCOUNTS.map((a) => [a, num(se[a], 0, 0)])) as Record<GateAccount, number>,
    profitTargetKrw: num(o.profitTargetKrw, d.profitTargetKrw, 1),
    system: {
      minTrades: Math.round(num(sy.minTrades, d.system.minTrades, 1, 10_000)),
      maxDrawdownPct: num(sy.maxDrawdownPct, d.system.maxDrawdownPct, 0.1, 100),
      minCompliancePct: num(sy.minCompliancePct, d.system.minCompliancePct, 0, 100),
      recentN: Math.round(num(sy.recentN, d.system.recentN, 3, 1000)),
      ciLevel: num(sy.ciLevel, d.system.ciLevel, 0.5, 0.999),
      bootstrapIters: Math.round(num(sy.bootstrapIters, d.system.bootstrapIters, 200, 20_000)),
    },
    stages: st,
    stageIndex: Math.min(st.length - 1, Math.max(0, Math.round(num(o.stageIndex, 0)))),
  };
}

/** "1억:30, 3억:60" (or "100000000:30", one per line or comma) → stages; 억/만 units accepted. */
export function parseStages(raw: string): { stages: CapitalStage[] } | { error: string } {
  // Items are "amount:count"; commas inside the amount are thousands separators, so items are
  // matched as a whole and whatever is left between them must be separators only.
  const re = /([\d][\d,.]*)\s*(억|만|원)?\s*:\s*(\d+)/g;
  const out: CapitalStage[] = [];
  let last = 0;
  for (const m of raw.matchAll(re)) {
    const gap = raw.slice(last, m.index);
    if (gap.trim() && !/^[\s,;\n]*$/.test(gap)) return { error: `자본 단계 "${gap.trim()}"를 읽을 수 없습니다 (예: 1억:30 = 자본 1억, 최소 거래 30건).` };
    last = m.index + m[0].length;
    const c = Number(m[1].replace(/,/g, "")) * (m[2] === "억" ? 100_000_000 : m[2] === "만" ? 10_000 : 1);
    if (!(c > 0)) return { error: `자본 단계 "${m[0]}": 금액은 0보다 커야 합니다.` };
    out.push({ capitalKrw: c, minTrades: Number(m[3]) });
  }
  const tail = raw.slice(last);
  if (tail.trim() && !/^[\s,;\n]*$/.test(tail)) return { error: `자본 단계 "${tail.trim()}"를 읽을 수 없습니다 (예: 1억:30 = 자본 1억, 최소 거래 30건).` };
  if (!out.length) return { error: "자본 단계를 하나 이상 입력하세요." };
  return { stages: out.sort((a, b) => a.capitalKrw - b.capitalKrw) };
}

/** 1억 / 3.5억 / 5,000만 / 1,234원 style for stage labels and inputs. */
export function krwShort(n: number): string {
  // Exact enough to round-trip through parseStages.
  if (n >= 100_000_000) return `${+(n / 100_000_000).toFixed(4)}억`;
  if (n >= 10_000) return `${+(n / 10_000).toFixed(4)}만`;
  return `${Math.round(n).toLocaleString("ko-KR")}원`;
}
