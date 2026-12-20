"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SESSION_COOKIE, SESSION_MAX_AGE, authMode, checkPassword, createSessionToken, safeNext } from "@/lib/auth";

export async function loginAction(_prev: unknown, f: FormData): Promise<{ error: string } | null> {
  const m = authMode();
  if (m.mode === "off") redirect(safeNext(f.get("next")));
  if (m.mode === "misconfigured") return { error: m.message };
  const ok = await checkPassword(String(f.get("password") ?? ""), m.secret);
  if (!ok) {
    await new Promise((r) => setTimeout(r, 600)); // slow down guessing
    return { error: "비밀번호가 올바르지 않습니다." };
  }
  (await cookies()).set(SESSION_COOKIE, await createSessionToken(m.secret), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_MAX_AGE,
  });
  redirect(safeNext(f.get("next")));
}

export async function logoutAction() {
  (await cookies()).delete(SESSION_COOKIE);
  redirect("/login");
}
