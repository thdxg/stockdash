// Alert events for held positions, computed in one place so the notification
// stage can send them without re-deriving anything. Pure.
//
// Kinds:
// - exitReached:      the plan's exit condition is met on the confirmed close (청산 기준 도달)
// - exitReview:       a review reason (target zone, time review, near the line, 20일선 …)
// - holdConditionMet: a chart condition picked on the 보유 판단 카드 is met (다시 판단할 때)
// - holdReviewDue:    the hold card's check date has arrived
// Wording: "기준 도달 / 재검토 / 조건 충족". Never "매도 신호"; no order is placed.
// `key` is stable for one position, kind and close date, so a sender can de-duplicate.

import { EXIT_STATUS_KO } from "../exits/rules";
import type { HoldingEval } from "../holdings";
import { ACCOUNT_LABEL, type AccountId } from "../portfolio-types";

export type HoldingAlertKind = "exitReached" | "exitReview" | "holdConditionMet" | "holdReviewDue";

export const ALERT_KIND_KO: Record<HoldingAlertKind, string> = {
  exitReached: EXIT_STATUS_KO.reached,
  exitReview: "청산 기준 재검토",
  holdConditionMet: "보유 판단 조건 충족",
  holdReviewDue: "보유 판단 점검일",
};

export type HoldingAlert = {
  key: string;
  kind: HoldingAlertKind;
  severity: "high" | "medium" | "low";
  positionId: string;
  symbol: string;
  name: string;
  account: AccountId;
  /** Close date the event refers to (or the review date). */
  date: string;
  title: string;
  details: string[];
};

const SEVERITY: Record<HoldingAlertKind, HoldingAlert["severity"]> = {
  exitReached: "high",
  holdConditionMet: "medium",
  exitReview: "medium",
  holdReviewDue: "low",
};

export function holdingAlerts(evals: Pick<HoldingEval, "position" | "exit" | "hold">[], today: string): HoldingAlert[] {
  const out: HoldingAlert[] = [];
  for (const { position: p, exit, hold } of evals) {
    const who = p.name || p.symbol;
    const base = { positionId: p.id, symbol: p.symbol, name: who, account: p.accountId };
    const push = (kind: HoldingAlertKind, date: string, title: string, details: string[]) =>
      out.push({ ...base, kind, severity: SEVERITY[kind], date, key: `${kind}:${p.id}:${date}`, title, details });

    if (exit?.status === "reached")
      push("exitReached", exit.closeDate, `${who}: 청산 기준 도달 (${ACCOUNT_LABEL[p.accountId]})`, exit.reasons.filter((r) => r.status === "reached").map((r) => r.text));
    else if (exit?.status === "review")
      push("exitReview", exit.closeDate, `${who}: 재검토 (${ACCOUNT_LABEL[p.accountId]})`, exit.reasons.map((r) => r.text));

    if (hold) {
      const met = hold.conditions.filter((c) => c.met === true);
      if (met.length)
        push(
          "holdConditionMet",
          exit?.closeDate ?? today,
          `${who}: 보유 판단 조건 ${met.length}개 충족 — 다시 판단할 때`,
          [...met.map((c) => `${c.label}: ${c.observed}`), `내 기준: ${hold.card.breakIf}`],
        );
      if (hold.reviewDue) push("holdReviewDue", hold.nextReview, `${who}: 보유 판단 점검일 (${hold.nextReview})`, [`점검 주기 ${hold.card.cycleDays}일`, `보유 이유: ${hold.card.reason}`]);
    }
  }
  const rank = { high: 0, medium: 1, low: 2 } as const;
  return out.sort((a, b) => rank[a.severity] - rank[b.severity] || a.symbol.localeCompare(b.symbol));
}
