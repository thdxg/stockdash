// Kiwoom REST client: token lifecycle, request pacing, retries and continuation
// paging. Transport only — what each TR means lives in tr.ts.
//
// Kiwoom conventions (REST guide, openapi.kiwoom.com):
// - POST /oauth2/token  {grant_type: "client_credentials", appkey, secretkey}
//   → {token, token_type: "bearer", expires_dt: "YYYYMMDDHHMMSS" (KST), return_code: 0, return_msg}
// - POST /oauth2/revoke {appkey, secretkey, token}
// - Every TR is a POST with headers `api-id`, `authorization: Bearer …`,
//   `content-type: application/json;charset=UTF-8`, and for the next page
//   `cont-yn: Y` + `next-key` echoed from the previous response headers.
// - Body `return_code` 0 = success; non-zero carries the reason in `return_msg`.
// - Too many requests: HTTP 429 or a return_msg with code 1700 (허용된 요청 개수를 초과).
// - Invalid/expired token: return_msg with code 8005 (토큰이 유효하지 않습니다): re-issue once.

import type { WorkerConfig } from "../config";
import { type Logger, redact } from "../log";

export class KiwoomError extends Error {
  constructor(
    message: string,
    public readonly apiId: string,
    public readonly status: number | null,
    public readonly returnCode: number | null,
    public readonly retryable: boolean,
  ) {
    super(message);
  }
}

type Token = { value: string; expiresAt: Date };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** "20261221153000" (KST) → Date. */
export function parseExpires(s: unknown): Date | null {
  const m = String(s ?? "").match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/);
  if (!m) return null;
  const [, y, mo, d, h, mi, se] = m.map(Number);
  return new Date(Date.UTC(y, mo - 1, d, h, mi, se) - 9 * 3600_000);
}

const isRateLimit = (msg: string) => /1700|허용된 요청 개수|초과/.test(msg);
const isTokenInvalid = (msg: string) => /8005|토큰이 유효하지|token/i.test(msg);

export type CallResult<T> = { body: T; contYn: boolean; nextKey: string };

export class KiwoomClient {
  private token: Token | null = null;
  private tokenPromise: Promise<Token> | null = null;
  private lastCallAt = 0;
  private queue: Promise<unknown> = Promise.resolve();
  /** Requests made by this client (for the run summary). */
  public calls = 0;

  constructor(
    private readonly cfg: WorkerConfig,
    private readonly log: Logger,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    redact(cfg.appKey);
    redact(cfg.appSecret);
  }

  get tokenExpiresAt(): Date | null {
    return this.token?.expiresAt ?? null;
  }

  /** A valid token, re-issued 10 minutes before it expires (or when forced). */
  async ensureToken(force = false): Promise<string> {
    const fresh = this.token && this.token.expiresAt.getTime() - Date.now() > 10 * 60_000;
    if (fresh && !force) return this.token!.value;
    if (!this.tokenPromise) {
      this.tokenPromise = this.issueToken().finally(() => (this.tokenPromise = null));
    }
    this.token = await this.tokenPromise;
    return this.token.value;
  }

  private async issueToken(): Promise<Token> {
    const body = await this.raw("au10001", "/oauth2/token", { grant_type: "client_credentials", appkey: this.cfg.appKey, secretkey: this.cfg.appSecret }, null);
    const b = body.body as { token?: string; expires_dt?: string; return_code?: number; return_msg?: string };
    if (!b.token) throw new KiwoomError(`토큰 발급 실패: ${b.return_msg ?? "응답에 token 없음"}`, "au10001", null, b.return_code ?? null, false);
    redact(b.token);
    const expiresAt = parseExpires(b.expires_dt) ?? new Date(Date.now() + 6 * 3600_000);
    this.log.info("kiwoom token issued", { expiresAt: expiresAt.toISOString(), mode: this.cfg.mode });
    return { value: b.token, expiresAt };
  }

  async revoke(): Promise<void> {
    if (!this.token) return;
    try {
      await this.raw("au10002", "/oauth2/revoke", { appkey: this.cfg.appKey, secretkey: this.cfg.appSecret, token: this.token.value }, null);
      this.log.info("kiwoom token revoked");
    } catch (e) {
      this.log.warn("kiwoom token revoke failed", { error: String(e) });
    } finally {
      this.token = null;
    }
  }

