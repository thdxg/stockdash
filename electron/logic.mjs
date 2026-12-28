// Pure helpers of the desktop app (no Electron import), checked by scripts/check-desktop.ts.

/**
 * Site address typed by the owner → origin. HTTPS only, except this computer (local dev).
 * @param {unknown} input
 * @returns {string | null}
 */
export function normalizeSiteUrl(input) {
  const raw = String(input ?? "").trim();
  if (!raw) return null;
  const local = /^(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(raw);
  try {
    const u = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(raw) ? raw : `${local ? "http" : "https"}://${raw}`);
    if (u.username || u.password) return null;
    if (u.protocol === "https:") return u.origin;
    return u.protocol === "http:" && ["localhost", "127.0.0.1"].includes(u.hostname) ? u.origin : null;
  } catch {
    return null;
  }
}

/**
 * Where a link opens: in the app (same origin), in the default browser (other web pages), or nowhere.
 * @param {string} url
 * @param {string | null} site
 * @returns {"app" | "browser" | "block"}
 */
export function linkTarget(url, site) {
  try {
    const u = new URL(url);
    if (site && u.origin === site) return "app";
    return u.protocol === "https:" || u.protocol === "http:" ? "browser" : "block";
  } catch {
    return "block";
  }
}

/** @typedef {{ key: string, severity: string, state?: string, title: string, details?: string[], severityKo?: string, firstSeenAt?: string | null, ackedAt?: string | null }} FeedAlert */

/**
 * Alerts this computer has not shown yet. Reads `active`, not `pending`: the phone push marks
 * alerts sent, which must not hide them here. An alert is new again when it reopens or its
 * severity or state changes; 확인 (acked) alerts are never shown. `seen` keeps only active alerts.
 * @param {FeedAlert[]} active
 * @param {Record<string, string>} seen
 * @returns {{ fresh: FeedAlert[], seen: Record<string, string> }}
 */
export function diffAlerts(active, seen) {
  /** @type {Record<string, string>} */
  const next = {};
  const fresh = [];
  for (const a of active) {
    const fp = `${a.firstSeenAt ?? ""}|${a.severity}|${a.state ?? ""}`;
    next[a.key] = fp;
    if (!a.ackedAt && seen[a.key] !== fp) fresh.push(a);
  }
  return { fresh, seen: next };
}

/**
 * Up to three alerts get a notification each; more are combined into one.
 * @param {FeedAlert[]} fresh
 * @returns {{ title: string, body: string }[]}
 */
export function toNotifications(fresh) {
  /** @param {FeedAlert} a */
  const head = (a) => (a.severityKo ? `[${a.severityKo}] ${a.title}` : a.title);
  if (fresh.length <= 3) return fresh.map((a) => ({ title: head(a), body: (a.details ?? []).slice(0, 2).join("\n") }));
  return [{ title: `StockDash 알림 ${fresh.length}건`, body: [...fresh.slice(0, 3).map(head), `외 ${fresh.length - 3}건`].join("\n") }];
}
