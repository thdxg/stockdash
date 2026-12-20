// Shared helpers for server actions on personal data. Every action calls
// `guarded`, which checks access itself (proxy.ts is not the only guard) and
// turns errors into an ActionResult the client form can show.

import { AccessError, requireAccess } from "./portfolio-session";
import { DbNotConfiguredError } from "./db/client";
import type { ActionResult } from "./portfolio-types";

export class InvalidInput extends Error {}

export async function guarded<T>(fn: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    await requireAccess();
    const data = await fn();
    return { ok: true, data } as ActionResult<T>;
  } catch (e) {
    if (e instanceof AccessError) return { ok: false, error: e.message, code: e.code };
    if (e instanceof DbNotConfiguredError) return { ok: false, error: e.message, code: "not-configured" };
    if (e instanceof InvalidInput) return { ok: false, error: e.message, code: "invalid" };
    console.error("[action]", e);
    return { ok: false, error: e instanceof Error ? e.message : "저장하지 못했습니다.", code: "db" };
  }
}

export const text = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

export function optNum(f: FormData, k: string): number | null {
  const raw = text(f, k).replace(/,/g, "");
  if (raw === "") return null;
  const n = Number(raw);
  if (!Number.isFinite(n)) throw new InvalidInput(`${k}: 숫자가 아닙니다.`);
  return n;
}

export function reqNum(f: FormData, k: string, label: string): number {
  const n = optNum(f, k);
  if (n == null) throw new InvalidInput(`${label}을(를) 입력하세요.`);
  return n;
}

export const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);
