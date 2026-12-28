# StockDash

A trading dashboard web app (Korean UI) built with Next.js 16 and shadcn/ui,
covering both the **US** and **Korean (KRX)** markets: switch with the 🇺🇸/🇰🇷
toggle in the header (remembered in a cookie). For each market it pulls two years
of daily prices for ~90 symbols, analyzes trends, and recommends sectors and
individual stocks. Sidebar navigation on desktop, bottom tab bar on mobile.

## What's on the dashboard

- **Market overview**: S&P 500, Nasdaq 100, Dow, Russell 2000, VIX, 10Y yield, dollar, gold, oil, bitcoin.
- **Market stage** (신규 매수 적극 검토 / 규모 줄여 검토 / 신규 매수 보류) per index (KOSPI 200 and KOSDAQ judged separately), with breadth B20/B60/B200, advancers/decliners and 52-week closing highs/lows.
- **Sector rotation**: 11 SPDR sector ETFs ranked by a composite score; the top 3 are recommended along with their best stocks.
- **매수 검토 / 관망 / 배제** decision for every stock, with reasons, wait flags and 재검토 conditions.
- **강한종목발굴** (Korea): stocks that beat the market with a volume increase and a 20-day closing breakout, outside the book (see below).
- **Watch lists**: gainers, losers, volume increase, pullback candidates (ch21), 52-week closing highs.
- **Screener**: all tracked stocks, sortable and filterable.
- **Stock page** (`/stock/AAPL`, or any ticker from the search box): daily chart with 20/60/200-day averages, the 7-step decision card, RS table (5–252 sessions), reference score, key stats.
- **Futures, options and foreign flows** (`/derivatives`, Korea): KOSPI200 futures vs the cash index, foreign/institutional/individual net buying in KOSPI200 futures and the KOSPI cash market, program trading, advancers/decliners and the options/futures expiry calendar (see below).
- **Research notes**: optional agent-written notes (see below).

Colors follow the Korean market convention: red = up, blue = down.

## Analysis scope

StockDash is the operating system of a one-person investment firm with three accounts: **IRP**, **일반-장기** (long-term holdings) and **일반-시스템** (the system-trading pilot). Its rules come in two separate layers:

| Layer | Covers | Source of the rules |
| --- | --- | --- |
| Chart judgement | Trend, SMA 20/60/200 position types A–F, market stage and breadth, relative strength, wait flags, stop and position size, expectancy | 「차트로 결정한다」 (`docs/chart-lessons/`) |
| Outside the book | Macro, events and disclosures, asset allocation (IRP), portfolio concentration, risk budgets across accounts | Our own assumptions: every threshold is labeled 가정값 with a version tag (e.g. `IRP 가정값 v1`) |

The outside layer may read chart-layer results (the IRP risk-asset target uses the market stage) but never changes them. Neither layer is validated; see `/validation` for the decision record.

## Analysis gold standard (chart judgement)

The chart-judgement analysis is meant to follow the chart-trading book 「차트로 결정한다」. Its lessons are distilled chapter by chapter in [`docs/chart-lessons/`](docs/chart-lessons/README.md), which also lists where the current code still deviates from the book. `CLAUDE.md` points agents there.

## How the analysis works

`src/lib/analysis.ts`, following the book's fixed rules (`docs/chart-lessons/README.md`). Every threshold lives in `ASSUMED` and is shown in the UI as **가정값·미검증** (version `ASSUMPTIONS_VERSION`).

