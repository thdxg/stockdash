import { getAccess } from "@/lib/portfolio-session";
import { RecordsError, isRecordTable, readRecords, recordCounts, writeRecords } from "@/lib/records-backup";

// Paged export/import of the daily records (see src/lib/records-backup.ts).
// Owner only, request-time, never cached.

export const maxDuration = 60;

const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

async function denied() {
  const access = await getAccess();
  return access.ok ? null : reply({ error: access.reason }, access.reason === "unauthorized" ? 401 : 503);
}

/** No `table`: row counts. With `table` and `offset`: one page of rows. */
export async function GET(request: Request) {
  const no = await denied();
  if (no) return no;
  const q = new URL(request.url).searchParams;
  const table = q.get("table");
  if (table === null) return reply(await recordCounts());
  const offset = Number(q.get("offset") ?? 0);
  if (!isRecordTable(table) || !Number.isSafeInteger(offset) || offset < 0) return reply({ error: "잘못된 요청입니다." }, 400);
  return reply({ rows: await readRecords(table, offset) });
}

export async function POST(request: Request) {
  const no = await denied();
  if (no) return no;
  // Route handlers have no built-in CSRF check: only this site's own pages may write.
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (!origin || !URL.canParse(origin) || new URL(origin).host !== host) return reply({ error: "다른 사이트의 요청은 받지 않습니다." }, 403);
  let body: { table?: unknown; rows?: unknown } | null;
  try {
    body = await request.json();
  } catch {
    return reply({ error: "JSON 형식이 아닙니다." }, 400);
  }
  const table = body?.table;
  const rows = body?.rows;
  if (!isRecordTable(table) || !Array.isArray(rows)) return reply({ error: "잘못된 요청입니다." }, 400);
  try {
    return reply({ added: await writeRecords(table, rows) });
  } catch (e) {
    if (e instanceof RecordsError) return reply({ error: e.message }, 400);
    console.error("records import failed", table, e instanceof Error ? e.message : e);
    return reply({ error: "저장하지 못했습니다. 파일 내용을 확인하세요." }, 500);
  }
}
