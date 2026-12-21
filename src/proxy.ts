import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, authMode, verifySessionToken } from "@/lib/auth";

// When APP_PASSWORD is set, the whole site requires login (market pages included).
// Private pages and server actions also re-check access themselves; this is not the only guard.
export async function proxy(request: NextRequest) {
  const m = authMode();
  // Auth off (no APP_PASSWORD) → open.
  if (m.mode === "off") return NextResponse.next();
  // Logged in → through. Misconfigured (password without AUTH_SECRET) → never open; /login shows the fix.
  if (m.mode === "on" && (await verifySessionToken(request.cookies.get(SESSION_COOKIE)?.value, m.secret))) {
    return NextResponse.next();
  }
  // Server actions and other non-GET requests get a plain 401 instead of a redirect.
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new NextResponse("Unauthorized", { status: 401 });
  }
  const url = request.nextUrl.clone();
  url.pathname = "/login";
  url.search = `?next=${encodeURIComponent(request.nextUrl.pathname + request.nextUrl.search)}`;
  return NextResponse.redirect(url);
}

export const config = {
  // Everything except the login page, cron jobs (they check CRON_SECRET themselves),
  // the alerts feed (it checks the read-only ALERTS_TOKEN itself), Next internals and static files.
  matcher: ["/((?!login|api/cron/|api/alerts$|_next/static|_next/image|favicon\\.ico|manifest\\.webmanifest|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};
