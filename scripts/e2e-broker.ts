// End-to-end check of the Kiwoom sync against the local fake server and a fresh
// embedded database: token, retry on 429, token re-issue, paging, plan → position,
// partial fills, unplanned buys, partial close → journal, fee basis, idempotency,
// reconciliation warnings, order drafts, the mock/real guard and the mock cleanup.
//
//   npx tsx scripts/e2e-broker.ts
//
// This does not talk to Kiwoom. For Kiwoom's 모의투자 run, see worker/README.md.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// E2E_KEEP=<dir>: keep the database (mock state before the cleanup step) to look at /broker with it.
const keep = process.env.E2E_KEEP;
const dir = keep ? (fs.mkdirSync(keep, { recursive: true }), keep) : fs.mkdtempSync(path.join(os.tmpdir(), "stockdash-e2e-broker-"));
process.env.PGLITE_DIR = dir;
delete process.env.DATABASE_URL;

let failed = 0;
const ok = (cond: unknown, msg: string) => {
  if (cond) console.log(`  ✓ ${msg}`);
  else {
    failed++;
    console.log(`  ✗ ${msg}`);
  }
};

async function main() {
  const { startFakeKiwoom } = await import("../worker/dev/fake-kiwoom");
  const { loadConfig } = await import("../worker/config");
  const { KiwoomClient } = await import("../worker/kiwoom/client");
  const { OrderApi, OrderDisabledError } = await import("../worker/kiwoom/orders");
  const { createLogger } = await import("../worker/log");
  const { runSync } = await import("../worker/sync");
  const store = await import("../src/lib/portfolio-store");
  const broker = await import("../src/lib/broker/store");
  const rules = await import("../src/lib/broker/rules");
  const { DEFAULT_SETTINGS } = await import("../src/lib/portfolio-types");
  const { DEFAULT_EXIT_PLAN } = await import("../src/lib/exits/rules");

  const fake = await startFakeKiwoom();
  const env = (mode: "mock" | "real") => ({
    KIWOOM_APP_KEY: "test-app-key-123456",
    KIWOOM_APP_SECRET: "test-secret-abcdef",
    KIWOOM_ACCOUNT: "5012345678",
    KIWOOM_MODE: mode,
    KIWOOM_BASE_URL: fake.url,
    KIWOOM_MIN_INTERVAL_MS: "50",
    PGLITE_DIR: dir,
    LOG_LEVEL: "warn",
  }) as unknown as NodeJS.ProcessEnv;
  const cfg = loadConfig(env("mock"));
  const log = createLogger("warn");
  const client = new KiwoomClient(cfg, log);

  // --- seed: 일반-시스템 1억, one 실행 대기 plan, one hand-entered (real) position
  const settings = structuredClone(DEFAULT_SETTINGS);
  settings.accounts["general-system"].balances.KRW = { equity: 100_000_000, cash: 100_000_000 };
  await store.saveSettings(settings);
  const now = new Date().toISOString();
  const plan = {
    id: store.newId(), accountId: "general-system" as const, symbol: "005930.KS", name: "삼성전자", market: "kr" as const, currency: "KRW",
    strategy: "눌림목 (ch21)", status: "active" as const, decision: "buy" as const, checklist: {}, entry: 70_000, maxEntry: 71_000,
    stop: 66_000, stopReason: "직전 스윙 저점", targets: [78_000], qty: 200, invalidation: "66,000 종가 이탈", cancelConditions: "시가 갭 3% 이상",
    scenarios: { up: "", side: "", down: "" }, notes: "", positionId: null, createdAt: now, updatedAt: now,
  };
  await store.upsertPlan(plan);
  const handPos = {
    id: store.newId(), accountId: "general-system" as const, planId: null, symbol: "000660.KS", name: "SK하이닉스", market: "kr" as const,
    currency: "KRW", strategy: "", entryDate: "2026-12-01", entryPrice: 500_000, initialQty: 10, qty: 10, initialStop: 470_000,
    plannedStop: 470_000, stop: 470_000, stopHistory: [], targets: [], entryFees: 0, entryReason: "수기", notes: "", status: "open" as const,
    exitPlan: DEFAULT_EXIT_PLAN, holdCard: null, createdAt: now, updatedAt: now,
  };
  await store.upsertPosition(handPos);

  console.log(`\n1) 부분 체결 120/200주 (계획서 종목), 체결 데이터에 수수료 있음, 429 한 번`);
  Object.assign(fake.state, {
    deposit: 100_000_000, d2: 100_000_000 - 120 * 70_000 - 1260,
    holdings: [{ code: "005930", name: "삼성전자", qty: 120, avg: 70_000, cur: 70_500 }],
    orders: [{ ordNo: "101", code: "005930", name: "삼성전자", side: "buy", ordQty: 200, ordPrice: 70_000, cntrQty: 120, cntrPrice: 70_000, fee: 1260, tax: 0, time: "09:31:05" }],
    rateLimitNext: 1,
  });
  let r = await runSync(cfg, client, log, "manual");
  ok(r.ok, `sync ok (${r.error ?? ""})`);
  ok(fake.state.calls.filter((c) => c.apiId === "kt00001").length === 2, "429 후 재시도");
  let ps = (await store.listPositions("open")).filter((p) => p.symbol === "005930.KS");
  ok(ps.length === 1 && ps[0].qty === 120 && ps[0].stop === 66_000 && ps[0].planId === plan.id && ps[0].brokerMode === "mock", "계획서에서 포지션 생성 (120주, 손절 66,000, 모의 표시)");
  ok((await store.getPlan(plan.id))?.status === "executed", "계획서 → 체결됨");
  ok(ps[0].entryFees === 1260, "수수료: 체결 데이터 기준 1,260원");
  let s = await store.getSettings();
  ok(s.accounts["general-system"].balances.KRW.cash === 100_000_000 - 120 * 70_000 - 1260, "일반-시스템 현금 = D+2 추정예수금");
  ok((await broker.getBrokerState()).savedBalance?.equity === 100_000_000, "모의 전 잔고(1억) 보관");

  console.log(`\n2) 같은 상태로 다시 동기화 → 중복 반영 없음`);
  r = await runSync(cfg, client, log, "intraday");
  ok(r.ok && r.summary.applied === 0, "새로 반영한 체결 0건");
  ps = (await store.listPositions("open")).filter((p) => p.symbol === "005930.KS");
  ok(ps[0].qty === 120, "수량 그대로 120주");

  console.log(`\n3) 나머지 80주 체결, 계획 없는 매수(카카오, 수수료 없음), 앱에 없는 보유(LG에너지솔루션), 토큰 만료 1회, 잔고 2페이지`);
  Object.assign(fake.state, {
    holdings: [
      { code: "005930", name: "삼성전자", qty: 200, avg: 70_050, cur: 70_300 },
      { code: "035720", name: "카카오", qty: 50, avg: 40_000, cur: 40_100 },
      { code: "373220", name: "LG에너지솔루션", qty: 5, avg: 350_000, cur: 351_000 },
    ],
    orders: [
      { ordNo: "101", code: "005930", name: "삼성전자", side: "buy", ordQty: 200, ordPrice: 70_000, cntrQty: 200, cntrPrice: 70_050, fee: 2100, tax: 0, time: "09:31:05" },
      { ordNo: "102", code: "035720", name: "카카오", side: "buy", ordQty: 50, ordPrice: 40_000, cntrQty: 50, cntrPrice: 40_000, time: "10:02:11" },
    ],
    expireTokenOnce: true,
  });
  const tokensBefore = fake.state.tokensIssued;
  r = await runSync(cfg, client, log, "intraday");
  ok(r.ok, `sync ok (${r.error ?? ""})`);
  ok(fake.state.tokensIssued === tokensBefore + 1, "토큰 거부(8005) → 재발급 1회");
  ok(fake.state.calls.some((c) => c.apiId === "kt00018" && c.contYn === "Y"), "잔고 연속조회(cont-yn/next-key)");
  ps = (await store.listPositions("open")).filter((p) => p.symbol === "005930.KS");
  ok(ps.length === 1 && ps[0].qty === 200 && Math.abs(ps[0].entryPrice - 70_050) < 0.01, `같은 주문 추가 체결 → 200주, 평균 70,050 (실제 ${ps[0]?.qty}주 @${ps[0]?.entryPrice})`);
  ok(ps[0].entryFees === 2100, "누적 수수료 2,100원 (차액 840원만 추가)");
  const kakao = (await store.listPositions("open")).find((p) => p.symbol.startsWith("035720"));
  ok(kakao && kakao.planId == null && kakao.stop == null && kakao.qty === 50, "계획 없는 매수 → 손절가 없는 포지션 생성");
  ok(kakao && Math.abs(kakao.entryFees - 50 * 40_000 * 0.00015) < 0.01, "수수료 없는 체결 → 설정값(0.015%)으로 추정 300원");

  const state = await broker.getBrokerState();
  const issues = rules.reconcile(broker.krSnapshotFor(state)!.holdings, await store.listPositions("open"), "mock");
  const kinds = issues.map((i) => `${i.kind}:${i.code}`);
  ok(kinds.includes("unplannedHolding:373220"), "경고: 앱에 없는 보유 (LG에너지솔루션)");
  ok(kinds.includes("noStop:035720") && kinds.includes("noPlan:035720"), "경고: 카카오 손절가 미설정·계획 없음");
  ok(!kinds.some((k) => k.endsWith(":005930")), "삼성전자: 수량 일치, 손절가 있음 → 경고 없음");
  ok(!kinds.some((k) => k.endsWith(":000660")), "수기 입력(실전) 포지션은 모의 대조에서 제외");

  console.log(`\n4) 삼성전자 80주 매도 (수수료·세금 없음 → 추정) → 부분 청산·일지 기록`);
  Object.assign(fake.state, {
    holdings: fake.state.holdings.map((h) => (h.code === "005930" ? { ...h, qty: 120 } : h)),
    orders: [
      ...fake.state.orders,
      { ordNo: "103", code: "005930", name: "삼성전자", side: "sell", ordQty: 80, ordPrice: 72_000, cntrQty: 80, cntrPrice: 72_000, time: "14:10:00" },
    ],
  });
  r = await runSync(cfg, client, log, "close");
  ok(r.ok && r.summary.tradesRecorded === 1, "일지 1건 기록");
  const trades = await store.listTrades("general-system");
  const t = trades[0];
  const expFees = 80 * 72_000 * (0.00015 + 0.002) + (2100 * 80) / 200;
  ok(t && t.qty === 80 && t.exitPrice === 72_000 && Math.abs(t.fees - expFees) < 0.02, `청산 80주 @72,000, 비용 = 매도 추정 + 매수 수수료 배분 (${t?.fees.toFixed(2)} ≈ ${expFees.toFixed(2)})`);
  ok(t && t.exitReason === "" && t.review === "" && t.tags.includes("키움 자동") && t.tags.includes("비용 추정") && t.brokerMode === "mock", "사유·복기는 비움, 태그 키움 자동·비용 추정");
  ok(t && t.realizedR != null && t.planId === plan.id, `R 계산 (초기 손절 기준 ${t?.realizedR?.toFixed(2)}R), 계획서 연결`);
  ps = (await store.listPositions("open")).filter((p) => p.symbol === "005930.KS");
  ok(ps[0].qty === 120, "남은 포지션 120주");

  console.log(`\n5) 주문 초안: 실행 대기 계획서 → 위험 예산·계좌 한도 통과 시에만`);
  const plan2 = { ...plan, id: store.newId(), symbol: "000270.KS", name: "기아", entry: 100_050, maxEntry: 101_000, stop: 95_000, qty: 150, positionId: null, status: "active" as const };
  s = await store.getSettings();
  s.accounts["general-system"].balances.KRW = { equity: 100_000_000, cash: 60_000_000 };
  const budget = {
    index: { market: "kr" as const, symbol: "069500.KS", label: "코스피200", primary: true, budget: { level: 0, label: "정상", exposurePct: 100, riskMult: 1 } as never },
    mode: "enforce" as const,
    limits: { riskPerTradePct: 1, maxOpenRiskPct: 6, maxExposurePct: 100, riskMult: 1, base: { riskPerTradePct: 1, maxOpenRiskPct: 6 } },
    usage: { invested: 20_000_000, openRisk: 500_000, unknownRisk: 0, positions: 2 },
  };
  const d1 = rules.orderDraft({ plan: plan2, settings: s, budget });
  ok(d1.ok && d1.draft.limitPrice === 100_000 && d1.draft.qty === 150, "통과: 지정가 100,050 → 호가단위 내림 100,000원, 150주");
  ok(d1.ok && d1.draft.stop.trigger === 95_000 && d1.draft.stop.limitPrice === 94_500, "손절 예약: 조건가 95,000 / 주문가 5틱 아래 94,500");
  ok(d1.ok && d1.draft.payloads.buy.trde_tp === "0" && d1.draft.payloads.stop.trde_tp === "28", "kt10000 지정가 / 스톱지정가 본문");
  const d2 = rules.orderDraft({ plan: { ...plan2, qty: 300 }, settings: s, budget });
  ok(!d2.ok && d2.reasons.some((x) => x.includes("거래당 위험")), "300주: 거래당 위험 1.5% > 1% → 초안 거부");
  const d3 = rules.orderDraft({ plan: plan2, settings: s, budget: null });
  ok(!d3.ok && d3.reasons.some((x) => x.includes("위험 예산")), "위험 예산 미확인 → 초안 거부");
  const d4 = rules.orderDraft({ plan: plan2, settings: s, budget: { ...budget, usage: { ...budget.usage, unknownRisk: 1 } } });
  ok(!d4.ok, "손절가 없는 보유가 있으면 열린 위험을 확인할 수 없어 거부");

  console.log(`\n6) 주문 API: 기본 비활성`);
  try {
    await new OrderApi(client, cfg, log).place({ side: "buy", code: "000270", qty: 1, price: 100_000, kind: "limit" });
    ok(false, "주문이 거부되어야 함");
  } catch (e) {
    ok(e instanceof OrderDisabledError, "ORDER_EXECUTION_ENABLED=false → 주문 거부, 키움 호출 없음");
  }
  ok(!fake.state.calls.some((c) => c.apiId === "kt10000"), "kt10000 호출 0건");

  if (keep) {
    await fake.close();
    console.log(`\nkept ${dir} (steps 7–8 skipped)`);
    process.exit(failed ? 1 : 0);
  }

  console.log(`\n7) 실전 전환 가드와 모의 데이터 정리`);
  const realCfg = loadConfig(env("real"));
  const realClient = new KiwoomClient(realCfg, log);
  r = await runSync(realCfg, realClient, log, "manual");
  ok(!r.ok && /모의 동기화 데이터/.test(r.error ?? ""), "모의 데이터가 남아 있으면 실전 동기화 거부");
  const clean = await broker.cleanupMock();
  ok(clean.positions === 2 && clean.trades === 1 && clean.plans === 1 && clean.balanceRestored, `정리: 포지션 ${clean.positions}, 일지 ${clean.trades}, 계획서 복구 ${clean.plans}, 잔고 복원`);
  s = await store.getSettings();
  ok(s.accounts["general-system"].balances.KRW.equity === 100_000_000, "일반-시스템 평가금액 1억 복원");
  ok((await store.getPlan(plan.id))?.status === "active", "계획서 다시 실행 대기");
  ok((await store.listPositions("open")).some((p) => p.id === handPos.id), "수기 입력 포지션은 그대로");

  console.log(`\n8) 상태 판정`);
  const runs = await broker.listRuns(20);
  ok(runs.some((x) => x.ok === false) && runs.some((x) => x.ok === true), `실행 기록 ${runs.length}건 (실패 포함)`);
  const st = await broker.getBrokerState();
  const h = rules.syncHealth({ lastOkAt: st.lastOkAt, lastRunAt: st.lastRunAt, lastRunOk: false, heartbeatAt: new Date() }, new Date());
  ok(h.status !== "never", `상태: ${h.status} (${h.reasons.join(" / ") || "정상"})`);

  await fake.close();
  console.log(failed ? `\n${failed} failed` : "\nall passed");
  fs.rmSync(dir, { recursive: true, force: true });
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
