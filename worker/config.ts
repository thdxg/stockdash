// Worker configuration: environment variables only. Keys are never read from a
// file in the repository, never logged and never written to the database.
//
// Switching 모의 → 실전 is one line: KIWOOM_MODE=real (with the real app key).

import os from "node:os";
import { BROKER_ASSUMED } from "../src/lib/broker/rules";
import type { BrokerMode } from "../src/lib/portfolio-types";

export type WorkerConfig = {
  mode: BrokerMode;
  appKey: string;
  appSecret: string;
  /** Account number as registered with the app key (used for display, masked, and as a sanity check). */
  account: string;
  baseUrl: string;
  intervalMin: number;
  /** Minimum spacing between Kiwoom requests (가정값; Kiwoom answers 429 / code 1700 when exceeded). */
  minIntervalMs: number;
  maxRetries: number;
  requestTimeoutMs: number;
  /** Order API calls are compiled in but refused unless this is exactly "true". Off in this stage. */
  orderExecutionEnabled: boolean;
  host: string;
  logLevel: "debug" | "info" | "warn" | "error";
};

export const KIWOOM_HOSTS: Record<BrokerMode, string> = {
  real: "https://api.kiwoom.com",
  // 모의투자: KRX only (Kiwoom's guide).
  mock: "https://mockapi.kiwoom.com",
};

export class ConfigError extends Error {}

export function maskAccount(a: string): string {
  const d = a.replace(/\D/g, "");
  if (d.length <= 4) return "****";
  return `${"*".repeat(Math.max(0, d.length - 4))}${d.slice(-4)}`;
}

export function loadConfig(env = process.env, opts: { requireDb?: boolean } = {}): WorkerConfig {
  const missing: string[] = [];
  const req = (k: string) => {
    const v = env[k]?.trim();
    if (!v) missing.push(k);
    return v ?? "";
  };
  const modeRaw = (env.KIWOOM_MODE ?? "mock").trim().toLowerCase();
  if (modeRaw !== "mock" && modeRaw !== "real") throw new ConfigError(`KIWOOM_MODE는 mock 또는 real이어야 합니다 (현재: ${modeRaw}).`);
  const mode = modeRaw as BrokerMode;
  const appKey = req("KIWOOM_APP_KEY");
  const appSecret = req("KIWOOM_APP_SECRET");
  const account = req("KIWOOM_ACCOUNT");
  if (opts.requireDb !== false && !env.DATABASE_URL && !env.PGLITE_DIR) missing.push("DATABASE_URL");
  if (missing.length) throw new ConfigError(`환경변수가 없습니다: ${missing.join(", ")}`);
  const int = (k: string, fb: number, min: number) => {
    const n = Number(env[k]);
    return Number.isFinite(n) && n >= min ? Math.floor(n) : fb;
  };
  const orderFlag = (env.ORDER_EXECUTION_ENABLED ?? "false").trim().toLowerCase();
  // KIWOOM_BASE_URL exists only for the local fake server (worker/dev); it must not point a real key elsewhere.
  const override = env.KIWOOM_BASE_URL?.trim();
  if (override && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(override))
    throw new ConfigError("KIWOOM_BASE_URL은 로컬 테스트 서버(http://127.0.0.1:PORT)만 허용합니다.");
  return {
    mode,
    appKey,
    appSecret,
    account,
    baseUrl: override || KIWOOM_HOSTS[mode],
    intervalMin: int("SYNC_INTERVAL_MIN", BROKER_ASSUMED.intervalMin, 1),
    minIntervalMs: int("KIWOOM_MIN_INTERVAL_MS", 250, 50),
    maxRetries: int("KIWOOM_MAX_RETRIES", 3, 0),
    requestTimeoutMs: int("KIWOOM_TIMEOUT_MS", 15_000, 1000),
    orderExecutionEnabled: orderFlag === "true",
    host: env.WORKER_NAME?.trim() || os.hostname(),
    logLevel: (["debug", "info", "warn", "error"].includes(env.LOG_LEVEL ?? "") ? env.LOG_LEVEL : "info") as WorkerConfig["logLevel"],
  };
}
