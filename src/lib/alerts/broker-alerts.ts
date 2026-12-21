// Alert events for the Kiwoom sync (outside the book: broker plumbing). Pure,
// like holding-alerts.ts, so the notification stage can send them as they are.
//
// Kinds:
// - brokerSyncStale:  no successful sync since it was expected (장중 30분 / 장 마감 후 동기화 누락, 가정값)
//                     or the worker's heartbeat stopped
// - brokerSyncFailed: the last sync run failed (its error is in the details)
// - brokerReconcile:  broker holdings vs app positions (앱에 없는 보유, 수량 불일치, 손절가 미설정 …)
// `key` is stable (per expected time, failure time, or issue and day) so a sender can de-duplicate.

import { BROKER_ASSUMPTIONS_VERSION, RECONCILE_KO, type ReconcileIssue, type SyncHealth } from "../broker/rules";
import { BROKER_MODE_LABEL, type BrokerMode } from "../portfolio-types";

export type BrokerAlertKind = "brokerSyncStale" | "brokerSyncFailed" | "brokerReconcile";

export const BROKER_ALERT_KO: Record<BrokerAlertKind, string> = {
  brokerSyncStale: "동기화 멈춤",
  brokerSyncFailed: "동기화 실패",
  brokerReconcile: "잔고 대조",
};

export type BrokerAlert = {
  key: string;
  kind: BrokerAlertKind;
  severity: "high" | "medium" | "low";
  date: string;
  title: string;
  details: string[];
  version: string;
};

export function brokerAlerts(input: {
  health: SyncHealth;
  issues: ReconcileIssue[];
  lastFailure: { at: Date; error: string | null; ok: boolean } | null;
  mode: BrokerMode | null;
  date: string;
}): BrokerAlert[] {
  const { health, issues, lastFailure, date } = input;
  const mode = input.mode ? BROKER_MODE_LABEL[input.mode] : "모드 미확인";
  const out: BrokerAlert[] = [];
  if (health.status === "stale")
    out.push({
      key: `brokerSyncStale:${health.expectedBy?.toISOString() ?? date}`,
      kind: "brokerSyncStale",
      severity: "high",
      date,
      title: `키움 동기화가 멈췄습니다 (${mode})`,
      details: [...health.reasons, "잔고·체결이 앱에 반영되지 않고 있습니다. 워커 로그와 서버 상태를 확인하세요."],
      version: BROKER_ASSUMPTIONS_VERSION,
    });
  for (const i of issues)
    out.push({
      key: `brokerReconcile:${i.kind}:${i.code}:${date}`,
      kind: "brokerReconcile",
      severity: i.severity,
      date,
      title: `${i.name}: ${RECONCILE_KO[i.kind]} (${mode})`,
      details: [i.text],
      version: BROKER_ASSUMPTIONS_VERSION,
    });
  if (lastFailure && lastFailure.ok === false)
    out.push({
      key: `brokerSyncFailed:${lastFailure.at.toISOString()}`,
      kind: "brokerSyncFailed",
      severity: "medium",
      date,
      title: `키움 동기화 실패 (${mode})`,
      details: [lastFailure.error ?? "오류 내용 없음"],
      version: BROKER_ASSUMPTIONS_VERSION,
    });
  const rank = { high: 0, medium: 1, low: 2 } as const;
  return out.sort((a, b) => rank[a.severity] - rank[b.severity]);
}
