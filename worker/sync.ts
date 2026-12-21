// One sync run: token → 예수금 → 잔고 → 당일 체결 → DB (balance, positions, journal).
// Each step is timed and recorded in broker_runs; a failed step fails the run,
// keeps what earlier steps stored, and is shown on /broker.

import {
  type ApplySummary,
  type RunStep,
  applyFills,
  finishRun,
  mockArtifacts,
  saveSnapshot,
  startRun,
} from "../src/lib/broker/store";
import { type BrokerSnapshot, type SyncKind, kst } from "../src/lib/broker/rules";
import type { WorkerConfig } from "./config";
import type { KiwoomClient } from "./kiwoom/client";
import { fetchBalance, fetchDeposit, fetchTodayFills } from "./kiwoom/tr";
import type { Logger } from "./log";

const won = (n: number | null | undefined) => (n == null ? "미확인" : `${Math.round(n).toLocaleString("ko-KR")}원`);

export type SyncResult = { ok: boolean; runId: string; error: string | null; steps: RunStep[]; summary: Record<string, unknown> };

const US_STATUS = (cfg: WorkerConfig): BrokerSnapshot["us"] => ({
  status: "unsupported",
  message:
    cfg.mode === "mock"
      ? "모의투자는 KRX만 지원합니다. 미국 잔고·체결은 동기화하지 않습니다."
      : "키움 REST의 해외주식 잔고·체결 TR을 확인하지 못해 동기화하지 않습니다 (설정의 USD 잔고는 수기 입력값 유지).",
});

export async function runSync(cfg: WorkerConfig, client: KiwoomClient, log: Logger, kind: SyncKind, now = new Date()): Promise<SyncResult> {
  const runId = await startRun(cfg.mode, kind);
  const steps: RunStep[] = [];
  const summary: Record<string, unknown> = { kind, mode: cfg.mode };
  const step = async <T>(name: string, fn: () => Promise<T>, detail?: (r: T) => string): Promise<T> => {
    const t0 = Date.now();
    try {
      const r = await fn();
      steps.push({ step: name, ok: true, ms: Date.now() - t0, detail: detail?.(r) });
      return r;
    } catch (e) {
      steps.push({ step: name, ok: false, ms: Date.now() - t0, error: (e as Error).message ?? String(e) });
      throw e;
    }
  };

  try {
    if (cfg.mode === "real") {
      // Never mix mock fills into real positions: the owner clears them on /broker first.
      await step("모의 데이터 확인", async () => {
        const m = await mockArtifacts();
        if (m.orders + m.positions + m.trades > 0)
          throw new Error(`모의 동기화 데이터가 남아 있습니다 (주문 ${m.orders}, 포지션 ${m.positions}, 일지 ${m.trades}). /broker에서 '모의 데이터 정리' 후 실전 동기화를 시작하세요.`);
        return m;
      });
    }
    await step("토큰", () => client.ensureToken(), () => `만료 ${client.tokenExpiresAt?.toISOString() ?? "?"}`);
    const dep = await step("예수금 (kt00001)", () => fetchDeposit(client), (d) => `예수금 ${won(d.deposit)}, D+2 ${won(d.d2)}`);
    const bal = await step("잔고 (kt00018)", () => fetchBalance(client), (b) => `보유 ${b.holdings.length}종목, 추정예탁자산 ${won(b.totals.equity)}`);
    const tradeDate = kst(now).ymd;
    const fills = await step("당일 체결 (ka10076)", () => fetchTodayFills(client, tradeDate), (f) => `체결 주문 ${f.fills.length}건`);

    const snapshot: BrokerSnapshot = {
      mode: cfg.mode,
      kr: { asOf: now.toISOString(), cash: { deposit: dep.deposit, d2: dep.d2, orderable: dep.orderable }, ...bal.totals, holdings: bal.holdings },
      us: US_STATUS(cfg),
    };
    const saved = await step("잔고 반영 (일반-시스템 KRW)", () => saveSnapshot(snapshot), (s) =>
      s.balanceApplied ? `평가금액 ${won(s.equity)}, 현금 ${won(s.cash)}` : "예수금·평가금액 미확인: 설정 잔고 유지",
    );
    const applied: ApplySummary = await step("체결 반영 (포지션·일지)", () => applyFills(cfg.mode, fills.fills), (a) =>
      `신규 반영 ${a.applied}건: 포지션 생성 ${a.positionsCreated}, 추가 ${a.positionsAdded}, 계획 체결 ${a.plansExecuted}, 일지 ${a.tradesRecorded}, 비용 추정 ${a.feeEstimated}`,
    );
    Object.assign(summary, {
      tradeDate,
      holdings: bal.holdings.length,
      equity: saved.equity,
      cash: saved.cash,
      fills: fills.fills.length,
      ...applied,
      calls: client.calls,
      us: snapshot.us.status,
    });
    await finishRun(runId, { ok: true, steps, summary, kind });
    log.info("sync ok", { runId, kind, applied: applied.applied, notes: applied.notes.length });
    return { ok: true, runId, error: null, steps, summary };
  } catch (e) {
    const error = (e as Error).message ?? String(e);
    summary.calls = client.calls;
    await finishRun(runId, { ok: false, error, steps, summary, kind }).catch((x) => log.error("could not record the failed run", { error: String(x) }));
    log.error("sync failed", { runId, kind, error });
    return { ok: false, runId, error, steps, summary };
  }
}
