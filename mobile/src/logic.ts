// Pure helpers of the mobile app (no React Native import), checked by scripts/check-mobile.ts.

/** Site address typed by the owner → https origin, or null. */
export function normalizeSiteUrl(input: string | null | undefined): string | null {
  const raw = (input ?? "").trim();
  if (!raw) return null;
  try {
    const u = new URL(/^[a-z][a-z\d+.-]*:/i.test(raw) && !/^[^/:]+:\d+/.test(raw) ? raw : `https://${raw}`);
    return u.protocol === "https:" && u.hostname && !u.username && !u.password ? u.origin : null;
  } catch {
    return null;
  }
}

/** Where a link opens: in the app (same origin), in the phone's browser (other web pages), or nowhere. */
export function linkTarget(url: string, site: string): "app" | "browser" | "block" {
  try {
    const u = new URL(url);
    if (u.origin === site) return "app";
    return u.protocol === "https:" || u.protocol === "http:" ? "browser" : "block";
  } catch {
    return "block";
  }
}

export type FeedAlert = {
  key: string;
  severity: string;
  severityKo?: string;
  state?: string;
  title: string;
  details?: string[];
  firstSeenAt?: string | null;
  ackedAt?: string | null;
};
export type Seen = Record<string, string>;

/**
 * Alerts this phone has not shown yet. Reads `active`, not `pending`: the Claude push marks
 * alerts sent, which must not hide them here. An alert is new again when it reopens or its
 * severity or state changes; 확인 (acked) alerts are never shown. `seen` keeps only active alerts.
 */
export function diffAlerts(active: FeedAlert[], seen: Seen): { fresh: FeedAlert[]; seen: Seen } {
  const next: Seen = {};
  const fresh: FeedAlert[] = [];
  for (const a of active) {
    const fp = `${a.firstSeenAt ?? ""}|${a.severity}|${a.state ?? ""}`;
    next[a.key] = fp;
    if (!a.ackedAt && seen[a.key] !== fp) fresh.push(a);
  }
  return { fresh, seen: next };
}

/** Up to three alerts get a notification each; more are combined into one. */
export function toNotifications(fresh: FeedAlert[]): { title: string; body: string }[] {
  const head = (a: FeedAlert) => (a.severityKo ? `[${a.severityKo}] ${a.title}` : a.title);
  if (fresh.length <= 3) return fresh.map((a) => ({ title: head(a), body: (a.details ?? []).slice(0, 2).join("\n") }));
  return [{ title: `StockDash 알림 ${fresh.length}건`, body: [...fresh.slice(0, 3).map(head), `외 ${fresh.length - 3}건`].join("\n") }];
}

/** True when version `a` (x.y.z) is newer than `b`. Anything that is not x.y.z is never newer. */
export function isNewer(a: string, b: string): boolean {
  const parse = (v: string) => /^(\d+)\.(\d+)\.(\d+)$/.exec(v)?.slice(1).map(Number);
  const x = parse(a);
  const y = parse(b);
  if (!x || !y) return false;
  const i = x.findIndex((n, k) => n !== y[k]);
  return i >= 0 && x[i] > y[i];
}
