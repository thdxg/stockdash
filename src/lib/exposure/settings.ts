// Portfolio-layer settings (outside the book): concentration limits and the
// owner's exceptions, stored in settings.portfolio. No imports, so
// portfolio-types.ts can use it without an import cycle.

/** Version tag of every 가정값 in the portfolio layer (src/lib/exposure). */
export const PORTFOLIO_ASSUMPTIONS_VERSION = "포트폴리오 가정값 v1";

/** Concentration limits (가정값, editable on /exposure; stored in settings.portfolio). */
export type PortfolioLimits = {
  /** Single stock, effective (direct + through ETFs), % of the whole portfolio. */
  maxStockPct: number;
  /** Single sector (bonds, cash and 미분류 excluded), %. */
  maxSectorPct: number;
  /** Any single foreign currency (effective), %. */
  maxForeignCurrencyPct: number;
  /** The home currency (KRW), % (100 = no limit). */
  maxHomeCurrencyPct: number;
  /** 근접: at or above this share of a limit. */
  nearRatio: number;
};

export const DEFAULT_PORTFOLIO_LIMITS: PortfolioLimits = {
  maxStockPct: 15,
  maxSectorPct: 35,
  maxForeignCurrencyPct: 60,
  maxHomeCurrencyPct: 100,
  nearRatio: 0.8,
};

export type ConcentrationKind = "stock" | "sector" | "currency";
export const CONCENTRATION_KIND_KO: Record<ConcentrationKind, string> = { stock: "단일 종목", sector: "단일 섹터", currency: "단일 통화" };

/** A limit the owner chose to exceed on purpose (e.g. a long-term holding): shown, never hidden. */
export type ExposureException = { kind: ConcentrationKind; key: string; label: string; note: string; createdAt: string };

export type PortfolioSettings = { limits: PortfolioLimits; exceptions: ExposureException[] };

export const DEFAULT_PORTFOLIO_SETTINGS: PortfolioSettings = { limits: DEFAULT_PORTFOLIO_LIMITS, exceptions: [] };

export function mergePortfolioSettings(raw: unknown): PortfolioSettings {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const l = o.limits && typeof o.limits === "object" ? (o.limits as Record<string, unknown>) : {};
  const num = (v: unknown, fb: number, min = 0, max = 100) => (typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? v : fb);
  const d = DEFAULT_PORTFOLIO_LIMITS;
  const kinds: ConcentrationKind[] = ["stock", "sector", "currency"];
  const exceptions = Array.isArray(o.exceptions)
    ? (o.exceptions as Record<string, unknown>[]).flatMap((e) =>
        e && kinds.includes(e.kind as ConcentrationKind) && typeof e.key === "string" && e.key
          ? [
              {
                kind: e.kind as ConcentrationKind,
                key: e.key,
                label: typeof e.label === "string" ? e.label : e.key,
                note: typeof e.note === "string" ? e.note : "",
                createdAt: typeof e.createdAt === "string" ? e.createdAt : "",
              },
            ]
          : [],
      )
    : [];
  return {
    limits: {
      maxStockPct: num(l.maxStockPct, d.maxStockPct),
      maxSectorPct: num(l.maxSectorPct, d.maxSectorPct),
      maxForeignCurrencyPct: num(l.maxForeignCurrencyPct, d.maxForeignCurrencyPct),
      maxHomeCurrencyPct: num(l.maxHomeCurrencyPct, d.maxHomeCurrencyPct),
      nearRatio: num(l.nearRatio, d.nearRatio, 0.1, 1),
    },
    exceptions,
  };
}

