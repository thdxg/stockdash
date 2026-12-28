// Thin database adapter for the private (owner-only) data.
//
// - DATABASE_URL set            → Postgres via the `postgres` package (Neon, Vercel Postgres, Supabase…)
// - unset and not on Vercel     → embedded PGlite stored in `.data/pglite` (local dev / tests)
// - unset on Vercel             → not configured: private pages show a setup notice
//
// Only parameterized queries ($1, $2…) go through `query`. Never interpolate user
// input into SQL text. Personal data is always read at request time: nothing in
// here may be called from inside a 'use cache' scope.
//
// jsonb parameters: pass `JSON.stringify(value)` and cast the placeholder
// `$n::text::jsonb`. With a bare `$n::jsonb` (or an uncast `$n` into a jsonb
// column) the `postgres` driver types the parameter as jsonb and JSON-encodes
// the string again, so Postgres stores a JSON *string* scalar instead of the
// object. PGlite stores the object either way. Rows written before this rule
// may still hold string scalars, so readers parse strings (`typeof v ===
// "string" ? JSON.parse(v) : v`) and SQL that looks inside a stored value goes
// through `jsonbValue(col)`.

import { SCHEMA_VERSION, MIGRATIONS } from "./schema";

/**
 * SQL expression for a jsonb column's value that also unwraps legacy rows
 * stored as a JSON string scalar holding the encoded value (see note above).
 * `col` must be a trusted column name, never user input.
 */
export const jsonbValue = (col: string) =>
  `(CASE WHEN jsonb_typeof(${col}) = 'string' THEN (${col} #>> '{}')::jsonb ELSE ${col} END)`;

export type Row = Record<string, unknown>;

export interface Queryable {
  query<T extends Row = Row>(text: string, params?: unknown[]): Promise<T[]>;
}

export interface Db extends Queryable {
  kind: "postgres" | "pglite";
  transaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T>;
}

export type DbStatus =
  | { ok: true; kind: "postgres" | "pglite" }
  | { ok: false; reason: "not-configured"; message: string };

export function dbStatus(): DbStatus {
  if (process.env.DATABASE_URL) return { ok: true, kind: "postgres" };
  if (process.env.VERCEL) {
    return {
      ok: false,
      reason: "not-configured",
      message: "DATABASE_URL 환경변수가 없습니다. Vercel 서버는 파일을 저장할 수 없으므로 클라우드 Postgres가 필요합니다.",
    };
  }
  return { ok: true, kind: "pglite" };
}

export class DbNotConfiguredError extends Error {
  constructor() {
    super("데이터베이스가 설정되지 않았습니다 (DATABASE_URL).");
  }
}

type GlobalWithDb = typeof globalThis & { __stockdashDb?: Promise<Db> };

/** Returns the shared connection, creating it (and the schema) on first use. */
export function getDb(): Promise<Db> {
  const g = globalThis as GlobalWithDb;
  if (!g.__stockdashDb) {
    g.__stockdashDb = connect().catch((e) => {
      g.__stockdashDb = undefined; // retry on the next request
      throw e;
    });
  }
  return g.__stockdashDb;
}

async function connect(): Promise<Db> {
  const status = dbStatus();
  if (!status.ok) throw new DbNotConfiguredError();
  const db = status.kind === "postgres" ? await connectPostgres(process.env.DATABASE_URL!) : await connectPglite();
  await migrate(db);
  return db;
}

/**
 * Runs `fn` again once when the connection could not be opened in time. A serverless instance
 * that wakes from a pause can fire the connect timer at once (its clock jumped), although the
 * database is fine. Nothing was sent to the database in that case, so a retry cannot repeat a write.
 */
export async function retryConnect<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if ((e as { code?: string } | null)?.code !== "CONNECT_TIMEOUT") throw e;
    console.warn("[db] connect timed out, retrying once");
    return fn();
  }
}

async function connectPostgres(url: string): Promise<Db> {
  const { default: postgres } = await import("postgres");
  const sql = postgres(url, {
    max: process.env.VERCEL ? 3 : 10,
    idle_timeout: 20,
    connect_timeout: 15,
    // Poolers (Neon, Supabase, PgBouncer) do not support named prepared statements.
    prepare: false,
    onnotice: () => {},
  });
  const wrap = (s: typeof sql): Queryable => ({
    async query<T extends Row>(text: string, params: unknown[] = []) {
      const rows = await retryConnect(async () => s.unsafe(text, params as never[]));
      return [...rows] as unknown as T[];
    },
  });
  return {
    kind: "postgres",
    ...wrap(sql),
    async transaction<T>(fn: (tx: Queryable) => Promise<T>) {
      return (await retryConnect(async () => sql.begin((tx) => fn(wrap(tx as unknown as typeof sql))))) as T;
    },
  };
}

async function connectPglite(): Promise<Db> {
  const [{ PGlite }, path, fs] = await Promise.all([
    import("@electric-sql/pglite"),
    import("node:path"),
    import("node:fs"),
  ]);
  const dir = process.env.PGLITE_DIR || path.join(process.cwd(), ".data", "pglite");
  fs.mkdirSync(dir, { recursive: true });
  const pg = await PGlite.create(dir);
  type PgLike = { query: (t: string, p?: unknown[]) => Promise<{ rows: unknown[] }> };
  const wrap = (s: PgLike): Queryable => ({
    async query<T extends Row>(text: string, params: unknown[] = []) {
      const res = await s.query(text, params);
      return res.rows as T[];
    },
  });
  return {
    kind: "pglite",
    ...wrap(pg),
    async transaction<T>(fn: (tx: Queryable) => Promise<T>) {
      return pg.transaction((tx) => fn(wrap(tx)));
    },
  };
}

/** Idempotent: every statement is CREATE … IF NOT EXISTS; versions are recorded in schema_version. */
async function migrate(db: Db) {
  await db.query(
    `CREATE TABLE IF NOT EXISTS schema_version (
       version integer PRIMARY KEY,
       applied_at timestamptz NOT NULL DEFAULT now()
     )`,
  );
  const rows = await db.query<{ v: number | null }>(`SELECT max(version) AS v FROM schema_version`);
  const current = Number(rows[0]?.v ?? 0);
  if (current >= SCHEMA_VERSION) return;
  for (const m of MIGRATIONS) {
    if (m.version <= current) continue;
    await db.transaction(async (tx) => {
      for (const stmt of m.statements) await tx.query(stmt);
      await tx.query(`INSERT INTO schema_version (version) VALUES ($1) ON CONFLICT (version) DO NOTHING`, [m.version]);
    });
  }
}
