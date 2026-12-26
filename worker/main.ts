// StockDash Kiwoom sync worker. Runs on the server whose fixed IP is registered
// with Kiwoom; the web app (Vercel) never holds Kiwoom keys.
//
//   npm run worker            # run: loop forever (장중 N분 간격 + 장 마감 후 + 화면의 '지금 동기화')
//   npm run worker -- once    # one sync now, then exit
//   npm run worker -- flows   # 강한종목 candidates' foreign 5-day net buying once, then exit
//   npm run worker -- check   # token + read-only TRs, prints the response field names; writes nothing
//
// Environment: KIWOOM_APP_KEY, KIWOOM_APP_SECRET, KIWOOM_ACCOUNT, KIWOOM_MODE=mock|real,
// DATABASE_URL, optional SYNC_INTERVAL_MIN, ORDER_EXECUTION_ENABLED (default false). See worker/README.md.

import { BROKER_ASSUMED, BROKER_ASSUMPTIONS_VERSION, dueSync, kst } from "../src/lib/broker/rules";
import { lastClosedSession } from "../src/lib/calendar";
import { getBrokerState, lastRunOfKind, workerHeartbeat } from "../src/lib/broker/store";
import { BROKER_MODE_LABEL } from "../src/lib/portfolio-types";
import { ConfigError, loadConfig, maskAccount } from "./config";
import { KiwoomClient } from "./kiwoom/client";
import { recentSessions, runFlows, type FlowsState } from "./flows";
import { fetchBalance, fetchDeposit, fetchForeignNet, fetchTodayFills, shapeOf } from "./kiwoom/tr";
import { createLogger } from "./log";
import { runSync } from "./sync";

const LOOP_MS = 30_000;
const HEARTBEAT_MS = 60_000;

async function main() {
  const cmd = process.argv[2] ?? "run";
  let cfg;
  try {
    cfg = loadConfig(process.env, { requireDb: cmd !== "check" });
  } catch (e) {
    if (e instanceof ConfigError) {
      console.error(`[설정 오류] ${e.message}`);
      process.exit(2);
    }
    throw e;
  }
  const log = createLogger(cfg.logLevel, { mode: cfg.mode });
  const client = new KiwoomClient(cfg, log);
  log.info("worker start", {
    cmd,
    mode: `${cfg.mode} (${BROKER_MODE_LABEL[cfg.mode]})`,
    account: maskAccount(cfg.account),
    baseUrl: cfg.baseUrl,
    worker: cfg.host,
    intervalMin: cfg.intervalMin,
    orderExecutionEnabled: cfg.orderExecutionEnabled,
    version: BROKER_ASSUMPTIONS_VERSION,
  });
  if (cfg.orderExecutionEnabled) log.warn("ORDER_EXECUTION_ENABLED=true: 주문 API가 활성화되어 있습니다. 이번 단계의 동기화는 주문을 보내지 않습니다.");

  if (cmd === "check") {
    try {
      await client.ensureToken();
      const dep = await fetchDeposit(client);
      const bal = await fetchBalance(client);
      const fills = await fetchTodayFills(client, kst(new Date()).ymd);
      // Public market data (삼성전자): compare with 네이버 증권 > 투자자별 매매동향.
      const sessions = recentSessions(lastClosedSession("kr", new Date(), 180));
      const foreign = await fetchForeignNet(client, "005930", sessions).catch((e) => ({ net: null, note: String((e as Error).message ?? e), raw: {} }));
      console.log(JSON.stringify({
        ok: true,
        mode: cfg.mode,
        account: maskAccount(cfg.account),
        deposit: { deposit: dep.deposit, d2: dep.d2, orderable: dep.orderable },
        equity: bal.totals.equity,
        holdings: bal.holdings.map((h) => ({ code: h.code, name: h.name, qty: h.qty, avg: h.avgPrice })),
        fills: fills.fills.map((f) => ({ orderNo: f.orderNo, code: f.code, side: f.side, filledQty: f.filledQty, avgPrice: f.avgPrice, fee: f.fee, tax: f.tax })),
        foreign5d: { code: "005930", sessions, net: foreign.net, note: foreign.note },
        // Compare these with the official guide (tr.ts lists the fields the parser reads).
        fields: { kt00001: shapeOf(dep.raw), kt00018: shapeOf(bal.raw[0]), ka10076: shapeOf(fills.raw[0]), ka10059: shapeOf(foreign.raw) },
        calls: client.calls,
      }, null, 2));
    } catch (e) {
      console.error(`[check 실패] ${(e as Error).message}`);
      process.exitCode = 1;
    } finally {
      await client.revoke();
    }
    return;
  }

  const beat = () =>
    workerHeartbeat({ mode: cfg.mode, accountMasked: maskAccount(cfg.account), host: cfg.host, intervalMin: cfg.intervalMin, orderExecutionEnabled: cfg.orderExecutionEnabled }).catch((e) =>
      log.error("heartbeat failed", { error: String(e) }),
    );
  await beat();

  if (cmd === "once") {
    const r = await runSync(cfg, client, log, "manual");
    await client.revoke();
    process.exitCode = r.ok ? 0 : 1;
    return;
  }

  if (cmd === "flows") {
    const r = await runFlows(client, log, { tradeDate: null, runs: 0, lastRunAt: null }, `kiwoom:${cfg.mode}`, { force: true });
    await client.revoke();
    process.exitCode = r && !r.ok ? 1 : 0;
    return;
  }

  let stopping = false;
  const stop = (sig: string) => {
    log.info("worker stopping", { signal: sig });
    stopping = true;
  };
  process.on("SIGTERM", () => stop("SIGTERM"));
  process.on("SIGINT", () => stop("SIGINT"));

  let lastBeat = Date.now();
  const flows: FlowsState = { tradeDate: null, runs: 0, lastRunAt: null };
  while (!stopping) {
    try {
      if (Date.now() - lastBeat >= HEARTBEAT_MS) {
        await beat();
        lastBeat = Date.now();
      }
      const [state, lastCloseAt] = await Promise.all([getBrokerState(), lastRunOfKind("close")]);
      const kind = dueSync(new Date(), { lastRunAt: state.lastRunAt, lastCloseAt, requestedAt: state.syncRequestedAt }, cfg.intervalMin, BROKER_ASSUMED);
      if (kind) {
        await runSync(cfg, client, log, kind);
        await beat();
        lastBeat = Date.now();
      }
      // After the account sync, so a slow or failing lookup never delays it.
      await runFlows(client, log, flows, `kiwoom:${cfg.mode}`, { stopping: () => stopping });
    } catch (e) {
      log.error("loop error", { error: String((e as Error).message ?? e) });
    }
    for (let waited = 0; waited < LOOP_MS && !stopping; waited += 1000) await new Promise((r) => setTimeout(r, 1000));
  }
  await client.revoke();
  log.info("worker stopped");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
