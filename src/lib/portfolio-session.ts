// Server-side access checks for personal data. Every server action and private
// page calls `requireAccess()` / `getAccess()` itself: proxy.ts is only an
// optimistic redirect and is never the sole guard.

import { cookies } from "next/headers";
import { connection } from "next/server";
import { SESSION_COOKIE, authMode, verifySessionToken } from "./auth";
import { dbStatus } from "./db/client";

export type Access =
  | { ok: true; authEnabled: boolean }
  | { ok: false; reason: "unauthorized"; authEnabled: true }
  | { ok: false; reason: "auth-misconfigured"; message: string; authEnabled: true }
  | { ok: false; reason: "db-not-configured"; message: string; authEnabled: boolean };

export async function isLoggedIn(): Promise<boolean> {
  const m = authMode();
  if (m.mode !== "on") return false;
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  // The expiry check reads Date.now(). With partialPrefetching, cookies() alone
  // does not mark the render request-time, so /login failed with "unstable value
  // Date.now() while prerendering"; connection() does.
  await connection();
  return verifySessionToken(token, m.secret);
}

/** Can the current request read/write personal data? (auth, then DB) */
export async function getAccess(): Promise<Access> {
  // Personal data is always request-time: never prerendered or cached, even with auth off.
  await connection();
  const m = authMode();
  if (m.mode === "misconfigured") return { ok: false, reason: "auth-misconfigured", message: m.message, authEnabled: true };
  if (m.mode === "on" && !(await isLoggedIn())) return { ok: false, reason: "unauthorized", authEnabled: true };
  const db = dbStatus();
  if (!db.ok) return { ok: false, reason: "db-not-configured", message: db.message, authEnabled: m.mode === "on" };
  return { ok: true, authEnabled: m.mode === "on" };
}

export class AccessError extends Error {
  constructor(
    public code: "unauthorized" | "not-configured",
    message: string,
  ) {
    super(message);
  }
}

/** Throws AccessError unless the request may touch personal data. */
export async function requireAccess(): Promise<void> {
  const a = await getAccess();
  if (a.ok) return;
  if (a.reason === "unauthorized") throw new AccessError("unauthorized", "로그인이 필요합니다.");
  throw new AccessError("not-configured", a.message);
}
