// Checks for stage 8: the alerts feed (/api/alerts). Pure rules, the push text, the
// privacy rule (no amounts / quantities), the token check and the alert_events
// de-duplication on an embedded PGlite. Run: npx tsx scripts/check-alerts.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  ALERT_ASSUMED,
  type Alert,
  budgetChangeAlerts,
  cronAlerts,
  decisionRecordAlerts,
  envAlerts,
  eventAlerts,
  fromBrokerAlerts,
  fromConcentrationAlerts,
  fromHoldingAlerts,
  irpAlerts,
  maTypeAlerts,
  noAmounts,
  priceStoreAlerts,
  sortAlerts,
  summaryText,
  watchReviewAlerts,
} from "../src/lib/alerts/rules";
import { pendingAlerts, reconcileAlertState, type AlertRow } from "../src/lib/alerts/state";
import { alertsAuthorized } from "../src/lib/alerts-auth";
import type { HoldingAlert } from "../src/lib/alerts/holding-alerts";
import type { BrokerAlert } from "../src/lib/alerts/broker-alerts";
import type { ConcentrationAlert } from "../src/lib/alerts/concentration-alerts";

let passed = 0;
const check = async (name: string, fn: () => void | Promise<void>) => {
  await fn();
  passed++;
  console.log(`ok  ${name}`);
};

/** Amounts / quantities that must never appear: "120주", "1,234,000원", "₩1,000", "$12,000", "3억원". */
const AMOUNT = /\d[\d,.]*\s*(주|원|만원|억원|달러)(?![가-힣])|₩\s?\d|\$\s?\d/;
const assertNoAmounts = (alerts: Alert[]) => {
  for (const a of alerts) for (const s of [a.title, ...a.details]) assert.ok(!AMOUNT.test(s), `amount leaked: ${s}`);
};

