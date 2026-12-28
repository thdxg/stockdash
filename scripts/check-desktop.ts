// Checks for the desktop app's pure rules (electron/logic.mjs): site address, link routing,
// which alerts are new on this computer. Run: npx tsx scripts/check-desktop.ts
import assert from "node:assert/strict";
import { diffAlerts, linkTarget, normalizeSiteUrl, toNotifications } from "../electron/logic.mjs";

// Site address: HTTPS only, except this computer.
assert.equal(normalizeSiteUrl(" example.vercel.app/portfolio "), "https://example.vercel.app");
assert.equal(normalizeSiteUrl("https://example.com/"), "https://example.com");
assert.equal(normalizeSiteUrl("localhost:3000"), "http://localhost:3000");
for (const bad of ["", null, "http://example.com", "file:///etc/passwd", "javascript:alert(1)", "https://u:p@example.com", "http://localhost.evil.com"])
  assert.equal(normalizeSiteUrl(bad), null, String(bad));

// Links: only the exact origin stays in the app; non-web schemes never reach the OS.
const site = "https://example.com";
assert.equal(linkTarget("https://example.com/stock/AAPL", site), "app");
assert.equal(linkTarget("https://example.com.evil.com/", site), "browser");
assert.equal(linkTarget("https://dart.fss.or.kr/x", site), "browser");
for (const bad of ["file:///C:/x.exe", "smb://host/x", "javascript:alert(1)", "not a url"]) assert.equal(linkTarget(bad, site), "block", bad);

// Alerts: once per state; again when severity, state or first detection changes; never when 확인.
const a = { key: "k1", severity: "warning", severityKo: "주의", state: "near", title: "집중도", details: ["a", "b", "c"], firstSeenAt: "2026-12-28T00:00:00Z", ackedAt: null };
const first = diffAlerts([a], {});
assert.equal(first.fresh.length, 1);
assert.equal(diffAlerts([a], first.seen).fresh.length, 0);
assert.equal(diffAlerts([{ ...a, state: "over" }], first.seen).fresh.length, 1);
assert.equal(diffAlerts([{ ...a, severity: "urgent" }], first.seen).fresh.length, 1);
assert.equal(diffAlerts([{ ...a, firstSeenAt: "2026-12-29T00:00:00Z" }], first.seen).fresh.length, 1);
assert.equal(diffAlerts([{ ...a, ackedAt: "2026-12-28T01:00:00Z" }], {}).fresh.length, 0);
assert.deepEqual(diffAlerts([], first.seen).seen, {});

// Notifications: one each up to three, then one summary.
assert.deepEqual(toNotifications([]), []);
assert.deepEqual(toNotifications([a]), [{ title: "[주의] 집중도", body: "a\nb" }]);
const many = toNotifications([1, 2, 3, 4, 5].map((n) => ({ ...a, key: `k${n}` })));
assert.equal(many.length, 1);
assert.match(many[0].title, /5건/);
assert.match(many[0].body, /외 2건/);

console.log("check-desktop: all checks passed");
