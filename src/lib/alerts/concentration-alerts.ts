// Alert events for portfolio concentration (outside the book: the portfolio
// layer, PORTFOLIO_ASSUMPTIONS_VERSION). Pure, like holding-alerts.ts, so the
// notification stage can send them without re-deriving anything.
//
// Kinds:
// - concentrationOver: a single stock / sector / currency is above its limit
// - concentrationNear: at or above the 근접 share of its limit
// An owner exception (사용자 예외) never hides the event: it is kept, marked
// `exception`, and its severity drops one step so a sender can choose to mute it.
// `key` is stable for one kind, bucket and day, so a sender can de-duplicate.

import { CONCENTRATION_KIND_KO, PORTFOLIO_ASSUMPTIONS_VERSION, type ConcentrationFinding } from "../exposure/rules";

export type ConcentrationAlertKind = "concentrationOver" | "concentrationNear";

export const CONCENTRATION_ALERT_KO: Record<ConcentrationAlertKind, string> = {
  concentrationOver: "집중도 한도 초과",
  concentrationNear: "집중도 한도 근접",
};

export type ConcentrationAlert = {
  key: string;
  kind: ConcentrationAlertKind;
  severity: "high" | "medium" | "low";
  /** stock / sector / currency and the bucket key (6-digit code, sector id, currency). */
  target: { kind: ConcentrationFinding["kind"]; key: string; label: string };
  pct: number;
  limitPct: number;
  /** The owner marked this bucket as a deliberate exception (still reported). */
  exception: boolean;
  date: string;
  title: string;
  details: string[];
  version: string;
};

export function concentrationAlerts(findings: ConcentrationFinding[], date: string): ConcentrationAlert[] {
  const out = findings.map((f): ConcentrationAlert => {
    const kind: ConcentrationAlertKind = f.status === "over" ? "concentrationOver" : "concentrationNear";
    const base = f.status === "over" ? "high" : "medium";
    const severity = f.exception ? (base === "high" ? "medium" : "low") : base;
    const what = `${CONCENTRATION_KIND_KO[f.kind]} ${f.label}`;
    const details = [`실질 비중 ${f.pct.toFixed(1)}% / 한도 ${f.limitPct}% (가정값)`];
    if (f.detail) details.push(f.detail);
    if (f.exception) details.push(`사용자 예외${f.exception.note ? `: ${f.exception.note}` : ""}`);
    return {
      key: `${kind}:${f.kind}:${f.key}:${date}`,
      kind,
      severity,
      target: { kind: f.kind, key: f.key, label: f.label },
      pct: f.pct,
      limitPct: f.limitPct,
      exception: !!f.exception,
      date,
      title: `${what}: ${CONCENTRATION_ALERT_KO[kind]} (${f.pct.toFixed(1)}%)${f.exception ? " · 사용자 예외" : ""}`,
      details,
      version: PORTFOLIO_ASSUMPTIONS_VERSION,
    };
  });
  const rank = { high: 0, medium: 1, low: 2 } as const;
  return out.sort((a, b) => rank[a.severity] - rank[b.severity] || b.pct - a.pct);
}