async function main() {
  await check("holding alerts: stop reached is 긴급, key has no date, owner's free text dropped", () => {
    const h: HoldingAlert[] = [
      { key: "exitReached:p1:2026-12-18", kind: "exitReached", severity: "high", positionId: "p1", symbol: "068270.KS", name: "셀트리온", account: "general-long", date: "2026-12-18", title: "셀트리온: 청산 기준 도달 (일반-장기)", details: ["종가 171,000 < 손절가 172,000: 계획한 무효화 조건 충족"] },
      { key: "holdConditionMet:p1:2026-12-18", kind: "holdConditionMet", severity: "medium", positionId: "p1", symbol: "068270.KS", name: "셀트리온", account: "general-long", date: "2026-12-18", title: "셀트리온: 보유 판단 조건 1개 충족 — 다시 판단할 때", details: ["200일선 이탈: 종가 171,000 vs 200일선 175,000", "내 기준: 1억원 손실이면 정리"] },
      { key: "holdReviewDue:p1:2026-12-21", kind: "holdReviewDue", severity: "low", positionId: "p1", symbol: "068270.KS", name: "셀트리온", account: "general-long", date: "2026-12-21", title: "셀트리온: 보유 판단 점검일 (2026-12-21)", details: ["점검 주기 30일", "보유 이유: 300주 장기 보유"] },
    ];
    const out = fromHoldingAlerts(h, [{ positionId: "p1", exitKinds: ["stop", "structure"] }]);
    const stop = out.find((a) => a.kind === "exitReached")!;
    assert.equal(stop.severity, "urgent");
    assert.equal(stop.key, "exitReached:p1");
    assert.match(stop.title, /손절 기준 도달/);
    assert.equal(stop.state, "stop");
    assert.ok(!out.some((a) => a.details.some((d) => d.startsWith("내 기준") || d.startsWith("보유 이유"))));
    assert.equal(out.find((a) => a.kind === "holdReviewDue")!.key, "holdReviewDue:p1:2026-12-21");
    assertNoAmounts(out);
  });

  await check("concentration: over = 긴급, exception steps down, key without date", () => {
    const base: ConcentrationAlert = { key: "x", kind: "concentrationOver", severity: "high", target: { kind: "stock", key: "005930", label: "삼성전자" }, pct: 31.2, limitPct: 25, exception: false, date: "2026-12-21", title: "종목 삼성전자: 집중도 한도 초과 (31.2%)", details: ["실질 비중 31.2% / 한도 25% (가정값)", "직접 20.0% + ETF 경유 11.2%"], version: "v" };
    const [a] = fromConcentrationAlerts([base]);
    assert.equal(a.severity, "urgent");
    assert.equal(a.key, "concentration:stock:005930");
    const [b] = fromConcentrationAlerts([{ ...base, exception: true }]);
    assert.equal(b.severity, "warning");
    const [c] = fromConcentrationAlerts([{ ...base, kind: "concentrationNear" }]);
    assert.equal(c.severity, "warning");
    assert.equal(c.key, a.key, "near → over is the same key with a new state");
    assert.notEqual(c.state, a.state);
    assertNoAmounts([a, b, c]);
  });

  await check("broker: reconcile text with share counts is replaced; stale/failed have one key each", () => {
    const xs: BrokerAlert[] = [
      { key: "brokerSyncStale:2026-12-21T06:40:00.000Z", kind: "brokerSyncStale", severity: "high", date: "2026-12-21", title: "키움 동기화가 멈췄습니다 (모의)", details: ["마지막 성공 없음"], version: "v" },
      { key: "brokerSyncFailed:2026-12-21T06:00:00.000Z", kind: "brokerSyncFailed", severity: "medium", date: "2026-12-21", title: "키움 동기화 실패 (모의)", details: ["잔고 1,234,000원 조회 실패"], version: "v" },
      { key: "brokerReconcile:qtyMismatch:005930:2026-12-21", kind: "brokerReconcile", severity: "high", date: "2026-12-21", title: "삼성전자: 수량 불일치 (모의)", details: ["삼성전자: 키움 120주 ≠ 앱 100주 (차이 +20)"], version: "v" },
    ];
    const out = fromBrokerAlerts(xs);
    assert.deepEqual(out.map((a) => a.key), ["brokerSyncStale", "brokerSyncFailed", "brokerReconcile:qtyMismatch:005930"]);
    assert.equal(out[0].severity, "urgent");
    assertNoAmounts(out);
  });

  await check("watch: 관망 → 매수 검토 is 주의; partial clearing is 참고; stale pairs ignored", () => {
    const out = watchReviewAlerts([
      { symbol: "000660.KS", name: "SK하이닉스", via: "관심종목", prev: { tradeDate: "2026-12-17", decision: "wait", waitFlags: ["extended"], close: 1 }, last: { tradeDate: "2026-12-18", decision: "review", waitFlags: [], close: 2 } },
      { symbol: "035420.KS", name: "NAVER", via: "관망 계획서", prev: { tradeDate: "2026-12-17", decision: "wait", waitFlags: ["extended", "weakRS"], close: 1 }, last: { tradeDate: "2026-12-18", decision: "wait", waitFlags: ["weakRS"], close: 2 } },
      { symbol: "005380.KS", name: "현대차", via: "관심종목", prev: { tradeDate: "2026-12-17", decision: "review", waitFlags: [], close: 1 }, last: { tradeDate: "2026-12-18", decision: "review", waitFlags: [], close: 2 } },
      { symbol: "373220.KS", name: "LG에너지솔루션", via: "관심종목", prev: null, last: { tradeDate: "2026-12-18", decision: "review", waitFlags: [], close: 2 } },
    ]);
    assert.equal(out.length, 2);
    assert.equal(out[0].kind, "watchReviewMet");
    assert.equal(out[0].severity, "warning");
    assert.match(out[0].title, /관망 → 매수 검토/);
    assert.equal(out[1].kind, "watchReviewPartial");
    assert.equal(out[1].severity, "info");
  });

  await check("budget: defensive change = 주의, recovery = 참고, unchanged = nothing", () => {
    const p = { tradeDate: "2026-12-17", indexSymbol: "^KS200", indexLabel: "코스피200", marketStage: "active" as const, level: 0 as const, flagCount: 0 };
    const worse = budgetChangeAlerts("kr", [p], [{ ...p, tradeDate: "2026-12-18", marketStage: "reduce", level: 1, flagCount: 0 }]);
    assert.equal(worse.length, 1);
    assert.equal(worse[0].severity, "warning");
    assert.match(worse[0].title, /적극 검토 → 규모 줄여 검토/);
    assert.match(worse[0].title, /정상 → 축소/);
    const better = budgetChangeAlerts("kr", [{ ...p, level: 1, marketStage: "reduce" }], [{ ...p, tradeDate: "2026-12-18" }]);
    assert.equal(better[0].severity, "info");
    assert.equal(budgetChangeAlerts("kr", [p], [{ ...p, tradeDate: "2026-12-18" }]).length, 0);
  });

  await check("IRP: 67% near, above 70% over (긴급), below nothing; weight only", () => {
    assert.equal(irpAlerts({ riskPct: 66.9, maxRiskPct: 70, unpriced: [] }).length, 0);
    const near = irpAlerts({ riskPct: 67, maxRiskPct: 70, unpriced: [] });
    assert.equal(near[0].severity, "warning");
    assert.equal(near[0].state, "near");
    const over = irpAlerts({ riskPct: 71.4, maxRiskPct: 70, unpriced: ["예금"] });
    assert.equal(over[0].severity, "urgent");
    assert.equal(over[0].key, near[0].key);
    assert.equal(ALERT_ASSUMED.irpNearPct, 67);
    assertNoAmounts([...near, ...over]);
  });

  await check("events: scheduled D-0..D-3 and filings from the last day; minor kinds and far dates skipped", () => {
    const out = eventAlerts(
      [{ symbol: "068270.KS", name: "셀트리온", accounts: ["general-long"] }],
      {
        "068270.KS": [
          { date: "2026-12-24", kind: "earnings", title: "4분기 실적 발표", source: "insights", scheduled: true },
          { date: "2026-12-25", kind: "earnings", title: "너무 먼 일정", source: "insights", scheduled: true },
          { date: "2026-12-20", kind: "cbbw", title: "전환사채권발행결정(500억원)", source: "dart", scheduled: false },
          { date: "2026-12-10", kind: "cbbw", title: "오래된 공시", source: "dart", scheduled: false },
          { date: "2026-12-22", kind: "other", title: "기타 공시", source: "dart", scheduled: true },
        ],
      },
      "2026-12-21",
    );
    assert.deepEqual(out.map((a) => a.state), ["D-3", "신규 공시"]);
    assertNoAmounts(out);
  });

  await check("A–F: a type change on the last close is 주의; na and unchanged are skipped", () => {
    const base = { symbol: "068270.KS", name: "셀트리온", closeDate: "2026-12-18", lastLabel: "D유형", close: 170000, sma20: 175000, sma60: 180000, sma200: 160000 };
    const out = maTypeAlerts([
      { ...base, prev: "B", last: "D" },
      { ...base, symbol: "X", prev: "A", last: "A" },
      { ...base, symbol: "Y", prev: "na", last: "A" },
    ]);
    assert.equal(out.length, 1);
    assert.match(out[0].title, /B → D/);
    assert.equal(out[0].key, "maType:068270.KS:2026-12-18:B>D");
  });

  await check("ops: env, price store (empty / stale / holiday wording), decision record, cron", () => {
    const env = envAlerts({ DATABASE_URL: "x", APP_PASSWORD: "x" });
    assert.deepEqual(env.map((a) => a.key).sort(), ["envMissing:AUTH_SECRET", "envMissing:CRON_SECRET", "envMissing:DART_API_KEY"]);
    assert.equal(env.find((a) => a.key.endsWith("DART_API_KEY"))!.severity, "warning");
    assert.equal(envAlerts({ DATABASE_URL: "x", CRON_SECRET: "x", APP_PASSWORD: "x", AUTH_SECRET: "x", DART_API_KEY: "x" }).length, 0);

    const empty = priceStoreAlerts({ market: "kr", expectedD: "2026-12-18", members: 361, stored: 0, behind: 0, latestD: null });
    assert.equal(empty[0].severity, "urgent");
    assert.match(empty[0].title, /기본 추적 종목으로 대체 중/);
    const all = priceStoreAlerts({ market: "kr", expectedD: "2026-12-18", members: 361, stored: 361, behind: 361, latestD: "2026-12-17" });
    assert.equal(all.length, 1);
    assert.match(all[0].details[1], /휴장일/);
    assert.equal(priceStoreAlerts({ market: "us", expectedD: "2026-12-18", members: 518, stored: 518, behind: 3, latestD: "2026-12-18" }).length, 0);
    const missing = priceStoreAlerts({ market: "us", expectedD: "2026-12-18", members: 518, stored: 510, behind: 0, latestD: "2026-12-18" });
    assert.equal(missing[0].severity, "info");

    assert.equal(decisionRecordAlerts({ market: "kr", dueD: "2026-12-18", lastRecorded: "2026-12-18" }).length, 0);
    assert.equal(decisionRecordAlerts({ market: "kr", dueD: "2026-12-18", lastRecorded: "2026-12-17" })[0].key, "decisionMissing:kr:2026-12-18");
    assert.equal(decisionRecordAlerts({ market: "kr", dueD: "2026-12-18", lastRecorded: null }).length, 1);

    const cron = cronAlerts([
      { job: "prices", market: "kr", startedAt: "2026-12-21T06:40:00.000Z", ok: false, status: 500, message: "timeout" },
      { job: "record-decisions", market: "us", startedAt: "2026-12-21T22:00:00.000Z", ok: true, status: 200, message: null },
    ]);
    assert.deepEqual(cron.map((a) => a.key), ["cronFailed:prices:kr"]);
  });

  await check("noAmounts masks amounts and quantities but keeps prices and weights", () => {
    assert.equal(noAmounts("키움 120주 ≠ 앱 100주"), "키움 …주 ≠ 앱 …주");
    assert.equal(noAmounts("잔고 1,234,000원"), "잔고 …원");
    assert.equal(noAmounts("비중 31.2% · 종가 171,000"), "비중 31.2% · 종가 171,000");
  });

  await check("push text: ≤ 5 lines, most severe first, overflow summarized", () => {
    const mk = (i: number, severity: Alert["severity"]): Alert => ({ key: `k${i}`, kind: "t", category: "ops", section: "env", severity, state: "s", title: `알림 ${i}`, details: [], version: "v" });
    const xs = [mk(1, "info"), mk(2, "warning"), mk(3, "urgent"), mk(4, "info"), mk(5, "warning"), mk(6, "info"), mk(7, "urgent")];
    const t = summaryText(xs).split("\n");
    assert.equal(t.length, 5);
    assert.match(t[0], /^\[긴급\]/);
    assert.match(t[1], /^\[긴급\]/);
    assert.match(t[2], /^\[주의\]/);
    assert.match(t[3], /^\[주의\]/);
    assert.match(t[4], /^외 3건 \(참고 3\)/);
    assert.equal(summaryText(xs.slice(0, 3)).split("\n").length, 3);
    assert.equal(summaryText([]), "");
    const long = summaryText([{ ...mk(9, "urgent"), title: "가".repeat(200) }]);
    assert.ok(long.length <= ALERT_ASSUMED.maxLineChars);
    assert.deepEqual(sortAlerts(xs).map((a) => a.severity).slice(0, 2), ["urgent", "urgent"]);
  });

  await check("token: timing-safe match, query or bearer; unset token rejects everything", () => {
    const req = (u: string, h: Record<string, string> = {}) => new Request(`https://x.test/api/alerts${u}`, { headers: h });
    assert.equal(alertsAuthorized(req("?token=s3cret"), "s3cret"), true);
    assert.equal(alertsAuthorized(req("?token=s3cre"), "s3cret"), false);
    assert.equal(alertsAuthorized(req(""), "s3cret"), false);
    assert.equal(alertsAuthorized(req("", { authorization: "Bearer s3cret" }), "s3cret"), true);
    assert.equal(alertsAuthorized(req("?token=anything"), undefined), false);
    assert.equal(alertsAuthorized(req("?token="), ""), false);
  });

  // ------------------------------------------------------------ state (pure)
  const A = (key: string, severity: Alert["severity"] = "warning", state = "s", section: Alert["section"] = "irp"): Alert => ({ key, kind: "k", category: "ops", section, severity, state, title: key, details: [], version: "v" });
  const T1 = "2026-12-21T00:00:00.000Z";
  const T2 = "2026-12-21T01:00:00.000Z";

  await check("state: new → pending; sent → quiet; state change → pending again; gone → resolved (only if its section ran)", () => {
    let rows: AlertRow[] = [];
    let r = reconcileAlertState(rows, [A("a"), A("b", "warning", "s", "events")], new Set(["irp", "events"]), T1);
    assert.equal(r.rows.length, 2);
    assert.equal(pendingAlerts([A("a")], new Map(r.rows.map((x) => [x.key, x]))).length, 1);
    rows = r.rows.map((x) => ({ ...x, sentAt: T1 }));
    r = reconcileAlertState(rows, [A("a"), A("b", "warning", "s", "events")], new Set(["irp", "events"]), T2);
    assert.equal(pendingAlerts([A("a"), A("b")], new Map(r.rows.map((x) => [x.key, x]))).length, 0, "sent and unchanged: not again");
    assert.equal(r.rows[0].firstSeenAt, T1);
    assert.equal(r.rows[0].lastSeenAt, T2);
    r = reconcileAlertState(rows, [A("a", "urgent", "over")], new Set(["irp"]), T2);
    assert.equal(r.rows[0].sentAt, null, "severity/state change re-arms");
    assert.deepEqual(r.resolve, [], "b's section (events) did not run: not resolved");
    r = reconcileAlertState(rows, [], new Set(["irp", "events"]), T2);
    assert.deepEqual(r.resolve.sort(), ["a", "b"]);
    const reopened = reconcileAlertState([{ ...rows[0], resolvedAt: T2 }], [A("a")], new Set(["irp"]), T2);
    assert.equal(reopened.rows[0].sentAt, null);
    assert.equal(reopened.rows[0].firstSeenAt, T2);
    const acked = new Map([["a", { ...rows[0], sentAt: null, ackedAt: T1 }]]);
    assert.equal(pendingAlerts([A("a")], acked).length, 0, "acknowledged: not sent");
  });

  // ------------------------------------------------------------ state (PGlite)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "alerts-check-"));
  process.env.PGLITE_DIR = dir;
  delete process.env.DATABASE_URL;
  const { getDb } = await import("../src/lib/db/client");
  const { syncAlertState, markAlerts, recentlyResolved } = await import("../src/lib/alerts/state");
  await check("alert_events on PGlite: detect → mark=sent → quiet → change → resolve", async () => {
    const db = await getDb();
    const ok = new Set(["irp", "env"] as const);
    let rows = await syncAlertState(db, [A("irpRisk"), A("envMissing:X", "urgent", "missing", "env")], ok, new Date(T1));
    assert.equal(pendingAlerts([A("irpRisk"), A("envMissing:X", "urgent", "missing", "env")], rows).length, 2);
    assert.deepEqual((await markAlerts(db, ["irpRisk", "envMissing:X"], "sent", new Date(T1))).sort(), ["envMissing:X", "irpRisk"]);
    rows = await syncAlertState(db, [A("irpRisk"), A("envMissing:X", "urgent", "missing", "env")], ok, new Date(T2));
    assert.equal(pendingAlerts([A("irpRisk"), A("envMissing:X", "urgent", "missing", "env")], rows).length, 0);
    rows = await syncAlertState(db, [A("irpRisk", "urgent", "over")], ok, new Date(T2));
    assert.equal(pendingAlerts([A("irpRisk", "urgent", "over")], rows).length, 1);
    const res = await recentlyResolved(db, 24, new Date(T2));
    assert.deepEqual(res.map((r) => r.key), ["envMissing:X"]);
    const ev = await db.query(`SELECT key, first_seen_at, sent_at, resolved_at FROM alert_events ORDER BY key`);
    assert.equal(ev.length, 2);
    assert.equal(await markAlerts(db, ["envMissing:X"], "ack").then((k) => k.length), 0, "resolved rows are not marked");
  });
  fs.rmSync(dir, { recursive: true, force: true });

  console.log(`\n${passed} checks passed`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
