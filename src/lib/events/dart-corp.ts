// Stored copy of DART's stock code → corp code (고유번호) mapping. DART only
// offers it as corpCode.xml, a ~3.6 MB zip that takes over a minute to download
// from a US region, so stock pages read this table and the dart-corp cron
// (GET /api/cron/dart-corp, weekly) refreshes it. Outside the book: operations.

import { dbStatus, getDb } from "../db/client";
import { downloadDartCorpCodes } from "./sources";

/** A download with fewer listed companies than this is treated as broken and not stored. */
const MIN_LISTED = 2000;

export type DartCorpLookup =
  | { ok: true; codes: Record<string, string>; fetchedAt: string }
  | { ok: false; err: string };

/** Corp codes for the given 6-digit stock codes from the stored table. */
export async function lookupDartCorpCodes(stockCodes: string[]): Promise<DartCorpLookup> {
  if (!dbStatus().ok) return { ok: false, err: "데이터베이스 미설정" };
  try {
    const db = await getDb();
    const meta = await db.query<{ fetched_at: Date | string }>(`SELECT fetched_at FROM dart_corp_meta WHERE id = 1`);
    if (meta.length === 0) return { ok: false, err: "고유번호 목록 미수집 (/api/cron/dart-corp 실행 필요)" };
    const rows = stockCodes.length
      ? await db.query<{ stock_code: string; corp_code: string }>(
          `SELECT stock_code, corp_code FROM dart_corp_codes WHERE stock_code = ANY($1)`,
          [stockCodes.map((c) => c.toUpperCase())],
        )
      : [];
    const codes: Record<string, string> = {};
    for (const r of rows) codes[r.stock_code] = r.corp_code;
    return { ok: true, codes, fetchedAt: new Date(meta[0].fetched_at).toISOString() };
  } catch (e) {
    return { ok: false, err: e instanceof Error ? e.message : String(e) };
  }
}

/** Downloads corpCode.xml and replaces the stored table. Returns the number of listed companies. */
export async function refreshDartCorpCodes(timeoutMs?: number): Promise<{ count: number; ms: number }> {
  const t0 = Date.now();
  const map = await downloadDartCorpCodes(timeoutMs);
  const entries = Object.entries(map);
  if (entries.length < MIN_LISTED) throw new Error(`DART corpCode: 상장사 ${entries.length}개뿐이라 저장하지 않음`);
  const db = await getDb();
  await db.transaction(async (tx) => {
    await tx.query(`DELETE FROM dart_corp_codes`);
    for (let i = 0; i < entries.length; i += 1000) {
      const chunk = entries.slice(i, i + 1000);
      await tx.query(
        `INSERT INTO dart_corp_codes (stock_code, corp_code) SELECT * FROM unnest($1::text[], $2::text[])`,
        [chunk.map((e) => e[0]), chunk.map((e) => e[1])],
      );
    }
    await tx.query(
      `INSERT INTO dart_corp_meta (id, fetched_at, count) VALUES (1, now(), $1)
       ON CONFLICT (id) DO UPDATE SET fetched_at = EXCLUDED.fetched_at, count = EXCLUDED.count`,
      [entries.length],
    );
  });
  return { count: entries.length, ms: Date.now() - t0 };
}
