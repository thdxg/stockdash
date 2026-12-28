import { alertsAuthorized } from "@/lib/alerts-auth";
import { collectAlerts } from "@/lib/alerts/collect";
import { ALERTS_ASSUMPTIONS_VERSION, CATEGORY_KO, SEVERITY_KO, type Alert, sortAlerts, summaryText } from "@/lib/alerts/rules";
import { type AlertRow, markAlerts, noteFeedRead, pendingAlerts, recentlyResolved, syncAlertState } from "@/lib/alerts/state";
import { dbStatus, getDb } from "@/lib/db/client";
import { isLoggedIn } from "@/lib/portfolio-session";

// Alerts for the owner's push notifications (a Claude scheduled task reads this and sends
// the `text` field as a Claude app push). Outside the book: notification plumbing.
//
//   GET /api/alerts?token=…                      detect, store state, return pending + active
//   GET /api/alerts?token=…&mark=sent            same, and mark this response's pending alerts as sent
//   GET /api/alerts?token=…&mark=sent&keys=a,b   mark only these keys as sent
//   GET /api/alerts?token=…&mark=ack&keys=a,b    mark as 확인 (not sent again until the state changes)
//   …&client=app                                 the phone app (mobile/): not counted as a read by the
//                                                scheduled task, so a stopped task still shows as stale.
//                                                Also accepts the site's login cookie instead of the token,
//                                                for reading only (no mark, which a cross-site link could send)
//
// The token (ALERTS_TOKEN) is read-only: it opens this route and nothing else (proxy.ts lets
// /api/alerts through without a login; no other route accepts it). The response carries names,
// conditions, prices and weights (%) only: never amounts, balances or quantities.

export const maxDuration = 60;

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

function view(a: Alert, row?: AlertRow) {
  return {
    key: a.key,
    kind: a.kind,
    severity: a.severity,
    severityKo: SEVERITY_KO[a.severity],
    state: a.state,
    category: a.category,
    categoryKo: CATEGORY_KO[a.category],
    title: a.title,
    details: a.details,
    symbol: a.symbol ?? null,
    name: a.name ?? null,
    version: a.version,
    firstSeenAt: row?.firstSeenAt ?? null,
    lastSeenAt: row?.lastSeenAt ?? null,
    sentAt: row?.sentAt ?? null,
    ackedAt: row?.ackedAt ?? null,
  };
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const fromApp = url.searchParams.get("client") === "app";
  if (!(fromApp && !url.searchParams.has("mark") && (await isLoggedIn())) && !alertsAuthorized(request)) {
    if (!process.env.ALERTS_TOKEN && !fromApp) return json({ error: "ALERTS_TOKEN 환경변수가 설정되지 않았습니다." }, 503);
    return json({ error: "unauthorized" }, 401);
  }

  const mark = url.searchParams.get("mark");
  if (mark != null && mark !== "sent" && mark !== "ack") return json({ error: "mark=sent|ack" }, 400);
  const keysParam = url.searchParams.get("keys");
  const keys = keysParam ? keysParam.split(",").map((k) => k.trim()).filter(Boolean).slice(0, 200) : null;
  if (mark === "ack" && !keys?.length) return json({ error: "mark=ack에는 keys=… 가 필요합니다." }, 400);

  const now = new Date();
  const { alerts, sections, notes } = await collectAlerts(now);
  const sorted = sortAlerts(alerts);
  const okSections = new Set(sections.filter((s) => s.ok).map((s) => s.section));

  let rows = new Map<string, AlertRow>();
  let resolved: Awaited<ReturnType<typeof recentlyResolved>> = [];
  let marked: { what: "sent" | "ack"; keys: string[] } | null = null;
  let stateNote: string | null = null;
  if (dbStatus().ok) {
    try {
      const db = await getDb();
      rows = await syncAlertState(db, sorted, okSections, now);
      if (mark) {
        const target = keys ?? pendingAlerts(sorted, rows).map((a) => a.key);
        const done = await markAlerts(db, target, mark, now);
        marked = { what: mark, keys: done };
        // The response still lists what was pending before marking, so the caller can send it.
      }
      resolved = await recentlyResolved(db, 24, now);
      if (!fromApp) await noteFeedRead(db, now, marked?.what === "sent" ? marked.keys.length : null);
    } catch (e) {
      stateNote = `알림 상태 저장 실패: ${e instanceof Error ? e.message : String(e)} (중복 방지 없이 전부 보냄)`;
    }
  } else {
    stateNote = "데이터베이스 없음: 중복 방지 없이 감지된 알림을 전부 보냄";
  }

  const pending = stateNote ? sorted : pendingAlerts(sorted, rows);
  const count = (xs: Alert[]) => ({
    urgent: xs.filter((a) => a.severity === "urgent").length,
    warning: xs.filter((a) => a.severity === "warning").length,
    info: xs.filter((a) => a.severity === "info").length,
  });
  return json({
    generatedAt: now.toISOString(),
    version: ALERTS_ASSUMPTIONS_VERSION,
    send: pending.length > 0,
    text: summaryText(pending),
    counts: { pending: count(pending), active: count(sorted) },
    pending: pending.map((a) => view(a, rows.get(a.key))),
    active: sorted.map((a) => view(a, rows.get(a.key))),
    activeText: summaryText(sorted),
    resolved,
    marked,
    sections,
    notes: stateNote ? [stateNote, ...notes] : notes,
  });
}
