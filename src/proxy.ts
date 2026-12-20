import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, authMode, verifySessionToken } from "@/lib/auth";

// Optimistic redirect to /login for the private pages when APP_PASSWORD is set.
// Pages and server actions re-check access themselves; this is not the only guard.
export async function proxy(request: NextRequest) {
  const m = authMode();
  // Auth off (no APP_PASSWORD) → open. Misconfigured → let the page render its setup notice.
  if (m.mode !== "on") return NextResponse.next();
  const ok = await verifySessionToken(request.cookies.get(SESSION_COOKIE)?.value, m.secret);
  if (ok) return NextResponse.next();
  const url = request.nextUrl.clone();
  url.pathname = "/login";
  url.search = `?next=${encodeURIComponent(request.nextUrl.pathname + request.nextUrl.search)}`;
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/portfolio/:path*", "/plans/:path*", "/journal/:path*", "/settings/:path*"],
};
