// Checks for the mobile app's pure rules (mobile/src/logic.ts): site address, link routing,
// which alerts are new on this phone. Run: npx tsx scripts/check-mobile.ts
import assert from "node:assert/strict";
import app from "../mobile/app.json";
import { diffAlerts, isNewer, linkTarget, normalizeSiteUrl, toNotifications } from "../mobile/src/logic";

// Site address: HTTPS only.
assert.equal(normalizeSiteUrl(" example.vercel.app/portfolio "), "https://example.vercel.app");
assert.equal(normalizeSiteUrl("https://example.com/"), "https://example.com");
assert.equal(normalizeSiteUrl("example.com:8443/x"), "https://example.com:8443");
for (const bad of ["", null, "http://example.com", "file:///etc/passwd", "javascript:alert(1)", "https://u:p@example.com"]) assert.equal(normalizeSiteUrl(bad), null, String(bad));

// Links: only the exact origin stays in the app; non-web schemes go nowhere.
const site = "https://example.com";
assert.equal(linkTarget("https://example.com/stock/AAPL", site), "app");
assert.equal(linkTarget("https://example.com.evil.com/", site), "browser");
assert.equal(linkTarget("https://dart.fss.or.kr/x", site), "browser");
for (const bad of ["intent://x#Intent;end", "file:///sdcard/x", "javascript:alert(1)", "not a url"]) assert.equal(linkTarget(bad, site), "block", bad);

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

// Updates: compared by number; versionCode follows version, or Android refuses the update.
assert.ok(isNewer("0.10.0", "0.9.9") && isNewer("1.0.0", "0.9.9") && isNewer("0.2.1", "0.2.0"));
assert.ok(!isNewer("0.2.0", "0.2.0") && !isNewer("0.1.9", "0.2.0") && !isNewer("latest", "0.2.0"));
const [major, minor, patch] = app.expo.version.split(".").map(Number);
assert.equal(app.expo.android.versionCode, major * 10_000 + minor * 100 + patch, "mobile/app.json: versionCode = major*10000 + minor*100 + patch");

console.log("check-mobile: all checks passed");
