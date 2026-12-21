import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Read-only alerts token (ALERTS_TOKEN). Accepted only by /api/alerts, as `?token=` or
 * `Authorization: Bearer`. Compared in constant time over SHA-256 digests (equal length
 * whatever the input). No token configured → nothing is accepted.
 */
export function alertsAuthorized(request: Request, secret = process.env.ALERTS_TOKEN): boolean {
  if (!secret) return false;
  const url = new URL(request.url);
  const header = request.headers.get("authorization") ?? "";
  const given = url.searchParams.get("token") ?? (header.startsWith("Bearer ") ? header.slice(7) : "");
  if (!given) return false;
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(secret).digest();
  return timingSafeEqual(a, b);
}
