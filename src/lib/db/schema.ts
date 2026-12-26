// Database schema for the private operations side. Each migration is a list of
// idempotent statements; `client.ts` records applied versions in schema_version.
//
// Conventions: ids are text UUIDs (stable across export/import), prices and
// quantities are double precision (plain JS numbers in both drivers), trading
// dates are 'YYYY-MM-DD' text (no time-zone shifts), structured fields are jsonb.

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
  {
    version: 3,
    statements: [
      // Accounts: rows from before accounts existed belong to the system-trading pilot account.
      `ALTER TABLE plans ADD COLUMN IF NOT EXISTS account_id text NOT NULL DEFAULT 'general-system'`,
      `ALTER TABLE positions ADD COLUMN IF NOT EXISTS account_id text NOT NULL DEFAULT 'general-system'`,
      `ALTER TABLE trades ADD COLUMN IF NOT EXISTS account_id text NOT NULL DEFAULT 'general-system'`,
      `CREATE INDEX IF NOT EXISTS trades_account_idx ON trades (account_id)`,
      // IRP products the owner may buy, with the manually entered holding (qty, or value for unlisted products).
      `CREATE TABLE IF NOT EXISTS irp_products (
         id text PRIMARY KEY,
         symbol text,
         name text NOT NULL,
         asset_class text NOT NULL,
         risk_class text NOT NULL CHECK (risk_class IN ('risk', 'safe')),
         qty double precision NOT NULL DEFAULT 0,
         manual_value double precision,
         note text NOT NULL DEFAULT '',
         created_at timestamptz NOT NULL DEFAULT now(),
         updated_at timestamptz NOT NULL DEFAULT now()
       )`,
      // Split-investment plans: total, rounds, interval; executed rounds are appended to `executions`.
      `CREATE TABLE IF NOT EXISTS irp_dca_plans (
         id text PRIMARY KEY,
         name text NOT NULL,
         total_amount double precision NOT NULL,
         rounds integer NOT NULL,
         start_date text NOT NULL,
         interval text NOT NULL,
         executions jsonb NOT NULL DEFAULT '[]'::jsonb,
         note text NOT NULL DEFAULT '',
         status text NOT NULL DEFAULT 'active',
         created_at timestamptz NOT NULL DEFAULT now(),
         updated_at timestamptz NOT NULL DEFAULT now()
       )`,
    ],
  },
  {
    version: 4,
    statements: [
      // Disclosure coverage the decision was made with: checked / partial / unknown (공시 미확인).
      // The ch25 'event' wait flag itself is stored in wait_flags like every other flag.
      `ALTER TABLE decision_snapshots ADD COLUMN IF NOT EXISTS event_check text`,
    ],
  },
  {
    version: 5,
    statements: [
      // Daily risk budget per index (outside the book), so /validation can show later market
      // returns by budget level. One row per (trade date, market, index); re-running the same day overwrites.
      `CREATE TABLE IF NOT EXISTS risk_budget_snapshots (
         trade_date text NOT NULL,
         market text NOT NULL,
         index_symbol text NOT NULL,
         index_label text NOT NULL,
         index_close double precision,
         market_stage text,
         vol_kind text,
         vol_value double precision,
         high_vol boolean,
         flags jsonb NOT NULL DEFAULT '{}'::jsonb,
         flag_count integer NOT NULL,
         level integer NOT NULL CHECK (level IN (0, 1, 2)),
         exposure_pct double precision NOT NULL,
         risk_mult double precision NOT NULL,
         assumptions_version text NOT NULL,
         created_at timestamptz NOT NULL DEFAULT now(),
         PRIMARY KEY (trade_date, market, index_symbol)
       )`,
      `CREATE INDEX IF NOT EXISTS risk_budget_snapshots_market_date_idx ON risk_budget_snapshots (market, trade_date)`,
    ],
  },
  {
    version: 6,
    statements: [
      // Exit criteria per position (ch27): trailing mode, time review, invalidation in words.
      `ALTER TABLE positions ADD COLUMN IF NOT EXISTS exit_plan jsonb NOT NULL DEFAULT '{}'::jsonb`,
      // 보유 판단 카드 (outside the book): reason, what would make the owner re-judge, cycle, chart conditions.
      `ALTER TABLE positions ADD COLUMN IF NOT EXISTS hold_card jsonb`,
    ],
  },
  {
    version: 7,
    statements: [
      // Daily bars (public market data): confirmed closes only, never the 장중 잠정 bar.
      // d = the exchange-local trading date, t = the provider's bar time (unix seconds).
      `CREATE TABLE IF NOT EXISTS price_bars (
         symbol text NOT NULL,
         d text NOT NULL,
         t double precision NOT NULL,
         o double precision NOT NULL,
         h double precision NOT NULL,
         l double precision NOT NULL,
         c double precision NOT NULL,
         v double precision NOT NULL,
         PRIMARY KEY (symbol, d)
       )`,
      `CREATE INDEX IF NOT EXISTS price_bars_d_idx ON price_bars (d)`,
      // Ingest state per symbol: what is stored, when it last succeeded, failures to retry.
      `CREATE TABLE IF NOT EXISTS price_symbols (
         symbol text PRIMARY KEY,
         market text NOT NULL,
         name text NOT NULL DEFAULT '',
         currency text NOT NULL DEFAULT '',
         exchange text NOT NULL DEFAULT '',
         bars integer NOT NULL DEFAULT 0,
         first_d text,
         last_d text,
         checked_d text,
         last_ok_at timestamptz,
         last_attempt_at timestamptz,
         fail_count integer NOT NULL DEFAULT 0,
         last_error text,
         backfilled_at timestamptz,
         rebackfills integer NOT NULL DEFAULT 0,
         last_rebackfill_reason text
       )`,
      // One row per ingest batch (timings and failure rate).
      `CREATE TABLE IF NOT EXISTS price_runs (
         id text PRIMARY KEY,
         market text NOT NULL,
         started_at timestamptz NOT NULL,
         duration_ms integer NOT NULL,
         targets integer NOT NULL,
         processed integer NOT NULL,
         ok integer NOT NULL,
         failed integer NOT NULL,
         backfilled integer NOT NULL,
         rebackfilled integer NOT NULL,
         remaining integer NOT NULL,
         errors jsonb NOT NULL DEFAULT '[]'::jsonb
       )`,
      // The tracked universe with sector mapping (Korea: market-cap line since v15, before that index members).
      `CREATE TABLE IF NOT EXISTS universe_members (
         market text NOT NULL,
         symbol text NOT NULL,
         name text NOT NULL,
         sources jsonb NOT NULL DEFAULT '[]'::jsonb,
         sector_id text,
         industry text,
         sector_basis text NOT NULL,
         common boolean NOT NULL,
         as_of text NOT NULL,
         PRIMARY KEY (market, symbol)
       )`,
      `CREATE TABLE IF NOT EXISTS universe_meta (
         market text PRIMARY KEY,
         as_of text NOT NULL,
         counts jsonb NOT NULL,
         notes jsonb NOT NULL DEFAULT '[]'::jsonb,
         refreshed_at timestamptz NOT NULL DEFAULT now()
       )`,
      // Which universe a recorded decision came from (wide universe vs the curated list).
      `ALTER TABLE decision_snapshots ADD COLUMN IF NOT EXISTS universe text`,
    ],
  },
  {
    version: 8,
    statements: [
      // ETF look-through (outside the book): what Naver's ETF analysis reports (auto) and the
      // owner's manual top-10 entry (manual, overrides the constituent list). Keyed by ETF symbol.
      `CREATE TABLE IF NOT EXISTS etf_lookthrough (
         symbol text PRIMARY KEY,
         name text NOT NULL DEFAULT '',
         auto jsonb,
         auto_fetched_at timestamptz,
         auto_error text,
         manual jsonb,
         updated_at timestamptz NOT NULL DEFAULT now()
       )`,
    ],
  },
  {
    version: 9,
    statements: [
      // Kiwoom sync (outside the book: broker plumbing). Rows created by the worker carry the mode
      // they came from ('mock' | 'real'); hand-entered rows keep NULL.
      `ALTER TABLE positions ADD COLUMN IF NOT EXISTS broker_mode text`,
      `ALTER TABLE trades ADD COLUMN IF NOT EXISTS broker_mode text`,
      // One row: what the worker last reported (mode, heartbeat, balances snapshot) and the
      // pre-mock balance kept so "모의 데이터 정리" can restore it. Never holds keys or tokens.
      `CREATE TABLE IF NOT EXISTS broker_state (
         id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
         mode text,
         account_masked text,
         worker_host text,
         interval_min integer,
         order_execution_enabled boolean NOT NULL DEFAULT false,
         heartbeat_at timestamptz,
         last_run_at timestamptz,
         last_ok_at timestamptz,
         sync_requested_at timestamptz,
         snapshot jsonb,
         saved_balance jsonb,
         updated_at timestamptz NOT NULL DEFAULT now()
       )`,
      // One row per sync run with its steps (token, deposit, balance, fills, apply) and errors.
      `CREATE TABLE IF NOT EXISTS broker_runs (
         id text PRIMARY KEY,
         mode text NOT NULL,
         kind text NOT NULL,
         started_at timestamptz NOT NULL,
         finished_at timestamptz,
         ok boolean,
         error text,
         steps jsonb NOT NULL DEFAULT '[]'::jsonb,
         summary jsonb NOT NULL DEFAULT '{}'::jsonb
       )`,
      `CREATE INDEX IF NOT EXISTS broker_runs_started_idx ON broker_runs (started_at DESC)`,
      // Per broker order: cumulative filled quantity/value/fees already applied to positions and
      // the journal, so a re-run only applies the difference (idempotent).
      `CREATE TABLE IF NOT EXISTS broker_orders (
         mode text NOT NULL,
         trade_date text NOT NULL,
         order_no text NOT NULL,
         code text NOT NULL,
         name text NOT NULL DEFAULT '',
         side text NOT NULL CHECK (side IN ('buy', 'sell')),
         order_qty double precision,
         order_price double precision,
         filled_qty double precision NOT NULL DEFAULT 0,
         avg_price double precision,
         applied_qty double precision NOT NULL DEFAULT 0,
         applied_value double precision NOT NULL DEFAULT 0,
         applied_fees double precision NOT NULL DEFAULT 0,
         fee_basis text,
         plan_id text,
         created_position_id text,
         position_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
         trade_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
         notes jsonb NOT NULL DEFAULT '[]'::jsonb,
         raw jsonb,
         updated_at timestamptz NOT NULL DEFAULT now(),
         PRIMARY KEY (mode, trade_date, order_no)
       )`,
    ],
  },
  {
    version: 10,
    statements: [
      // Alert state for /api/alerts (outside the book: notification plumbing). One row per alert key:
      // when it was first/last detected, whether the current state was sent or acknowledged, and when
      // it stopped being detected (resolved_at). `state` is a fingerprint (severity + discrete state):
      // when it changes, sent_at/acked_at are cleared so the alert is sent again. Holds no amounts,
      // balances or quantities: titles and details carry names, conditions, prices and weights only.
      `CREATE TABLE IF NOT EXISTS alert_events (
         key text PRIMARY KEY,
         kind text NOT NULL,
         category text NOT NULL,
         section text NOT NULL,
         severity text NOT NULL,
         state text NOT NULL,
         title text NOT NULL,
         payload jsonb NOT NULL DEFAULT '{}'::jsonb,
         first_seen_at timestamptz NOT NULL DEFAULT now(),
         last_seen_at timestamptz NOT NULL DEFAULT now(),
         sent_at timestamptz,
         acked_at timestamptz,
         resolved_at timestamptz
       )`,
      `CREATE INDEX IF NOT EXISTS alert_events_open_idx ON alert_events (resolved_at)`,
      // One row per cron call (job, market, ok, HTTP status, message) so failures can raise an alert.
      `CREATE TABLE IF NOT EXISTS cron_runs (
         id text PRIMARY KEY,
         job text NOT NULL,
         market text NOT NULL DEFAULT '',
         started_at timestamptz NOT NULL,
         duration_ms integer NOT NULL,
         ok boolean NOT NULL,
         status integer NOT NULL,
         message text
       )`,
      `CREATE INDEX IF NOT EXISTS cron_runs_job_idx ON cron_runs (job, market, started_at DESC)`,
    ],
  },
  {
    version: 11,
    statements: [
      // 전업 전환 게이트 (outside the book). Daily net worth per account in KRW, recorded after the
      // close by /api/cron/gate (or by hand on /gate). One row per (date, account); re-running overwrites.
      `CREATE TABLE IF NOT EXISTS account_equity_snapshots (
         d text NOT NULL,
         account_id text NOT NULL,
         equity_krw double precision NOT NULL,
         source text NOT NULL DEFAULT '',
         created_at timestamptz NOT NULL DEFAULT now(),
         PRIMARY KEY (d, account_id)
       )`,
      // Deposits, withdrawals and transfers per account (KRW). External money is not profit.
      // A transfer moves amount_krw from account_id to to_account_id (net zero over all accounts).
      `CREATE TABLE IF NOT EXISTS cash_flows (
         id text PRIMARY KEY,
         d text NOT NULL,
         account_id text NOT NULL,
         kind text NOT NULL CHECK (kind IN ('deposit', 'withdrawal', 'transfer')),
         amount_krw double precision NOT NULL CHECK (amount_krw > 0),
         to_account_id text,
         memo text NOT NULL DEFAULT '',
         created_at timestamptz NOT NULL DEFAULT now()
       )`,
      `CREATE INDEX IF NOT EXISTS cash_flows_d_idx ON cash_flows (d)`,
      // Daily gate state (conditions met or not, progress, stage) for the history and the alerts.
      `CREATE TABLE IF NOT EXISTS gate_snapshots (
         d text PRIMARY KEY,
         all_met boolean NOT NULL,
         progress_pct double precision,
         stage_index integer NOT NULL,
         next_stage_ready boolean NOT NULL,
         data jsonb NOT NULL,
         assumptions_version text NOT NULL,
         created_at timestamptz NOT NULL DEFAULT now()
       )`,
      // When the alerts feed (the scheduled task) last read /api/alerts and last marked alerts sent.
      `CREATE TABLE IF NOT EXISTS alert_feed_state (
         id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
         last_read_at timestamptz,
         last_mark_at timestamptz,
         last_mark_count integer NOT NULL DEFAULT 0
       )`,
    ],
  },
  {
    version: 12,
    statements: [
      // A–F type duration at decision time (ch13): confirmed sessions in the current type (1 = the
      // type changed on this trade date) and the type before the current run. NULL on older rows.
      `ALTER TABLE decision_snapshots ADD COLUMN IF NOT EXISTS type_days integer`,
      `ALTER TABLE decision_snapshots ADD COLUMN IF NOT EXISTS prev_type text`,
    ],
  },
  {
    version: 13,
    statements: [
      // DART corp codes (stock code → DART 고유번호) for listed companies, filled by
      // /api/cron/dart-corp. DART's corpCode.xml is a ~3.6 MB zip that downloads slowly
      // outside Korea, so pages read this table instead of fetching the file on render.
      `CREATE TABLE IF NOT EXISTS dart_corp_codes (
         stock_code text PRIMARY KEY,
         corp_code text NOT NULL
       )`,
      `CREATE TABLE IF NOT EXISTS dart_corp_meta (
         id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
         fetched_at timestamptz NOT NULL,
         count integer NOT NULL
       )`,
    ],
  },
  {
    version: 14,
    statements: [
      // Precomputed market snapshot (public market analysis, not personal data): the cron
      // after each close and background rebuilds write it, pages only read it. `data` is the
      // gzipped JSON in base64. `building_since` makes a rebuild single-flight across instances.
      `CREATE TABLE IF NOT EXISTS market_snapshots (
         market_id text PRIMARY KEY,
         generated_at timestamptz,
         data text,
         building_since timestamptz,
         updated_at timestamptz NOT NULL DEFAULT now()
       )`,
    ],
  },
  {
    version: 15,
    statements: [
      // Korea's universe is every common stock at or above a market-cap line (가정값 v7);
      // the cap is kept for the 대형 / 중소형 split of 강한종목발굴. NULL on US and older rows.
      `ALTER TABLE universe_members ADD COLUMN IF NOT EXISTS market_cap double precision`,
    ],
  },
  {
    version: 16,
    statements: [
      // 강한종목발굴 (outside the book): the day's list on confirmed closes, one row per stock that met
      // the five required conditions. `listed` = on the page (within the per-tier cap); the rest are kept
      // because a foreign-flow value that arrives after the close can change the order.
      `CREATE TABLE IF NOT EXISTS strong_snapshots (
         trade_date text NOT NULL,
         symbol text NOT NULL,
         name text NOT NULL DEFAULT '',
         tier text NOT NULL,
         rank integer NOT NULL,
         listed boolean NOT NULL,
         early boolean NOT NULL,
         n integer NOT NULL,
         signals jsonb NOT NULL,
         day_excess double precision NOT NULL,
         close double precision NOT NULL,
         assumptions_version text NOT NULL,
         universe text NOT NULL,
         created_at timestamptz NOT NULL DEFAULT now(),
         PRIMARY KEY (trade_date, symbol)
       )`,
      // Foreign net buying over the 5 sessions ending on trade_date, written once per candidate by the
      // Kiwoom worker after the close. NULL = looked up without a usable answer (미확인), see note.
      `CREATE TABLE IF NOT EXISTS stock_foreign_flows (
         trade_date text NOT NULL,
         symbol text NOT NULL,
         net_5d double precision,
         source text NOT NULL,
         note text,
         fetched_at timestamptz NOT NULL DEFAULT now(),
         PRIMARY KEY (trade_date, symbol)
       )`,
    ],
  },
  {
    version: 17,
    statements: [
      // One row while a job started by hand on /settings is running, so it cannot run twice at once.
      `CREATE TABLE IF NOT EXISTS job_locks (
         key text PRIMARY KEY,
         token text NOT NULL,
         locked_at timestamptz NOT NULL
       )`,
    ],
  },
];

/** The newest migration. Derived, so adding a migration can never leave it behind. */
export const SCHEMA_VERSION = Math.max(...MIGRATIONS.map((m) => m.version));
