// Optional single-owner auth.
//
// - APP_PASSWORD unset  → auth is OFF: private pages and actions are open to
//   anyone who has the URL (the owner chose this; README warns about it).
// - APP_PASSWORD set    → login required. The session is an HMAC-SHA256-signed,
//   httpOnly cookie (`<expiry>.<signature>`) keyed by AUTH_SECRET. Uses Web
//   Crypto only, so the same verify code runs in proxy.ts and on the server.
//   In production AUTH_SECRET is required; in local dev a fixed fallback is used.
//
// The core helpers here do not import next/headers so proxy.ts can import them.
// Cookie-reading helpers live in portfolio-session.ts.

export const SESSION_COOKIE = "sd_session";
export const SESSION_MAX_AGE = 60 * 60 * 24 * 30; // 30 days

export type AuthMode =
  | { mode: "off" }
  | { mode: "on"; secret: string }
  | { mode: "misconfigured"; message: string };

export function authMode(): AuthMode {
  const password = process.env.APP_PASSWORD;
  if (!password) return { mode: "off" };
  const secret = process.env.AUTH_SECRET;
  if (secret) return { mode: "on", secret };
  if (process.env.NODE_ENV !== "production" && !process.env.VERCEL) {
    return { mode: "on", secret: "stockdash-dev-only-secret" };
  }
  return {
    mode: "misconfigured",
    message: "APP_PASSWORD가 설정되어 있지만 AUTH_SECRET이 없습니다. 세션 서명용 AUTH_SECRET(임의의 긴 문자열)을 추가하세요.",
  };
}

const enc = new TextEncoder();

function b64url(buf: ArrayBuffer): string {
  let s = "";
  for (const b of new Uint8Array(buf)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64url(s: string): Uint8Array<ArrayBuffer> | null {
  try {
    const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

async function hmacKey(secret: string) {
  return crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

const payload = (exp: number) => `stockdash-owner.${exp}`;

export async function createSessionToken(secret: string, now = Date.now()): Promise<string> {
  const exp = Math.floor(now / 1000) + SESSION_MAX_AGE;
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(secret), enc.encode(payload(exp)));
  return `${exp}.${b64url(sig)}`;
}

/** Constant-time signature check plus expiry. */
export async function verifySessionToken(token: string | undefined | null, secret: string, now = Date.now()): Promise<boolean> {
  if (!token) return false;
  const [expStr, sig] = token.split(".");
  const exp = Number(expStr);
  if (!Number.isInteger(exp) || !sig || exp * 1000 < now) return false;
  const bytes = fromB64url(sig);
  if (!bytes) return false;
  return crypto.subtle.verify("HMAC", await hmacKey(secret), bytes, enc.encode(payload(exp)));
}

/** Compares the typed password with APP_PASSWORD via HMAC digests (constant time). */
export async function checkPassword(input: string, secret: string): Promise<boolean> {
  const expected = process.env.APP_PASSWORD ?? "";
  if (!expected) return false;
  const key = await hmacKey(secret);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(expected));
  return crypto.subtle.verify("HMAC", key, sig, enc.encode(input));
}

/** Only same-site relative paths are allowed as a post-login destination. */
export function safeNext(next: unknown): string {
  return typeof next === "string" && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/login") ? next : "/";
}

export const PRIVATE_PREFIXES = ["/portfolio", "/plans", "/journal", "/settings", "/irp", "/exposure", "/gate", "/alerts"];
