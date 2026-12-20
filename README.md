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

## Develop

```bash
npm install
npm run dev     # http://localhost:3000
npm run build
```

Deploys to Vercel with no configuration and no environment variables.
