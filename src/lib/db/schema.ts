// Database schema for the private operations side. Each migration is a list of
// idempotent statements; `client.ts` records applied versions in schema_version.
//
// Conventions: ids are text UUIDs (stable across export/import), prices and
// quantities are double precision (plain JS numbers in both drivers), trading
// dates are 'YYYY-MM-DD' text (no time-zone shifts), structured fields are jsonb.

export const SCHEMA_VERSION = 2;

export const MIGRATIONS: { version: number; statements: string[] }[] = [
  {
    version: 1,
    statements: [
      // One row (id = 1) holding the owner's settings as JSON, merged with defaults on read.
      `CREATE TABLE IF NOT EXISTS settings (
         id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
         data jsonb NOT NULL,
         updated_at timestamptz NOT NULL DEFAULT now()
       )`,
      `CREATE TABLE IF NOT EXISTS plans (
         id text PRIMARY KEY,
         symbol text NOT NULL,
         name text NOT NULL DEFAULT '',
         market text NOT NULL,
         currency text NOT NULL,
         strategy text NOT NULL DEFAULT '',
         status text NOT NULL DEFAULT 'draft',
         decision text NOT NULL DEFAULT 'watch',
         checklist jsonb NOT NULL DEFAULT '{}'::jsonb,
         entry double precision,
         max_entry double precision,
         stop double precision,
         stop_reason text NOT NULL DEFAULT '',
         targets jsonb NOT NULL DEFAULT '[]'::jsonb,
         qty double precision,
         invalidation text NOT NULL DEFAULT '',
         cancel_conditions text NOT NULL DEFAULT '',
         scenarios jsonb NOT NULL DEFAULT '{}'::jsonb,
         notes text NOT NULL DEFAULT '',
         position_id text,
         created_at timestamptz NOT NULL DEFAULT now(),
         updated_at timestamptz NOT NULL DEFAULT now()
       )`,
      `CREATE TABLE IF NOT EXISTS positions (
         id text PRIMARY KEY,
         plan_id text,
         symbol text NOT NULL,
         name text NOT NULL DEFAULT '',
         market text NOT NULL,
         currency text NOT NULL,
         strategy text NOT NULL DEFAULT '',
         entry_date text NOT NULL,
         entry_price double precision NOT NULL,
         initial_qty double precision NOT NULL,
         qty double precision NOT NULL,
         initial_stop double precision,
         planned_stop double precision,
         stop double precision,
         stop_history jsonb NOT NULL DEFAULT '[]'::jsonb,
         targets jsonb NOT NULL DEFAULT '[]'::jsonb,
         entry_fees double precision NOT NULL DEFAULT 0,
         entry_reason text NOT NULL DEFAULT '',
         notes text NOT NULL DEFAULT '',
         status text NOT NULL DEFAULT 'open',
         created_at timestamptz NOT NULL DEFAULT now(),
         updated_at timestamptz NOT NULL DEFAULT now()
       )`,
      `CREATE INDEX IF NOT EXISTS positions_status_idx ON positions (status)`,
      // Realized trades (journal). A partial close is its own row; win rate counts per row.
      `CREATE TABLE IF NOT EXISTS trades (
         id text PRIMARY KEY,
         position_id text,
         plan_id text,
         symbol text NOT NULL,
         name text NOT NULL DEFAULT '',
         market text NOT NULL,
         currency text NOT NULL,
         strategy text NOT NULL DEFAULT '',
         entry_date text NOT NULL,
         entry_price double precision NOT NULL,
         exit_date text NOT NULL,
         exit_price double precision NOT NULL,
         qty double precision NOT NULL,
         fees double precision NOT NULL DEFAULT 0,
         initial_stop double precision,
         planned_rr double precision,
         realized_pnl double precision NOT NULL,
         realized_r double precision,
         stop_widened boolean NOT NULL DEFAULT false,
         entry_reason text NOT NULL DEFAULT '',
         exit_reason text NOT NULL DEFAULT '',
         exit_type text NOT NULL DEFAULT '',
         rule_flags jsonb NOT NULL DEFAULT '{}'::jsonb,
         tags jsonb NOT NULL DEFAULT '[]'::jsonb,
         mistake text NOT NULL DEFAULT '',
         review text NOT NULL DEFAULT '',
         created_at timestamptz NOT NULL DEFAULT now(),
         updated_at timestamptz NOT NULL DEFAULT now()
       )`,
      `CREATE INDEX IF NOT EXISTS trades_exit_date_idx ON trades (exit_date)`,
      `CREATE TABLE IF NOT EXISTS watchlist (
         symbol text PRIMARY KEY,
         market text NOT NULL,
         name text NOT NULL DEFAULT '',
         note text NOT NULL DEFAULT '',
         added_at timestamptz NOT NULL DEFAULT now()
       )`,
    ],
  },
  {
    version: 2,
    statements: [
      // Daily 매수 검토/관망/배제 decisions on confirmed closes, for after-the-fact validation (ch29).
      // One row per (trade date, market, symbol); re-running the same day overwrites it.
      `CREATE TABLE IF NOT EXISTS decision_snapshots (
         trade_date text NOT NULL,
         market text NOT NULL,
         symbol text NOT NULL,
         close double precision NOT NULL,
         decision text NOT NULL CHECK (decision IN ('review', 'wait', 'exclude')),
         wait_flags jsonb NOT NULL DEFAULT '[]'::jsonb,
         ma_type text NOT NULL,
         score double precision NOT NULL,
         market_stage text,
         sector_id text,
         assumptions_version text NOT NULL,
         created_at timestamptz NOT NULL DEFAULT now(),
         PRIMARY KEY (trade_date, market, symbol)
       )`,
      `CREATE INDEX IF NOT EXISTS decision_snapshots_market_date_idx ON decision_snapshots (market, trade_date)`,
    ],
  },
];