- **Confirmed closes only.** While the exchange is open (NYSE 09:30–16:00 New York, KRX 09:00–15:30 Seoul, weekdays) today's bar is marked 장중 잠정 and excluded from every indicator, relative volume and decision; only the displayed price and 1-day change use it.
- **Position type**: the author's A–F types on SMA 20/60/200 with close ≥ SMA = above (`src/lib/ma-position.ts`), plus SMA slopes over 5 sessions. An observation, never changed by other data.
- **Swing structure** (ch05, `src/lib/swing.ts`): swing highs/lows by the 좌우 N봉 rule (N = 3, the book's example, 가정값); a point whose right N bars have not closed is a 후보 and is never used. Structure from the last two confirmed swing highs and lows: 상승 (HH·HL), 하락 (LH·LL), 혼재, and 상승 구조 약화 when the close falls below the last higher low (one break is not a reversal). Swing points are marked on the stock chart.
- **Market stage** per index (1st step): 보류 for F type or below a falling 200-day; 적극 검토 above the 60/200-day with a rising 60-day and a swing structure that is neither 하락 nor 약화; otherwise 규모 줄여 검토. Breadth (B20/B60/B200 with 5-day %p change, A/D, 52-week closing highs/lows over the tracked universe) is shown as facts and divergence warnings, not as a scored threshold. VIX (US) / realized volatility (KR) is shown as expected move size, not direction.
- **Decision**: 배제 for F type and "관심 가질 필요가 없다"; otherwise 관망 if any wait flag from ch25 is raised (market stage 보류, weak sector, 200-day below with only a 20/60 recovery, trend unclear, 20-day extension, support broken = close below the last confirmed swing low, poor reward/risk from the stop candidate to the first resistance (last swing high or 52-week closing high, whichever is nearer), repeated failed breakouts, late-stage closes, RS ≤ 0, low median trading value), each with a 재검토 condition; else 매수 검토. A 보류 market stage overrides stock evidence.
- **Relative strength** over 5/20/60/120/252 sessions vs the stock's benchmark (KOSDAQ stocks vs the KOSDAQ index) and vs its sector ETF: excess return in %p and ratio change in % kept separate, plus the universe percentile with N. Missing when history is too short.
- **Reference score** (0–100, secondary): structure 40 (position type + 60/200-day slope), RS 30 (60/20 sessions), MACD histogram sign 10 (counted once; RSI is not scored), volume at a 60-session closing high/low 10, sector 10.
- Sector score (가정값): RS 40, ETF position 25, participation B20/B60 25, 60-day slope 10.

These are unvalidated rules, not financial advice.

## Data and refresh

- Prices (`src/lib/market-data.ts`): Korean stocks/ETFs and the KOSPI/KOSDAQ indexes come from Naver's chart API (`api.stock.naver.com`), which has the confirmed KRX close and KRX-only volume. Yahoo's KRX daily bars were found to differ from the official close (e.g. 현대차 on 2026-12-18: Yahoo 272,500 vs KRX 274,500), so Yahoo is used only for US stocks, FX, commodities and crypto. Both are free, keyless and unofficial; to switch providers, reimplement `fetchHistory` with the same return shape.
- The analysis is cached with `'use cache'` + `cacheLife('hours')`, so it reruns at most hourly. The **Refresh** button forces a rerun.
- The **core stocks** per sector (sector ETFs, hand-picked names) live in `src/lib/universe.ts` (US) and `src/lib/universe-kr.ts` (Korea). Korean stocks use KRX codes with a market suffix (`005930.KS` for KOSPI, `.KQ` for KOSDAQ) and Korean display names. The analysed population is the wider universe below; the core stocks are always part of it.
- Relative strength and the market stage use SPY (S&P 500) for the US and the KODEX 200 ETF for 코스피200 (not 코스피) in Korea; KOSDAQ (`.KQ`) stocks use the KOSDAQ index `^KQ11`. Yahoo has no VKOSPI, so Korea shows the benchmark's realized volatility instead.

## Universe, price store and selection funnel (가정값 v5)

Chart layer (ch12 선정 흐름, ch14 기본 필터). A wider universe changes breadth, RS percentiles and the decisions computed from them, so it shipped as `가정값 v5`; `/validation` shows where each rule version and universe starts.

**Universe** (`src/lib/stock-universe/`, `data/universe/*.json`)
- Korea (`가정값 v7`, since 2026-12-26): **every KOSPI/KOSDAQ common stock with a market cap of at least KRW 500B** (`UNIVERSE_ASSUMED.krMinMarketCap`, 가정값), 464 stocks on 2026-12-26. The count moves with market caps at each weekly refresh. Core stocks keep their hand-picked sector while they qualify and leave when they do not. Until v6 it was KOSPI 200 + the 150 largest KOSDAQ stocks + the top 50 by trading value + core (361): breadth, RS percentiles and decisions before and after v7 are different hypotheses and `/validation` keeps them apart.
- US: S&P 500 ∪ Nasdaq-100 (Naver `index/.INX|.NDX/enrollStocks`), deduplicated, + core stocks.
- Common stock: KRX codes ending in 0, newer codes with letters included (`0126Z0`, `src/lib/krx-code.ts`), not 스팩, not ETF (preferred shares stay out of breadth and fail the funnel's basic filter).
- Sectors: Korean stocks take Naver's 업종 (79 groups) mapped to the sector ids by `KR_INDUSTRY_SECTOR` in `src/lib/stock-universe/sector-map.ts` (editable; industries that no sector ETF follows, such as 식품 or 전자장비와기기, are listed as `null` and keep the 업종 as their peer group; the refresh prints 업종 missing from the map and `check-universe.ts` fails on them). US stocks take the GICS sector (datasets/s-and-p-500-companies) → SPDR sector ETF, else an approximate TRBC mapping (Nasdaq-100-only names). Core stocks keep their hand-picked sector. Changing a mapping changes sector breadth: bump `ASSUMPTIONS_VERSION`.
- Refresh: `NODE_USE_ENV_PROXY=1 npx tsx scripts/refresh-universe.ts [kr|us]` rewrites `data/universe/<market>.json` (the committed fallback) and, with `DATABASE_URL`, the `universe_members` table (`--no-db` skips it); the weekly cron `/api/cron/universe?market=` (Saturday 23:20/23:25 UTC) refreshes the table and refuses to save a list that shrank below 250 (KR) / 400 (US) members. Stored Korean rows that do not follow the current rule are ignored, so the committed list applies until the first refresh after a rule change. 2026-12-26 run: KR 464 members in 21 s, all with a 업종, 351 in a sector with an ETF.
- **One population**: breadth, RS percentiles, sectors, 52-week highs/lows, decisions and their record, the funnel's counts and 강한종목 all read the same members. Without stored prices the core stocks stand in for it, labeled **근사**, and Korean core stocks below KRW 500B (or with an unknown market cap) are left out.

**Price store** (`src/lib/prices/`, schema v7)
- `price_bars` holds confirmed daily bars only (symbol, exchange-local date, OHLCV). `price_symbols` keeps per-symbol state (stored range, last success, failures, re-backfills), `price_runs` one row per batch.
- Ingest (`runIngest`): per market inside a 45 s budget (`PRICE_ASSUMED`, below Vercel's 60 s limit). Symbols never stored and symbols that failed go first; the rest by oldest success; what does not fit is `remaining` for the next call. First run fetches 2 years; later runs fetch from 14 days before the last stored date. A symbol counts as done for the day only when the expected session's bar arrived; the expected session comes from the holiday calendar (`lastClosedSession`, below), so a holiday does not leave every symbol "missing".
- Politeness: at most 4 requests in flight with 120 ms between starts for Naver, 3 / 200 ms for Yahoo (`PROVIDER_PACE`, 가정값, no documented quota), one retry with backoff, failures recorded and retried first next run (after 5 consecutive failures a symbol moves to the back of the queue).
- **Splits / 무상증자 / revised history**: the overlap window's stored closes are compared with the fresh ones; a difference over 2 % (`revisionTolerance`, 가정값) means the provider re-adjusted history, so the symbol's bars are replaced with a fresh 2-year fetch and the reason is logged (`price_symbols.last_rebackfill_reason`).
- Analysis reads the stored bars (`loadStoredHistories`). While the session is open a **장중 잠정** bar is appended from two bulk list requests per index (Naver), never stored and never used for signals (KR lists carry price only: a flat display bar). Core stocks missing from the store are fetched live (at most 60); without a database the app falls back to the core stocks fetched live, labeled 기본 추적 종목만. Benchmarks, sector ETFs and tickers are always fetched live.
- Crons (`vercel.json`): `/api/cron/prices?market=kr&batch=1..4` at 06:40–07:10 UTC (15:40–16:10 KST) before the KR decision record at 07:30 UTC; `market=us` at 21:10–21:40 UTC before 22:00 UTC. On Vercel's Hobby plan cron times are only accurate to the hour, so batches can arrive late; the decision record then uses whatever is stored, and stale symbols are left out of breadth and RS (see the snapshot notes).
- Run now: `/settings` → 데이터 작업 지금 실행 starts the stock-list refresh or a price batch per market without `CRON_SECRET` (login required; same code as the crons in `src/lib/market-jobs.ts`, logged in `cron_runs`; `job_locks`, schema v17, stops the same job from being started twice by hand). The decision record has no button on purpose.
- Backfill or catch up by hand: `NODE_USE_ENV_PROXY=1 npx tsx scripts/backfill-prices.ts [kr|us|all]` (re-runnable, loops batches until nothing is left).

Measured on 2026-12-21 (sandbox, Naver/Yahoo over a proxy, local PGlite):

| Run | Symbols | Batches | Time | Failed | Notes |
| --- | --- | --- | --- | --- | --- |
| 2-year backfill, KR | 374 | 2 | 46.6 s | 0 (0.0 %) | 361 universe + 13 sector ETFs |
| 2-year backfill, US | 529 | 3 | 107.9 s | 0 (0.0 %) | 518 universe + 11 sector ETFs |
| 1-day incremental, KR (cron route) | 374 | 1 | 45.4 s | 0 (0.0 %) | 1 re-backfill: a simulated 1:2 split on 005930 was detected (50 % overlap difference) and replaced |
| 1-day incremental, US (cron route) | 529 | 3 | 106.0 s (45.6 + 45.6 + 14.8) | 0 (0.0 %) | |
| Snapshot + decision record, KR | 361 analysed | — | 27.4 s | — | includes the macro context |
| Snapshot + decision record, US | 518 analysed | — | 22.4 s | — | |

The incremental day was produced by removing the last stored session (2026-12-18) and re-running the cron batches, since no new session had closed when this was measured. Time is dominated by the request spacing, not by data size: an incremental KR batch takes as long as a backfill.

**Selection funnel** (`src/lib/funnel.ts`, `/screener`). Seven stages in the book's order, each listing the count left and every removal with its reason; all cutoffs are 가정값 (`FUNNEL_ASSUMED`) and can be overridden in the page's form (query string, this view only: decisions, breadth and records are unchanged):
1. 기본 필터 (ch14): common stock, not 거래정지 (Naver list status) or 관리종목 (Naver list), ≥ 200 confirmed bars, price not stale.
2. 시장 내 RS (ch12): 60-day return percentile ≥ 70 over the whole universe.
3. 거래대금 (ch07, ch14): 20-day median of close × volume ≥ KRW 3B / USD 10M, and the 5-day mean ÷ 20-day median ≥ 0.7.
4. 업종 내 RS (ch12): percentile ≥ 50 within the sector (or the raw industry when unmapped); peer groups under 3 stocks pass with a note.
5. A–F 위치 (ch13): types A and B.
6. 이벤트·공시 (ch25): removes stocks with an event in the window or a trading-risk flag; 미확인 coverage stays, badged. Korean disclosures (one DART request per stock) are looked up only for stocks that pass stages 1–5 and the core stocks; the rest carry 공시 미조회 with the bulk trading status.
7. 변동성·손절 거리 (ch16, ch03): ATR% ≤ 5 and the first structural stop candidate within 10 % of the close.

Checks (universe composition, session dates, split detection, ingest plan, pacing, funnel stages, version spans): `npx tsx scripts/check-universe.ts`.

**Watch list and holdings (privacy)**: they are always kept in the price store, and in the owner's views (portfolio; `/screener` when signed in) a watch/held stock outside the universe is ranked against the universe and run through the funnel, marked (관심·보유). They are **not** added to the public cached snapshot, breadth, RS percentiles or the decision log, so personal symbols never reach a shared cache and the recorded population stays the published universe.

## Stage 10: holiday calendar, A–F duration, saved funnel cutoffs, chart facts (가정값 v6)

Chart layer, following `docs/chart-lessons/README.md` item 17 (which also lists every chapter's [필수] items against the code and what cannot be built for lack of data).

- **Holiday calendar** (`data/calendar/market-holidays.json`, `src/lib/calendar/`): KRX (lunar 설·추석 via the Korean calendar in `Intl`, 대체공휴일, election days and 임시공휴일 as manual entries, 12/31 year-end closure, first-day 10:00 open, 수능 day 10:00–16:30) and NYSE (holidays with Saturday/Sunday observance, 13:00 early closes, manual closures such as 2025-01-09). Used by the market clock, 장중 잠정 detection, the price cron's expected session, the decision-record alert, derivatives expiries, event windows (±N trading days) and the Kiwoom sync schedule. Outside the covered years the code falls back to weekdays and the UI says "추정". **Yearly update** (December): `npm run holidays:update -- 2027 2028` regenerates the rule-based dates, keeps every `"source": "manual"` entry and the `exclude` list, and prints a checklist (KRX 연말 공지, 선거일·임시공휴일 고시, NYSE holiday page); `--check` compares without writing (part of `check:all`).
- **A–F type duration and transitions** (ch13): `maTypeHistory()` in `src/lib/ma-position.ts`; stock page card, screener column "유형 지속" and the "최근 5일 내 유형 전환" filter. Schema v12 adds `decision_snapshots.type_days` and `prev_type`; `/validation` groups returns by transition (B→A, …), falling back to consecutive records for older rows (gaps are not guessed).
- **Saved funnel cutoffs** (ch07, ch14): `/screener` → "설정에 저장" stores the cutoffs per market in settings (`settings.funnel`); layers are 가정값 < saved < query string. The `illiquid` wait flag keeps using the 가정값 so decisions do not depend on settings.
- **Decision changes in v6**: `stopDistance` (손절 거리 과대) when the structural stop the decision uses (pullback low, else last confirmed swing low) is missing or more than 15 % below the close; `tradingRisk` when the last session(s) had zero volume and an unchanged close (거래정지·체결 없음 추정). Recorded rows carry the version, so `/validation` keeps v5 and v6 apart.
- **Chart facts** (`src/lib/chart-facts.ts`, stock page): box/breakout state with confirm, invalidation and resistance prices; last candle (opening vs full gap, body vs the 20-candle average, pattern questions, KRX limit, ±30 % data check); high-volume day markers on the chart and what followed; conflicting evidence; leadership (지속 주도 / 단기 이벤트성, also on the screener and picks), 52-week range position, ADX(+DI/−DI), Bollinger %B and bandwidth rank as descriptions only. RS table shows the absolute return beside RS ("RS≠수익"). The calculator adds slippage scenarios, the break-even win rate p* = L/(G+L) and the order value as a share of the 20-day median trading value. Sectors show the top member's share of trading value; the regime card shows the A–F distribution.
- Checks: `npx tsx scripts/check-calendar.ts`, `scripts/check-chart.ts`, or everything at once with `npm run check:all`.

## 강한종목발굴 (`/strong`, Korea, outside the book)

`src/lib/strong/`: a daily list of stocks that beat the market with a volume increase and a breakout, after 임감독's videos. Version tag `강한종목 가정값 v1` (`STRONG_ASSUMPTIONS_VERSION`). It reads the snapshot's confirmed bars and never changes A–F types, wait flags or 매수 검토/관망/배제.

**추천종목과 강한종목발굴은 별개 전략, 상호 필터 금지.** They share the population and the bars, nothing else: neither list filters, ranks or explains the other (`check-strong.ts` fails if one imports or cites the other).

- **Required (5)**: trading value ≥ 1.5× the mean of the 20 sessions before; 5- and 20-session return above the stock's index (코스피 or 코스닥, matched by date); close above a rising 5-day average; close above the highest close of the previous 20 sessions.
- **Reference (3)**: daily excess ≥ 3%p; foreign net buying over 5 sessions (from the Kiwoom worker, below; **미확인** without a value, and then it does not count as met); 초기 후보 when the close is within 50% of the 60-session closing low, else 늦음 (a label, not a filter).
- **List**: 대형 (≥ KRW 5T) and 중소형, up to 15 each, more signals first, then the stronger day. Trading value is close × volume, as elsewhere in this app.
- **Foreign flows**: after 18:20 KST the worker asks Kiwoom (`ka10059`) once per candidate and stores the 5-session net in `stock_foreign_flows`. The page and the day's record are then re-ranked with it; a value never adds or removes a candidate. Missing sessions or a failed lookup stay 미확인.
- **Daily record**: the KR decision cron also writes every candidate of the confirmed close to `strong_snapshots` (schema v16: symbol, rank, tier, signals, 가정값 version, universe; one set per date, replaced on a re-run). `/validation` compares the listed stocks with the population's mean over 5, 20 and 60 trading days, with N, per version.
- **Themes**: `data/themes/kr.json` (`manual` = hand-written, `auto` = holdings of 16 theme ETFs), else the 업종. Not the reason a stock rose. `/strong` shows the source and date and warns when the date is more than 30 days old.
  - Refresh (monthly): `NODE_USE_ENV_PROXY=1 npx tsx scripts/update-themes.ts` (`--dry` only prints the changes), look over the printed changes, run `npm run check:all`, commit. It downloads the ETF holdings from the source repository named in the file, rewrites `auto` and the date, keeps `manual`, and refuses a broken or much smaller source.
  - By hand, when the source is gone: save a holdings file in the same format and pass `--file=<path>`, or edit `auto` in the JSON and set `asOf` to the date you checked it. `manual` is always edited by hand.
- **Record** (2026-09-11 ~ 12-24, measured outside this app): 16 of the 24 stocks from the videos were listed; the list trailed the average of its population by 0.8%p after 5 sessions and 2.9%p after 20. Not a validated signal.
- Snapshots stored before this existed have no `strong` field; the page says so until the next build. Checks: `npx tsx scripts/check-strong.ts` (rules) and `scripts/check-strong-store.ts` (record and flows on an embedded database).

## Events and disclosures (outside the book)

`src/lib/events/` collects facts the chart cannot show; it never changes A–F types or indicators. Its own assumptions carry `EVENTS_ASSUMPTIONS_VERSION` (`이벤트 가정값 v1`: 30-day DART lookback, 45-day horizon, the title keyword lists).

- **Korea**: DART OpenAPI (`DART_API_KEY`): `corpCode.xml` maps the stock code to DART's corp code. It is a ~3.6 MB zip that takes minutes to download from a US region, so the weekly `/api/cron/dart-corp` stores it in `dart_corp_codes` (schema v13; by hand: `scripts/refresh-dart-corp.ts`) and pages only read that table (missing table = 공시 미확인). `list.json` returns the last 30 days of filings. Titles are classified as 실적(잠정실적·손익구조 변동), 유상증자, CB/BW(EB 포함), 최대주주 변경, 주식담보 (only when the title says 담보; pledges inside 대량보유 reports are not read), 거래소 조치, 기타. DART has no future schedule, so upcoming dates come from the research notes only.
- **US**: no free keyless earnings calendar was found (Yahoo's calendar endpoints need a session crumb, its chart API returns no earnings, Naver has none). With `FINNHUB_API_KEY` (free plan) the Finnhub earnings calendar is used (status "일부 확인": dilution filings stay unchecked); without it, only the dated `events` of `data/insights/us.json` that name the symbol, labeled "리서치 노트(에이전트 작성)".
- **KRX risk groups**: 거래정지 (Naver per-stock trading status) and 관리종목 (Naver's 관리종목 lists) are automatic; 우선주 from the code's last character; 신규상장 = fewer than 200 confirmed bars. 투자주의·경고·위험 has no free source and stays "미확인" with KIND/DART links.
- **Defaults**: no key, a failed request or a missing mapping gives **공시 미확인**, never "no events". Each source is cached per day (`'use cache'` keyed by date) and failures are not cached.
- **Chart layer reads it** (ch25 #9, ch16; `가정값 v3`): a 실적 or major filing within ±3 trading days of the last confirmed close raises the `event` wait flag (재검토: 이벤트 이후 종가 확인); 거래정지·관리종목·투자위험 → 배제; 투자경고 → 관망 (`tradingRisk`); ATR% at or above the universe's 80th percentile with a major event within 10 trading days → a warning badge. Unknown coverage does not invent a wait reason, but a 매수 검토 then says "공시 미확인(통과 아님)". `decision_snapshots` stores the flags and the coverage (`event_check`, schema v4); `/validation` groups by it.
- **Screens**: 이벤트·공시 card on the stock page (facts / judgement apart, DART·KIND·EDGAR links), upcoming events of open positions on `/portfolio`, event and risk badges in the screener and picks.

Checks: `npx tsx scripts/check-events.ts`.

## Macro context, risk budget and the pre-market note (outside the book)

Stage 3 of the outside layer. Every threshold below is a 가정값 tagged `RISK_BUDGET_ASSUMPTIONS_VERSION` (`위험예산 가정값 v1`, `src/lib/risk-budget/version.ts`); changing a number means a new version. Nothing here changes A–F types, wait flags or 매수 검토/관망/배제: the layer only *reads* the market stage. Checks: `npx tsx scripts/check-risk-budget.ts`.

- **Macro context card** (home, both markets; `src/lib/macro/`): US 10Y (`^TNX`) and 2Y (Naver bond page `US2YT=RR`, ~300 sessions; Yahoo's `2YY=F` returns one bar or a few months at random), dollar index, USD/KRW, HYG/IEF and HYG/LQD (credit-spread proxies: ETF price ratios, not spreads), copper/gold, WTI, VIX. For each: position vs its 20/60/200-day averages, 1/4/12-week change (yields in bp, others in %), 1-year percentile (252 sessions). Facts only, no direction words. Ratios use only dates both legs have; FX weekend stubs are dropped.
- **Context flags**: 신용 스트레스 = HYG/IEF below its 60-day average and 4-week change ≤ −1.5%; 달러 급등 = USD/KRW 1-week ≥ +1.5% or 4-week ≥ +3%; 금리 급변 = |10Y 1-week| ≥ 20bp or |4-week| ≥ 40bp. Each shows its rule and the observed numbers; missing data is 미확인, never "off".
- **Risk budget** (`src/lib/risk-budget/`): per index (S&P 500; 코스피200 and 코스닥 separately) the stage sets a level (적극 → 정상 100%/1.0×, 축소 → 70%/0.7×, 보류 or unknown → 방어 50%/0.5×); one raised flag steps down once, two or more → 방어; high volatility (VIX ≥ 25, Korea: benchmark 20-day realized ≥ 25%/yr) steps down once. Outputs per account and currency: max gross exposure (% of equity), per-trade risk = account rule × multiple, open-risk ceiling = account rule × multiple. The connection table is shown on `/portfolio`.
  - **일반-시스템**: the position calculator and the plan form start from the multiplied risk %, show the largest quantity inside the budget and warn when the trade exceeds the per-trade, open-risk or exposure limit.
  - **일반-장기**: comparison only (current exposure vs the budget).
  - **IRP**: the stage target is unchanged; the flags are shown next to it on `/irp`.
- **Daily record**: the decision cron (`/api/cron/record-decisions`) also writes `risk_budget_snapshots` (schema v5: one row per trade date, market and index; confirmed closes only, same skip/overwrite rules as `decision_snapshots`). `/validation` shows 5/20/60-day index returns after each budget level and each flag count.
- **장전 3문장** (Korean home, `src/lib/premarket/`): the previous US session's indexes (SPY/QQQ/IWM), the two strongest and weakest sector ETFs vs SPY (11 SPDRs, SOXX, LIT), and the Korean sectors linked to them by the editable `US_KR_LINKS` table. Before the KRX session they are 확인 대기; once Korea trades, a linked sector ETF that beats/trails KODEX 200 by ≥ 0.3%p in the expected direction is 확인, the opposite 불일치, in between 불분명 (intraday values marked 장중 잠정).

## Futures, options and foreign flows (`/derivatives`)

`src/lib/naver.ts` fetches from Naver's mobile stock API (`m.stock.naver.com`, free, no key, unofficial; futures 20 min delayed). KRX's data portal now requires a login, and Yahoo has no Korean derivatives or flow data. `src/lib/derivatives.ts` does the analysis, following chapters 17–18 of the book:

- Foreign net buying in KOSPI200 futures (contracts) and the KOSPI cash market (KRW 100M) over **fixed 5- and 20-day windows**, with streak, buy/sell day counts, the largest single day and its share of the total, and whether today is a sign flip or just a smaller number.
- KOSPI200 cash index position (SMA 20/60/200, A–F type) first, futures after.
- Futures − cash **close difference**, labeled as not a same-time basis (cash closes 15:30, futures 15:45); roll days (new front contract) are marked and not compared.
- An observation / hypothesis / "what we don't know" reading. Open interest, option OI, implied volatility (VKOSPI) and the theoretical price have no free source, so they are listed as unknown rather than guessed.
- Program trading (today only) is shown separately and never added to investor flows. Nothing here feeds the stock scores.
- Expiry calendar: monthly options (2nd Thursday), quarterly futures/options expiries, and weekly options (Mon/Thu). A KRX holiday (lunar 설·추석 and substitute holidays included, from the holiday calendar) moves an expiry to the previous trading day; outside the calendar's years only the fixed solar-date closures are applied.
- Naver's futures investor numbers carry no unit; they are read as contracts (by size), and the UI says so.

Past days' flows are cached long-term per day, and the page re-fetches every minute or so.

## Agent research notes (optional)

The dashboard reads `data/insights/us.json` and `data/insights/kr.json` (one per market) from GitHub (`main`) at runtime and shows them in the research notes panel on the home tab. The numbers never depend on them.
A scheduled Claude task rewrites both files twice a day, at 07:13 KST (after the US close, before the KRX open) and 19:13 KST (after the KRX close, before the US open): it researches news, earnings dates and sector catalysts, then commits the files to `main`. Any other script can write them in the same format.
Format (`src/lib/insights.ts`):

```json
{
  "generatedAt": "2026-12-21T07:00:00+09:00",
  "summary": "One-paragraph market summary",
  "marketNotes": ["..."],
  "sectors": [{ "sectorId": "tech", "view": "bullish", "note": "..." }],
  "stocks": [{ "symbol": "NVDA", "sentiment": "bullish", "note": "...", "catalysts": ["Earnings 2/25"] }],
  "events": [{ "date": "2026-12-23", "title": "PCE inflation", "symbols": [] }],
  "sources": [{ "title": "...", "url": "https://..." }]
}
```

`sectorId` values are the `id`s in `src/lib/universe.ts` and `src/lib/universe-kr.ts`.
The agent commits the files to `main`. They are not part of the deployed bundle: the site fetches them from `raw.githubusercontent.com` through one shared cache (30 minutes; the 새로고침 button skips it), so about two requests an hour per market, and none to the rate-limited GitHub API. A push that changes only `data/insights/` does not redeploy the site (`ignoreCommand` in `vercel.json`) or build the phone app. A failed fetch shows an empty panel, never an error.

## Private operations: portfolio, IRP, plans, journal (`/portfolio`, `/exposure`, `/irp`, `/plans`, `/journal`, `/settings`)

The owner's side of the one-person investment firm. Trade-level rules follow 「차트로 결정한다」 (ch02, ch03, ch16, ch26–ch28, ch30); the IRP allocation is outside the book (see Analysis scope).

- **Accounts**: `irp` (IRP, KRW only), `general-long` (일반-장기) and `general-system` (일반-시스템). Each account keeps a KRW and a USD balance (equity, cash) and its own risk rules (risk per trade, max open risk, max position weight, max stop distance — all 가정값). Plans, positions and journal trades carry an `accountId`; risk budgets, weights and open risk are computed per account and currency. **통합 순자산** on `/portfolio` adds all accounts in KRW at the hand-typed USD/KRW rate, using the IRP's priced holdings when they exist.
- **Migration**: settings saved before accounts existed (one KR and one US balance plus top-level risk rules) become the `general-system` account (KR → its KRW balance, US → its USD balance, the rules → its rules). Existing plans, positions and trades get `account_id = 'general-system'` (schema v3). JSON backups from before v3 still import the same way; new backups add `irpProducts` and `irpDcaPlans` (and, from v8, `etfLookthrough` manual lists).
- **설정 (`/settings`)**: balances and risk rules per account, the USD/KRW rate (consolidated totals only), ATR comparison multiple, sample-size threshold, fees/tax/slippage per market. Every default is an illustrative assumption, labeled 가정값. JSON export/import of all personal data. The daily records (decisions, risk budget, 강한종목, foreign flows, gate, applied broker orders) have their own paged export/import (`src/lib/records-backup.ts`, `/settings/records`): import only adds missing rows. Moving to another database needs both files.
- **포트폴리오 (`/portfolio`)**: 통합 순자산, one card per account and currency, open (long) positions with current price, unrealized P/L, R multiple against the initial stop, distance to stop, open risk per position and per account vs the limit, weight vs the limit, and warnings (no stop, stop lowered vs plan, position taken without a plan, stop hit, within 1 ATR of the stop). Stop changes are kept as a history; lowering a stop needs a reason. Close or partially close a position to record a realized trade in the journal. Also hosts the watchlist and a position calculator.
- **매매계획 (`/plans`)**: pre-buy plan card with the 7-step checklist (market → breadth → sector → RS → MA position → stop/size → execution), entry, max entry, structural stop and its reason, targets, size from the calculator, invalidation, cancel conditions, scenarios, and a decision (매수 검토 / 관망 / 배제). A plan only becomes 실행 대기 when everything is filled and nothing is 미확인; it is converted to a position with the actual fill, which recomputes the risk.
- **매매일지 (`/journal`)**: realized trades (all accounts or one, via the account filter) with planned vs realized R, entry/exit reasons, process flags (plan, risk, execution, record), mistake category, tags and a free-text review. Statistics never show the win rate alone: payoff, expectancy `E = p·G − (1−p)·L − costs` (P/L is net of costs), break-even win rate `p* = L/(G+L)`, max drawdown and the gain needed to recover `d/(1−d)`, equity curve, R distribution, and a small-sample warning (n < 30 by default, 가정값).
- **IRP 배분 (`/irp`)**: see below.
- **키움 연동 (`/broker`)**: sync status of the 일반-시스템 account with Kiwoom; see below.
- **판정 사후 성과 (`/validation`)**: checks whether the app's 매수 검토 / 관망 / 배제 decisions were right (ch29). See below.
- **Position calculator** (`src/components/portfolio/position-calculator.tsx`): structural stop first, `qty = floor(risk budget ÷ (entry − stop))` capped by cash and the weight limit, using the chosen account's balance and rules (default 일반-시스템), ATR(14, Wilder) only for comparison, R:R to the first target, chase warning and refusal when the stop is too far. Risk math lives in `src/lib/risk.ts` (checks: `npx tsx scripts/check-risk.ts`).

### Holding and exits (chart layer) and the 보유 판단 카드 (outside the book)

- **Stop candidates** (ch03, `src/lib/exits/rules.ts`): last confirmed swing low, bottom of a breakout zone (the prior 60-session closing high, broken within the last 20 sessions and still held), SMA20/60 minus a 1% buffer; ATR × 2 only for comparison. Shown in the decision card's 6th step, the position calculator and the plan form.
- **계획서 만들기** on the stock page's decision card opens `/plans/new?symbol=…&from=chart`: entry = last confirmed close, stop = first structural candidate (or the pullback low), target = first resistance (last swing high or 52-week closing high), quantity = the risk-budget size, R:R shown; checklist notes are filled with observed facts and every state stays 미확인.
- **Exit criteria per position** (ch27): initial stop, trailing mode (스윙 저점 추적 = ratchet over confirmed swing lows after entry, never lowered / 20·60일선 종가 이탈; ATR line shown for comparison only), invalidation in words, targets, time review after N trading days (no default; example values 가정값). Status on the confirmed close: **유지 / 재검토 / 청산 기준 도달** — never "매도 신호", and nothing places an order. Review reasons: intraday touch with the close above, within 1 ATR, first target reached, time review, close below the 20-day line in swing mode, swing structure 하락/약화. Gap risk: the last year's opening gaps (max, top 5%, worst down gap) and the fill they imply: 손절가 ≠ 체결가 (KRX ±30% limit noted). On the stock page the owner (signed in) sees the stop, trail and first target drawn on the chart.
- **보유 판단 카드** (outside the book, `src/lib/hold/rules.ts`, `HOLD_ASSUMPTIONS_VERSION`): for 일반-장기 holdings (e.g. 셀트리온) — the owner's reason, "무엇이 깨지면 다시 판단할지" sentence and check cycle, plus optional chart conditions (200일선 종가 이탈, F형 전환, 60일선 하향 전환, 60일선 종가 이탈, 직전 스윙 저점 이탈, 스윙 구조 하락). Conditions only read chart-layer outputs and are listed as observed facts next to (not mixed with) the owner's judgement; a met condition means 다시 판단할 때. Shows the next check date, single-stock weight vs the account limit and the exposure against the risk budget's ceiling.
- **Alert events** (`src/lib/alerts/`): `holdingAlerts(evals)` turns the evaluated holdings into events (청산 기준 도달, 재검토, 보유 판단 조건 충족, 점검일) with a stable key per position, kind and date; `loadHoldingAlerts()` computes them from the DB for the notification stage. The same list is shown on `/portfolio`.
- Schema v6 adds `positions.exit_plan` and `positions.hold_card` (jsonb). Checks: `npx tsx scripts/check-holding.ts`.

### IRP allocation (`/irp`)

Outside the book: an allocation layer with its own assumptions (`IRP_ASSUMPTIONS_VERSION`, editable on the page). Code: `src/lib/irp/rules.ts` (pure, checked by `npx tsx scripts/check-irp.ts`), `store.ts`, `state.ts`, `balance-source.ts`; actions in `src/app/irp-actions.ts`.

- **Buyable products**: KRX-listed ETFs (by code) and unlisted products valued by hand (예금, 펀드). Each has an asset class for the target mix (국내주식 / 미국주식 / 채권 / 안전자산) and a risk/safe class for the risk-asset ceiling, set by the owner (e.g. 채권혼합형 or TDF per the plan's rules). Leveraged, inverse and futures-based products are refused at registration, both by the declared structure and by the name (레버리지, 인버스, 선물, 2X…), and are skipped when importing a backup.
- **Current weights**: holdings × last price (or the entered value) + cash (counted as 안전자산). Risk-asset weight vs the ceiling (default 70%), room left in KRW, a warning within 5%p of the ceiling and an alert above it.
- **Stage-adjusted target**: the book's market stage (KOSPI 200 and S&P 500, confirmed closes) maps to a risk-asset target (적극 70 / 축소 60 / 보류 50, 가정값), weighted by the KR/US shares of the strategic mix and capped at the ceiling; the ratios inside risk (국내/미국) and inside safe (채권/안전자산) follow the strategic mix. A stage that could not be loaded counts as 보류.
- **Rebalance draft**: only classes more than ±3%p (가정값) from target; sells first, then buys funded by cash, sells and an optional new contribution, never pushing risk assets over the ceiling; whole shares at the last price, unlisted products by amount; orders under 100,000원 (가정값) dropped. The owner places the orders; nothing is sent to a broker.
- **Split investment (분할 투입)**: total, rounds, interval (weekly / 2-weekly / monthly). Each round suggests base × speed, where speed comes from the stage (적극 1.0 / 축소 0.7 / 보류 0.4, 가정값, weighted like the target); what a slow round leaves out is carried forward and stretches the schedule (no catch-up). Executed rounds are recorded with the actual amount.
- **Balances** are entered by hand for now (`manualIrpSource`). `IrpBalanceSource` in `balance-source.ts` is the seam for a broker adapter (e.g. 한국투자증권 Open API 연금 잔고 조회): it returns cash and holdings read-only, and holdings that match no registered product are listed as unregistered instead of being guessed.

### Consolidated view: exposure, look-through, concentration (`/exposure`)

Outside the book: portfolio concentration and risk across the three accounts. Every threshold is a 가정값 tagged `PORTFOLIO_ASSUMPTIONS_VERSION` (`포트폴리오 가정값 v1`, `src/lib/exposure/settings.ts`); changing a number means a new version. The layer reads positions, balances, prices and the risk budget (which reads the market stage) and changes none of the chart layer's outputs. Code: `src/lib/exposure/rules.ts` (pure, checked by `npx tsx scripts/check-exposure.ts`), `lookthrough.ts` (source + store), `state.ts` (loader); actions in `src/app/exposure-actions.ts`. `/portfolio` shows a one-line summary that links here.

- **Holdings**: open positions (quantity × last price; USD × the settings rate), IRP products (as on `/irp`), cash per account and currency, and the **미등록 잔고** = account equity − cash − registered positions (kept as 미분류, never guessed). Toggle 3개 계좌 합산 / one account (`?acct=`).
- **Effective exposure** by stock, sector (one GICS-level taxonomy for both markets; app sector → GICS mapping is a 가정값, e.g. 2차전지 → 산업재), country and currency, each split into 직접 and ETF 경유. Currency is the effective one: an unhedged foreign ETF counts in the foreign currency, a hedged one ((H)) in KRW; the trading currency is shown next to it. 위험/안전: stocks risk, cash safe, ETFs by their asset mix (equity·other risk, bond·cash safe), unlisted IRP products by their registered class.
- **ETF look-through sources** (researched 2026-12): Naver `m.stock.naver.com/api/stock/{code}/etfAnalysis` gives KRX-listed ETFs' top 10 (Korean equity: code + weight; foreign and bond ETFs: names only) plus asset, country and sector breakdowns; it has no full holdings list and no constituent 기준일, so its performance reference date is used and labelled. It answers 404 for a stock, which is how ETFs are told apart. Issuer PDFs and the KRX PDF are not reachable from the app (login / network). Fallback: the owner enters the top 10 by hand with a 기준일 (overrides the constituent list, breakdowns stay from Naver); value outside the listed constituents is shown as 상위 10 밖, not spread. Stored in `etf_lookthrough` (schema v8), refreshed once a day per held ETF; a list older than 30 days (가정값) is flagged. Manual lists are part of the JSON backup.
- **Concentration** (가정값): single stock 15% (effective, direct + via ETFs), single sector 35% (bond, cash, 미분류 excluded), single foreign currency 60%, KRW 100% (= none); 근접 from 80% of a limit. A deliberate overweight (e.g. a long-term holding like 셀트리온) can be marked **사용자 예외** with a reason: it stays in every list, marked, never hidden.
- **Correlation**: 60-session daily returns of the held stocks and ETFs, pairwise on common dates (≥ 40), groups linked at ρ ≥ 0.7 shown with their combined weight. KR/US pairs are not simultaneous (noted).
- **Whole-portfolio risk**: open risk (entry − stop) × qty summed across accounts vs the budget Σ equity × max open risk % (after the market-stage multiple); the worst 20-session window of the last 2 years applied to today's holdings with each instrument's actual return (USD assets also × the KRW/USD move), labelled 추정, with unpriced products left out and listed; KRW value change for ±10% in KRW/USD on the effective foreign exposure.
- **Alerts** (`src/lib/alerts/concentration-alerts.ts`): `concentrationAlerts(findings, date)` → 한도 초과 (high) / 근접 (medium) events with a stable key per kind, bucket and day; an exception lowers the severity one step but the event is kept and marked. `loadConcentrationAlerts()` computes them on all accounts.

### Kiwoom sync for 일반-시스템 (`/broker`, `worker/`)

Outside the book: broker plumbing. Thresholds are 가정값 tagged `BROKER_ASSUMPTIONS_VERSION` (`연동 가정값 v2`, `src/lib/broker/rules.ts`; v2 adds the timing and limits of the foreign-flow lookup). Nothing here changes chart-layer outputs. **Orders are never sent automatically.**

- **Split**: Kiwoom's REST API only answers from a registered fixed IP, so a separate worker (`worker/`, `npm run worker`) runs on that server and writes to the same Postgres. The web app (Vercel) holds no Kiwoom keys; `/broker` only reads what the worker stored and can leave a "sync now" request. Setup, IP registration, env vars, systemd/pm2 and key handling: [`worker/README.md`](worker/README.md).
- **Worker**: keys from env only (`KIWOOM_APP_KEY`, `KIWOOM_APP_SECRET`, `KIWOOM_ACCOUNT`, `KIWOOM_MODE=mock|real`; mock → real is that one line). Token issue/refresh/revoke, serialized calls with a minimum spacing, retries with backoff on 429/1700/5xx/network (never for orders), one token re-issue on 8005, `cont-yn`/`next-key` paging, JSON logs with secrets scrubbed. Schedule: every `SYNC_INTERVAL_MIN` (10) minutes in the KRX session, plus 15:45 and 18:15 KST; 강한종목 foreign flows once after 18:20.
- **Sync** (`kt00001` 예수금, `kt00018` 잔고, `ka10076` 당일 체결; field mapping in `worker/kiwoom/tr.ts`, to check against the official guide with `npm run worker -- check`): the 일반-시스템 KRW balance becomes 추정예탁자산 / D+2 추정예수금; per broker order only the not-yet-applied cumulative fill is applied (`broker_orders`, one transaction with the position/journal change). A buy opens a position from the code's 실행 대기 plan (stop and targets carried over, plan → 체결됨), else adds to the same order's position, else creates a position without plan or stop. A sell closes positions oldest first and writes a journal row tagged `키움 자동` with the reason and review left for the owner. Fees and tax come from the fill, else the settings' rates, marked 추정. US: not synced (mock is KRX only and no REST overseas TR was confirmed); shown as 미지원.
- **Reconciliation and alerts** (`src/lib/alerts/broker-alerts.ts`, `loadBrokerAlerts()`): 앱에 없는 보유 (계획 없는 매수), 수량 불일치, 앱에만 있는 포지션, 손절가 미설정, 계획 없는 매수; 동기화 멈춤 when no success since it was expected (session: 30 min; after a close sync: 30 min grace; worker heartbeat: 5 min) and 동기화 실패.
- **Order drafts**: each 실행 대기 일반-시스템 plan becomes a copyable draft (code, 매수, qty, limit = entry rounded down to the KRX tick, stop reservation as a 스톱지정가 with the limit 5 ticks below, kt10000 bodies for reference) only if per-trade risk, open risk and exposure pass the risk budget and the account's weight, stop-distance and cash limits; an unloadable budget or a holding without a stop refuses the draft. The worker's order API (`worker/kiwoom/orders.ts`) refuses unless `ORDER_EXECUTION_ENABLED=true`, and it stays off in this stage.
- **Mock vs real**: rows the worker creates carry `broker_mode`; mock sync only touches mock rows. "모의 데이터 정리" removes them, puts plans back to 실행 대기 and restores the pre-mock balance; real mode refuses to sync while mock rows remain.
- Schema v9: `broker_state`, `broker_runs`, `broker_orders`, `positions.broker_mode`, `trades.broker_mode`. Checks: `npx tsx scripts/check-broker.ts` (pure) and `npx tsx scripts/e2e-broker.ts` (fake Kiwoom server + embedded DB, the whole flow).

### Decision record and after-the-fact performance (`/validation`)

The first step toward validating the rules (ch29): the decisions are recorded every trading day so that their outcomes can be measured later, instead of being judged from memory.

- **Recording** (`src/lib/decision-log.ts`, table `decision_snapshots`, schema v2): one row per (trade date, market, symbol) with the confirmed close, decision (`review`/`wait`/`exclude`), wait-flag ids, A–F position type, reference score, the stock's market stage, sector id and `ASSUMPTIONS_VERSION`. The trade date is the last confirmed bar's date in the market's own time zone. The analysis is rerun uncached (`computeSnapshot`); if any bar is 장중 잠정, nothing is stored. Re-running on the same trading day overwrites (upsert); if the last confirmed bar is older than today (weekend, holiday, provider lag) and that date is already recorded, the run is skipped. Stocks whose last bar is older than the others (halted) are left out.
- **Cron** (`vercel.json`): `GET /api/cron/record-decisions?market=kr` at 07:30 UTC Mon–Fri (16:30 KST, after the KRX close) and `?market=us` at 22:00 UTC Mon–Fri (07:00 KST, after the NYSE close). Vercel sends `Authorization: Bearer $CRON_SECRET`; the route refuses everything else (503 when `CRON_SECRET` is unset) and `src/proxy.ts` lets `/api/cron/*` through without a login session. Run it by hand with `curl -H "Authorization: Bearer $CRON_SECRET" "https://<host>/api/cron/record-decisions?market=kr"` (no `market` = both; `&force=1` re-records an already recorded older date).
- **Page** (`src/lib/validation.ts`, pure and checked by `npx tsx scripts/check-validation.ts`): returns over 5, 20 and 60 trading days after the record date (close to close, the h-th benchmark session as the end date) and excess return over the stock's benchmark (KOSDAQ stocks vs KOSDAQ, price index, no dividends). Mean, median, N and the count with excess > 0, grouped by decision, wait flag (관망 only; a row with several flags is in each), A–F type, market stage and 가정값 version. A horizon that has not elapsed is 미도래 and a missing price is 결측: counted, never estimated or interpolated. N below the sample threshold (settings, default 30, 가정값) shows 표본 부족, and every figure carries 가정값·미검증.
- Limits shown on the page: close-to-close is not executable (a T-close signal fills at T+1 at the earliest), no costs, daily records of the same stock overlap and are not independent, and the tracked universe is today's constituents (survivorship bias), so the status stays 검증 미완료.

### Setup

| Variable | Required | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | On Vercel | Postgres connection string (Neon, Vercel Postgres, Supabase…). Tables are created automatically on first use. |
| `APP_PASSWORD` | No | If set, the **whole site** (market pages included) requires logging in at `/login` (`src/proxy.ts`); private server actions also check the session themselves. |
| `CRON_SECRET` | For the crons | Any long random string. Vercel Cron sends it as `Authorization: Bearer …` to `/api/cron/*` (prices, universe, record-decisions, gate, dart-corp); without it they refuse to run. |
| `DART_API_KEY` | No | DART OpenAPI key (free, opendart.fss.or.kr) for Korean disclosures. Without it every Korean stock shows 공시 미확인. |
| `FINNHUB_API_KEY` | No | Finnhub key (free plan) for US earnings dates. Without it only research-note dates are shown and coverage stays 미확인. |
| `AUTH_SECRET` | With `APP_PASSWORD` in production | Any long random string; signs the session cookie (`openssl rand -base64 32`). |
| `ALERTS_TOKEN` | For push alerts | Any long random string, different from the others. Read-only token for `/api/alerts` only (see below); without it the route returns 503. |

- **Without `APP_PASSWORD` there is no login**: anyone who has the URL can read and edit the portfolio, plans and journal. Set `APP_PASSWORD` and `AUTH_SECRET` if the deployment URL may be shared.
- **Database on Vercel**: Vercel project → Storage → Create Database → Neon (Postgres) → connect it to the project. The integration adds `DATABASE_URL` (the pooled URL is fine; the client disables prepared statements for poolers). Redeploy after adding variables. Elsewhere (Neon console, Supabase) copy the connection string into `DATABASE_URL`.
- Without `DATABASE_URL` on Vercel the private pages show a setup notice instead of failing. Locally (no `DATABASE_URL`, not on Vercel) data is stored in an embedded Postgres (PGlite) under `.data/pglite` (git-ignored; override with `PGLITE_DIR`).
- Personal data is always read at request time and never put in a shared cache.
- **After the first deploy** (schema v7): run `scripts/refresh-universe.ts` and `scripts/backfill-prices.ts all` against the production `DATABASE_URL` once (or let the price crons backfill over a few days); until the store has bars the analysis falls back to the core stocks.

## Alerts feed for push notifications (`/api/alerts`, outside the book)

Stage 8. A Claude scheduled task reads this endpoint and sends its `text` as a Claude app push; the app itself sends nothing. Every threshold is a 가정값 tagged `ALERTS_ASSUMPTIONS_VERSION` (`알림 가정값 v1`, `src/lib/alerts/rules.ts`). Alerts only *read* chart-layer outputs (decisions, A–F types, wait flags, market stage); they never change them, and "매수 검토", "기준 도달" or a type change is never worded as a buy/sell signal.

**Access.** `GET /api/alerts?token=$ALERTS_TOKEN` (or `Authorization: Bearer …`), compared in constant time. `src/proxy.ts` lets exactly `/api/alerts` through without a login; no other route accepts the token, so it can read alerts and change alert status, nothing else. Unset `ALERTS_TOKEN` → 503. Treat the URL as a secret (it carries the token).

**Privacy.** Alerts carry stock names, conditions, prices and weights (%) only: never amounts, balances or quantities. Broker reconcile texts (share counts) are replaced, the 보유 판단 카드's own words are not copied, and outside error strings pass through a mask (`noAmounts`). `scripts/check-alerts.ts` asserts it.

**What is checked** (`src/lib/alerts/collect.ts`, each section isolated with a 40 s timeout; a section that fails is reported as 알림 점검 실패 and its open alerts are not resolved):

| Section | Alert | 중요도 |
| --- | --- | --- |
| 보유 종목 (ch27, 보유 판단 카드) | 손절·추적 청산선 도달 / 청산 재검토 / 보유 판단 조건 충족 / 점검일 | 긴급 / 주의 / 주의 / 참고 |
| 집중도 (portfolio 가정값) | 종목·섹터·통화 한도 초과 / 근접 (사용자 예외는 한 단계 낮춤) | 긴급 / 주의 |
| 키움 동기화 | 동기화 멈춤 / 실패 / 잔고 대조 | 긴급 / 주의 / 대조 항목별 |
| 관망 종목 (관심종목 + 관망 계획서) | 기록된 판정이 관망 → 매수 검토 (재검토 조건 충족) / 관망 사유 일부 해제 | 주의 / 참고 |
| 시장 단계·위험 예산 | 지수별 단계 또는 예산 수준 변화 (`risk_budget_snapshots` 최근 2일): 하향 / 상향 | 주의 / 참고 |
| IRP | 위험자산 비중 ≥ 67% 근접 / 한도(설정, 기본 70%) 초과 | 주의 / 긴급 |
| 실적·공시 | 보유 종목의 예정 실적·주요 이벤트 D-3 ~ D-day, 하루 안의 새 주요 공시 | 주의 |
| A–F 유형 (일반-장기) | 마지막 확정 종가의 유형이 직전 종가와 다름 (예: 셀트리온 B → D) | 주의 |
| 가격 저장소 | 미백필(전부 → 기본 종목으로 대체 중 / 일부) · 확정 거래일 종가 지연 (장 마감 + 150분 후, 10% 이상 종목) | 긴급 / 주의·참고 / 주의 |
| 판정 기록 | 저장소에 있는 최근 확정 거래일이 `decision_snapshots`에 없음 (장 마감 + 210분 후; 휴장일은 새 봉이 없어 알리지 않음) | 주의 |
| 환경변수 | `DATABASE_URL`, `CRON_SECRET`, `APP_PASSWORD` 없음 (또는 `APP_PASSWORD`만 있고 `AUTH_SECRET` 없음) / `DART_API_KEY` 없음 | 긴급 / 주의 |
| 크론 | 작업·시장별 마지막 실행 실패 (`cron_runs`, schema v10: every authorized cron call is logged) | 주의 |
| 게이트 | 시스템 조건 충족↔미충족 전환, 목표 진행률 25/50/75/100% 구간, 다음 자본 단계 검토 가능 (see 전업 전환 게이트) | 미충족 전환·목표 도달 주의, 나머지 참고 |

Watched stocks outside the universe have no recorded decisions and are listed in `notes` instead. The expected session comes from the holiday calendar, so holidays raise no price-delay or decision-record alert; outside the calendar's years the price-delay alert falls back to "휴장일이면 무시".

**De-duplication** (`alert_events`, schema v10; `src/lib/alerts/state.ts`). One row per alert key: first/last detection, `sent_at`, `acked_at`, `resolved_at`. Keys of standing conditions carry no date (a concentration breach is one alert until it clears); one-day transitions (A–F change, 관망 → 매수 검토, budget change, price delay) carry the trade date. Each alert has a discrete `state` (e.g. near/over, the exit reasons); when severity or state changes, the alert is sent again. When a key is no longer detected and its section ran, it is resolved; if it comes back it is new.

```
GET /api/alerts?token=…                      detect + store; returns pending (to send) and active
GET /api/alerts?token=…&mark=sent            same, and marks this response's pending alerts as sent
GET /api/alerts?token=…&mark=sent&keys=a,b   marks only these keys as sent
GET /api/alerts?token=…&mark=ack&keys=a,b    확인: not sent again until the state changes
```

The phone app reads the feed with `?client=app` and the site's login cookie instead of the token (read only; `mark` still needs the token): the read is not recorded in `alert_feed_state`, so it cannot hide a stopped scheduled task. The app never marks alerts sent.

Response: `send` (anything pending), `text` (Korean, at most 5 lines, 긴급 → 주의 → 참고, overflow as "외 n건"), `pending`, `active` and `activeText`, `resolved` (last 24 h), `counts`, `marked`, `sections` (ok and time per check) and `notes`. Without a database only the environment check runs and nothing is de-duplicated.

Suggested scheduled-task flow: call with `&mark=sent`; if `send` is true, push `text` as is. (Or call without `mark`, push, then confirm with `&mark=sent&keys=…` from `pending`.)

Checks: `npx tsx scripts/check-alerts.ts`.

## Phone app (`mobile/`)

Desktop: use the site in a browser. Android: a React Native (Expo) app that opens the deployed site, with the phone's back button, outside links in the browser, an offline screen and optional background notifications from `/api/alerts`. It holds no analysis code or data. Setup, builds and limits: [`mobile/README.md`](mobile/README.md). Checks: `npx tsx scripts/check-mobile.ts`.

## 전업 전환 게이트 (`/gate`, outside the book)

Stage 9. A one-page scorecard for the decision to trade full time. Every threshold is a 가정값 tagged `GATE_ASSUMPTIONS_VERSION` (`게이트 가정값 v1`, `src/lib/gate/settings.ts`) and editable on the page. Nothing changes automatically: "증액 검토 가능" and "전업 전환 검토 가능" are labels only. Chart decisions are not read or changed here. Checks: `npx tsx scripts/check-gate.ts` (includes example data with a 10억 IRP deposit on PGlite).

**Net worth and cash flows** (schema v11)
- `account_equity_snapshots`: net worth per account and day, in KRW, written by `/api/cron/gate` (16:45 KST weekdays) or the 오늘 기록 button. IRP = priced products + cash when products are registered, else the settings balance; 일반-장기 = settings balance; 일반-시스템 = settings balance (updated by the Kiwoom sync). USD × the settings rate.
- `cash_flows`: 입금, 출금, 계좌 간 이체 (date, account, KRW amount, memo). External money is not profit: a 10억 퇴직금 IRP 입금 raises net worth by 10억 and profit by 0.
- Settings: pilot start date and start net worth per account (the value before any flow dated on the start day).

**Profit target** (owner goal: 3억 over all accounts)
- Profit = current net worth − start net worth − net inflow (입금 − 출금, flows from the start date to today). Per account, a transfer is − for the sender and + for the receiver; it cancels in the total.
- Progress = profit ÷ target, with the 25/50/75/100 % bands.
- Period return: Modified Dietz, R = (E₁ − E₀ − F) ÷ (E₀ + Σ wᵢFᵢ), wᵢ = remaining share of the period. Per account and for the total (external flows only). The formula is shown on the page.
- Contribution per account (IRP / 일반-장기 / 일반-시스템) is shown separately, so 셀트리온 or the market moving the long-term account is not mistaken for system skill.

**System account conditions** (일반-시스템, real trades only: Kiwoom 모의투자 rows excluded; a partial close is one row, as in the journal)

| Condition | Default (가정값) | How |
| --- | --- | --- |
| 실전 거래 수 | ≥ 30 | closed rows |
| 비용 차감 후 기대값 | > 0원/거래 | mean net P/L per trade (= p·G − (1−p)·L); bootstrap range (2,000 resamples, fixed seed, 95 %) and a normal-approximation interval are shown; "0을 포함" says skill and luck cannot be told apart |
| 최대낙폭 | ≤ 15 % | time-weighted index of the account's daily net worth with flows taken out (rₜ = (Eₜ − Fₜ) ÷ Eₜ₋₁), so a withdrawal is not a loss and a deposit does not hide one; with fewer than two snapshots, the start equity + realized P/L curve (labelled) |
| 규칙 준수율 | ≥ 90 % | a trade complies when it has a plan, an initial stop, no stop lowered without a written reason, and a finished review (mistake category + the four process flags); Kiwoom real-account "계획 없는 매수 / 앱에 없는 보유" count as extra violations |

Each row shows the current value, met / not met / 판단 불가, and the last 10 trades vs all (▲▼).

**Capital stages**: a table such as 1억:30 → 3억:60 → 6억:100 → 10억:150 (capital : minimum real trades, editable). The owner sets the current stage. When the next stage's trade count and the other three conditions are met, the row reads "증액 검토 가능".

**History and alerts**: `gate_snapshots` stores each day's conditions, progress and stage. The alerts feed compares today's live state with the last record before today: a condition turning 충족 ↔ 미충족, a progress band crossed (25/50/75/100 %), the next stage becoming reviewable, all four conditions met or lost. Percentages only, never amounts.

## Alerts page (`/alerts`)

Login-protected (운용 menu). Shows the open alerts as of the last detection (most severe first), the recent history of each alert (감지 · 전송 · 확인 · 해소), a 확인 button per alert and 모두 확인 (server actions, the same as `?mark=ack`), 지금 점검 (runs every check and stores the result without marking anything sent), and when the scheduled task last read `/api/alerts` and last marked alerts sent (`alert_feed_state`, schema v11). A feed not read for over 26 hours is highlighted.

## Operations checklist

**Environment variables** (Vercel → Settings → Environment Variables; see Setup for details)

| Variable | Needed for |
| --- | --- |
| `DATABASE_URL` | Everything private, the price store, crons, alerts |
| `APP_PASSWORD` + `AUTH_SECRET` | Login (set both if the URL may be shared) |
| `CRON_SECRET` | All `/api/cron/*` routes |
| `ALERTS_TOKEN` | `/api/alerts` (push alerts) |
| `DART_API_KEY` | Korean disclosures (else 공시 미확인) |
| `FINNHUB_API_KEY` | US earnings dates (else 미확인) |
| Worker only: `KIWOOM_APP_KEY`, `KIWOOM_APP_SECRET`, `KIWOOM_ACCOUNT`, `KIWOOM_MODE=mock\|real`, `DATABASE_URL` | The Kiwoom sync worker (`npm run worker`), never on Vercel |

**First deploy**

1. Add the variables above and redeploy. Tables are created on first use (schema v17).
2. Backfill once against the production database: `DATABASE_URL=… NODE_USE_ENV_PROXY=1 npx tsx scripts/refresh-universe.ts` then `… npx tsx scripts/backfill-prices.ts all` (or let the price crons backfill over a few days). With `DART_API_KEY` set, also call `/api/cron/dart-corp` once (or run `scripts/refresh-dart-corp.ts`) so Korean disclosures do not wait for Saturday.
3. Open `/alerts` → 지금 점검: the 환경변수 and 크론 rows should be clear.
4. Log in and fill `/settings` (accounts, balances, risk rules; optionally save funnel cutoffs from `/screener`).

**Crons** (`vercel.json`, all UTC, Mon–Fri unless noted; Vercel sends `Authorization: Bearer $CRON_SECRET`)

| Route | UTC | KST | What |
| --- | --- | --- | --- |
| `/api/cron/prices?market=kr&batch=1..4` | 06:40, 06:50, 07:00, 07:10 | 15:40–16:10 | KR daily bars |
| `/api/cron/record-decisions?market=kr` | 07:30 | 16:30 | KR decision record + 강한종목 list |
| `/api/cron/gate` | 07:45 | 16:45 | Account equity snapshot (`/gate`) |
| `/api/cron/prices?market=us&batch=1..4` | 21:10, 21:20, 21:30, 21:40 | 06:10–06:40 (+1) | US daily bars |
| `/api/cron/record-decisions?market=us` | 22:00 | 07:00 (+1) | US decision record |
| `/api/cron/universe?market=kr` / `us` | Sat 23:20 / 23:25 | Sun 08:20 / 08:25 | Universe refresh |
| `/api/cron/dart-corp` | Sat 23:35 | Sun 08:35 | DART corp code table (needs `DART_API_KEY`) |

The price routes skip holidays by themselves (expected session from the calendar). On the Hobby plan cron times are accurate only to the hour.

**Worker** (Kiwoom, 일반-시스템): run `npm run worker` on an always-on machine with the worker variables; it syncs every `SYNC_INTERVAL_MIN` minutes during the KRX session (holiday-aware) plus 15:45 and 18:15 KST, and looks up 강한종목 foreign flows after 18:20. Start with `KIWOOM_MODE=mock`, clear the mock data on `/broker`, then switch to `real`. It never places orders.

**Scheduled tasks** (Claude, outside this repo)

- Push alerts: a task reads `GET /api/alerts?token=$ALERTS_TOKEN`, sends `text` as a push and marks them sent (see "Alerts feed").
- Research notes: one daily task at 07:13 KST rewrites `data/insights/{us,kr}.json` and commits to `main`. Do not create a second one.

**Yearly (December)**: `npm run holidays:update -- <next year> <year after>`, check the KRX year-end and NYSE holiday announcements against the printed checklist, add manual entries (elections, 임시공휴일, 수능 date) to the JSON, run `npm run check:all`, commit.

**Monthly**: refresh the theme data (`scripts/update-themes.ts`, see 강한종목발굴).

**Before every commit**: `npm run lint`, `npm run build`, `npm run check:all` (17 checks: rules, the holiday file and the broker end-to-end flow on an embedded database; no network).

## Develop

```bash
npm install
npm run dev     # http://localhost:3000
npm run build
npm run check:all   # every scripts/check-*.ts + holiday file + broker e2e
```

Deploys to Vercel with no configuration and no environment variables (the private pages and the daily decision recorder need `DATABASE_URL`, and the recorder also `CRON_SECRET`; see above).
