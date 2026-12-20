# StockDash

A trading dashboard web app (Korean UI) built with Next.js 16 and shadcn/ui,
covering both the **US** and **Korean (KRX)** markets: switch with the 🇺🇸/🇰🇷
toggle in the header (remembered in a cookie). For each market it pulls a year
of daily prices for ~90 symbols, analyzes trends, and recommends sectors and
individual stocks. Sidebar navigation on desktop, bottom tab bar on mobile.

## What's on the dashboard

- **Market overview**: S&P 500, Nasdaq 100, Dow, Russell 2000, VIX, 10Y yield, dollar, gold, oil, bitcoin.
- **Market regime** (Risk-On / Neutral / Risk-Off) from the S&P 500 trend, VIX and breadth.
- **Sector rotation**: 11 SPDR sector ETFs ranked by a composite score; the top 3 are recommended along with their best stocks.
- **Top picks**: highest trend scores, with the reasons and risks behind each.
- **Setups**: gainers, losers, unusual volume, pullbacks in uptrends, near 52-week highs.
- **Screener**: all tracked stocks, sortable and filterable.
- **Stock page** (`/stock/AAPL`, or any ticker from the search box): price chart with 50/200-day averages, score breakdown, key stats.
- **Futures, options and foreign flows** (`/derivatives`, Korea): KOSPI200 futures vs the cash index, foreign/institutional/individual net buying in KOSPI200 futures and the KOSPI cash market, program trading, advancers/decliners and the options/futures expiry calendar (see below).
- **Research notes**: optional agent-written notes (see below).

Colors follow the Korean market convention: red = up, blue = down.

## Analysis gold standard

The analysis is meant to follow the chart-trading book 「차트로 결정한다」. Its lessons are distilled chapter by chapter in [`docs/chart-lessons/`](docs/chart-lessons/README.md), which also lists where the current code still deviates from the book. `CLAUDE.md` points agents there.

## How the scoring works

`src/lib/analysis.ts`. Each stock gets a 0–100 technical score:

| Part | Points | Rule |
| --- | --- | --- |
| Trend | 30 | price > 50-day, price > 200-day, 50-day > 200-day |
| Momentum | 25 | 3-month return minus the S&P 500's |
| RSI | 15 | best at 45–65; penalized when overbought |
| MACD | 15 | histogram positive and rising |
| 52-week high | 10 | closer to the high scores more |
| Volume | 5 | up day on above-average volume |

The final score blends in the sector score (85/15). Signals: ≥75 Strong Buy, ≥60 Buy, ≥45 Hold, ≥30 Reduce, else Avoid.
In a Risk-Off market the Buy thresholds rise by 10 points.

Sector score: relative momentum (40), ETF trend (25), breadth, meaning the share of its stocks above their 50-day average (25), and RSI (10).

These are mechanical trend signals, not financial advice.

## Data and refresh

- Prices come from Yahoo Finance's public chart endpoint (`src/lib/market-data.ts`). It's free and needs no key, but it's unofficial and can be rate-limited or change. To switch to a keyed provider (Polygon, Finnhub, FMP, Tiingo, Alpha Vantage), reimplement `fetchHistory` with the same return shape.
- The analysis is cached with `'use cache'` + `cacheLife('hours')`, so it reruns at most hourly. The **Refresh** button forces a rerun.
- Edit the tracked universes in `src/lib/universe.ts` (US) and `src/lib/universe-kr.ts` (Korea). Korean stocks use Yahoo's KRX symbols (`005930.KS` for KOSPI, `.KQ` for KOSDAQ) with Korean display names.
- Relative strength and the market regime use SPY (S&P 500) for the US and KODEX 200 (KOSPI 200) for Korea. Yahoo has no VKOSPI, so the Korean regime runs without a volatility input.

## Futures, options and foreign flows (`/derivatives`)

`src/lib/naver.ts` fetches from Naver's mobile stock API (`m.stock.naver.com`, free, no key, unofficial; futures 20 min delayed). KRX's data portal now requires a login, and Yahoo has no Korean derivatives or flow data. `src/lib/derivatives.ts` does the analysis, following chapters 17–18 of the book:

- Foreign net buying in KOSPI200 futures (contracts) and the KOSPI cash market (KRW 100M) over **fixed 5- and 20-day windows**, with streak, buy/sell day counts, the largest single day and its share of the total, and whether today is a sign flip or just a smaller number.
- KOSPI200 cash index position (SMA 20/60/200, A–F type) first, futures after.
- Futures − cash **close difference**, labeled as not a same-time basis (cash closes 15:30, futures 15:45); roll days (new front contract) are marked and not compared.
- An observation / hypothesis / "what we don't know" reading. Open interest, option OI, implied volatility (VKOSPI) and the theoretical price have no free source, so they are listed as unknown rather than guessed.
- Program trading (today only) is shown separately and never added to investor flows. Nothing here feeds the stock scores.
- Expiry calendar: monthly options (2nd Thursday), quarterly futures/options expiries, and weekly options (Mon/Thu). Fixed solar-date KRX closures move an expiry to the previous trading day; lunar holidays are not applied.
- Naver's futures investor numbers carry no unit; they are read as contracts (by size), and the UI says so.