  /** One TR call with pacing, retries and one token refresh. */
  async call<T = Record<string, unknown>>(
    apiId: string,
    path: string,
    body: Record<string, unknown>,
    page?: { contYn: boolean; nextKey: string },
    opts: { retry?: boolean } = {},
  ): Promise<CallResult<T>> {
    let refreshed = false;
    for (let attempt = 0; ; attempt++) {
      const token = await this.ensureToken();
      try {
        return (await this.raw(apiId, path, body, token, page)) as CallResult<T>;
      } catch (e) {
        const err = e instanceof KiwoomError ? e : new KiwoomError(String(e), apiId, null, null, true);
        if (!refreshed && isTokenInvalid(err.message) && err.returnCode !== 0) {
          refreshed = true;
          this.log.warn("kiwoom token rejected, re-issuing", { apiId });
          await this.ensureToken(true);
          continue;
        }
        if (!err.retryable || opts.retry === false || attempt >= this.cfg.maxRetries) throw err;
        const wait = Math.min(30_000, 1000 * 2 ** attempt) + Math.floor(Math.random() * 250);
        this.log.warn("kiwoom call retry", { apiId, attempt: attempt + 1, waitMs: wait, error: err.message });
        await sleep(wait);
      }
    }
  }

  /** Follows cont-yn / next-key until the last page (bounded). Returns every page's body. */
  async callAll<T = Record<string, unknown>>(apiId: string, path: string, body: Record<string, unknown>, maxPages = 20): Promise<T[]> {
    const out: T[] = [];
    let page: { contYn: boolean; nextKey: string } | undefined;
    for (let i = 0; i < maxPages; i++) {
      const r = await this.call<T>(apiId, path, body, page);
      out.push(r.body);
      if (!r.contYn || !r.nextKey) return out;
      page = { contYn: true, nextKey: r.nextKey };
    }
    this.log.warn("kiwoom paging stopped at the page limit", { apiId, maxPages });
    return out;
  }

  /** Serialized: one request at a time, at least minIntervalMs apart. */
  private raw(apiId: string, path: string, body: Record<string, unknown>, token: string | null, page?: { contYn: boolean; nextKey: string }): Promise<CallResult<unknown>> {
    const run = async () => {
      const wait = this.lastCallAt + this.cfg.minIntervalMs - Date.now();
      if (wait > 0) await sleep(wait);
      this.lastCallAt = Date.now();
      this.calls++;
      const headers: Record<string, string> = { "content-type": "application/json;charset=UTF-8", "api-id": apiId };
      if (token) headers.authorization = `Bearer ${token}`;
      if (page?.contYn) {
        headers["cont-yn"] = "Y";
        headers["next-key"] = page.nextKey;
      }
      const t0 = Date.now();
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), this.cfg.requestTimeoutMs);
      let res: Response;
      try {
        res = await this.fetchImpl(this.cfg.baseUrl + path, { method: "POST", headers, body: JSON.stringify(body), signal: ctrl.signal });
      } catch (e) {
        throw new KiwoomError(`네트워크 오류: ${(e as Error).name === "AbortError" ? "시간 초과" : String((e as Error).message ?? e)}`, apiId, null, null, true);
      } finally {
        clearTimeout(timer);
      }
      const text = await res.text();
      let parsed: Record<string, unknown> = {};
      try {
        parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
      } catch {
        parsed = { return_msg: text.slice(0, 200) };
      }
      const rc = parsed.return_code == null ? null : Number(parsed.return_code);
      const msg = String(parsed.return_msg ?? "");
      this.log.debug("kiwoom call", { apiId, status: res.status, ms: Date.now() - t0, returnCode: rc, cont: res.headers.get("cont-yn") ?? "N" });
      if (res.status === 429 || (isRateLimit(msg) && rc !== 0))
        throw new KiwoomError(`호출 제한 초과: ${msg || res.status}`, apiId, res.status, rc, true);
      if (res.status >= 500) throw new KiwoomError(`서버 오류 ${res.status}: ${msg}`, apiId, res.status, rc, true);
      if (!res.ok) throw new KiwoomError(`HTTP ${res.status}: ${msg}`, apiId, res.status, rc, false);
      if (rc != null && rc !== 0) throw new KiwoomError(`${apiId} 실패 (return_code ${rc}): ${msg}`, apiId, res.status, rc, false);
      return { body: parsed, contYn: (res.headers.get("cont-yn") ?? "N").toUpperCase() === "Y", nextKey: res.headers.get("next-key") ?? "" };
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => undefined);
    return p;
  }
}
