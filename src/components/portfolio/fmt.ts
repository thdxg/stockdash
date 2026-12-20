// Formatting helpers for money/quantities in the private pages (client-safe).

export function fmtMoney(n: number | null | undefined, currency: string, opts: { signed?: boolean } = {}) {
  if (n == null || !Number.isFinite(n)) return "—";
  const digits = currency === "KRW" ? 0 : 2;
  const s = Math.abs(n).toLocaleString("ko-KR", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const sign = n < 0 ? "−" : opts.signed && n > 0 ? "+" : "";
  return currency === "KRW" ? `${sign}${s}원` : `${sign}$${s}`;
}

export function fmtPx(n: number | null | undefined, currency: string) {
  if (n == null || !Number.isFinite(n)) return "—";
  const digits = currency === "KRW" ? 0 : 2;
  return n.toLocaleString("ko-KR", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function fmtQty(n: number | null | undefined) {
  if (n == null || !Number.isFinite(n)) return "—";
  return n.toLocaleString("ko-KR", { maximumFractionDigits: 4 });
}

/** Value already in percent units (1 = 1%). */
export function fmtP(n: number | null | undefined, digits = 1, signed = false) {
  if (n == null || !Number.isFinite(n)) return "—";
  return `${signed && n > 0 ? "+" : ""}${n.toFixed(digits)}%`;
}

export function fmtR(n: number | null | undefined) {
  if (n == null || !Number.isFinite(n)) return "—";
  return `${n > 0 ? "+" : ""}${n.toFixed(2)}R`;
}

/** Korean convention: red (text-up) for gains, blue (text-down) for losses. */
export function tone(n: number | null | undefined) {
  if (n == null || !Number.isFinite(n) || n === 0) return "";
  return n > 0 ? "text-up" : "text-down";
}