Past days' flows are cached long-term per day, and the page re-fetches every minute or so.

## Agent research notes (optional)

The dashboard reads `data/insights/us.json` and `data/insights/kr.json` (one per market) if they exist and shows them in the research notes panel on the home tab. The numbers never depend on them.
A scheduled Claude task (or any script) can write this file, for example after agents research news, earnings dates and sector catalysts.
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
On Vercel the filesystem is read-only at runtime, so the agent should commit the files to the repo, which triggers a redeploy (`next.config.ts` bundles `data/insights/` with the server).

## Private operations: portfolio, plans, journal (`/portfolio`, `/plans`, `/journal`, `/settings`)

The owner's side of the one-person investment firm, following 「차트로 결정한다」 (ch02, ch03, ch16, ch26–ch28, ch30):

- **설정 (`/settings`)**: account equity and cash, kept separately for the KR account (KRW) and the US account (USD). Risk budgets, weights and open-risk limits are computed per account in its own currency; the USD/KRW rate is typed by hand and only used for consolidated totals and the combined journal equity curve. Risk per trade (default 1%), max total open risk, max position weight, max stop distance, ATR comparison multiple, fees/tax/slippage per market. Every default is the book's illustrative assumption, labeled 가정값. JSON export/import of all personal data.
- **포트폴리오 (`/portfolio`)**: open (long) positions with current price, unrealized P/L, R multiple against the initial stop, distance to stop, open risk per position and per account vs the limit, weight vs the limit, and warnings (no stop, stop lowered vs plan, position taken without a plan, stop hit, within 1 ATR of the stop). Stop changes are kept as a history; lowering a stop needs a reason. Close or partially close a position to record a realized trade in the journal. Also hosts the watchlist and a position calculator.
- **매매계획 (`/plans`)**: pre-buy plan card with the 7-step checklist (market → breadth → sector → RS → MA position → stop/size → execution), entry, max entry, structural stop and its reason, targets, size from the calculator, invalidation, cancel conditions, scenarios, and a decision (매수 검토 / 관망 / 배제). A plan only becomes 실행 대기 when everything is filled and nothing is 미확인; it is converted to a position with the actual fill, which recomputes the risk.
- **매매일지 (`/journal`)**: realized trades with planned vs realized R, entry/exit reasons, process flags (plan, risk, execution, record), mistake category, tags and a free-text review. Statistics never show the win rate alone: payoff, expectancy `E = p·G − (1−p)·L − costs` (P/L is net of costs), break-even win rate `p* = L/(G+L)`, max drawdown and the gain needed to recover `d/(1−d)`, equity curve, R distribution, and a small-sample warning (n < 30 by default, 가정값).
- **Position calculator** (`src/components/portfolio/position-calculator.tsx`): structural stop first, `qty = floor(risk budget ÷ (entry − stop))` capped by cash and the weight limit, ATR(14, Wilder) only for comparison, R:R to the first target, chase warning and refusal when the stop is too far. Risk math lives in `src/lib/risk.ts` (checks: `npx tsx scripts/check-risk.ts`).

### Setup

| Variable | Required | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | On Vercel | Postgres connection string (Neon, Vercel Postgres, Supabase…). Tables are created automatically on first use. |
| `APP_PASSWORD` | No | If set, the private pages and their server actions require logging in at `/login`. |
| `AUTH_SECRET` | With `APP_PASSWORD` in production | Any long random string; signs the session cookie (`openssl rand -base64 32`). |

- **Without `APP_PASSWORD` there is no login**: anyone who has the URL can read and edit the portfolio, plans and journal. Set `APP_PASSWORD` and `AUTH_SECRET` if the deployment URL may be shared.
- **Database on Vercel**: Vercel project → Storage → Create Database → Neon (Postgres) → connect it to the project. The integration adds `DATABASE_URL` (the pooled URL is fine; the client disables prepared statements for poolers). Redeploy after adding variables. Elsewhere (Neon console, Supabase) copy the connection string into `DATABASE_URL`.
- Without `DATABASE_URL` on Vercel the private pages show a setup notice instead of failing. Locally (no `DATABASE_URL`, not on Vercel) data is stored in an embedded Postgres (PGlite) under `.data/pglite` (git-ignored; override with `PGLITE_DIR`).
- Personal data is always read at request time and never put in a shared cache.

## Develop

```bash
npm install
npm run dev     # http://localhost:3000
npm run build
```

Deploys to Vercel with no configuration and no environment variables.
