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
- **Watch lists**: gainers, losers, volume increase, pullback candidates (ch21), 52-week closing highs.
- **Screener**: all tracked stocks, sortable and filterable.
- **Stock page** (`/stock/AAPL`, or any ticker from the search box): daily chart with 20/60/200-day averages, the 7-step decision card, RS table (5–252 sessions), reference score, key stats.
- **Futures, options and foreign flows** (`/derivatives`, Korea): KOSPI200 futures vs the cash index, foreign/institutional/individual net buying in KOSPI200 futures and the KOSPI cash market, program trading, advancers/decliners and the options/futures expiry calendar (see below).
- **Research notes**: optional agent-written notes (see below).

Colors follow the Korean market convention: red = up, blue = down.

## Analysis gold standard

The analysis is meant to follow the chart-trading book 「차트로 결정한다」. Its lessons are distilled chapter by chapter in [`docs/chart-lessons/`](docs/chart-lessons/README.md), which also lists where the current code still deviates from the book. `CLAUDE.md` points agents there.

## How the analysis works

`src/lib/analysis.ts`, following the book's fixed rules (`docs/chart-lessons/README.md`). Every threshold lives in `ASSUMED` and is shown in the UI as **가정값·미검증** (version `ASSUMPTIONS_VERSION`).

- **Confirmed closes only.** While the exchange is open (NYSE 09:30–16:00 New York, KRX 09:00–15:30 Seoul, weekdays) today's bar is marked 장중 잠정 and excluded from every indicator, relative volume and decision; only the displayed price and 1-day change use it.
- **Position type**: the author's A–F types on SMA 20/60/200 with close ≥ SMA = above (`src/lib/ma-position.ts`), plus SMA slopes over 5 sessions. An observation, never changed by other data.
- **Market stage** per index (1st step): 보류 for F type or below a falling 200-day; 적극 검토 above the 60/200-day with a rising 60-day and no lower-highs/lower-lows swing; otherwise 규모 줄여 검토. Breadth (B20/B60/B200 with 5-day %p change, A/D, 52-week closing highs/lows over the tracked universe) is shown as facts and divergence warnings, not as a scored threshold. VIX (US) / realized volatility (KR) is shown as expected move size, not direction.
- **Decision**: 배제 for F type and "관심 가질 필요가 없다"; otherwise 관망 if any wait flag from ch25 is raised (market stage 보류, weak sector, 200-day below with only a 20/60 recovery, support broken, trend unclear, 20-day extension, poor reward/risk to the 52-week closing high, repeated failed breakouts, late-stage closes, RS ≤ 0, low median trading value), each with a 재검토 condition; else 매수 검토. A 보류 market stage overrides stock evidence.
- **Relative strength** over 5/20/60/120/252 sessions vs the stock's benchmark (KOSDAQ stocks vs the KOSDAQ index) and vs its sector ETF: excess return in %p and ratio change in % kept separate, plus the universe percentile with N. Missing when history is too short.
- **Reference score** (0–100, secondary): structure 40 (position type + 60/200-day slope), RS 30 (60/20 sessions), MACD histogram sign 10 (counted once; RSI is not scored), volume at a 60-session closing high/low 10, sector 10.
- Sector score (가정값): RS 40, ETF position 25, participation B20/B60 25, 60-day slope 10.

These are unvalidated rules, not financial advice.

## Data and refresh

- Prices come from Yahoo Finance's public chart endpoint (`src/lib/market-data.ts`). It's free and needs no key, but it's unofficial and can be rate-limited or change. To switch to a keyed provider (Polygon, Finnhub, FMP, Tiingo, Alpha Vantage), reimplement `fetchHistory` with the same return shape.
- The analysis is cached with `'use cache'` + `cacheLife('hours')`, so it reruns at most hourly. The **Refresh** button forces a rerun.
- Edit the tracked universes in `src/lib/universe.ts` (US) and `src/lib/universe-kr.ts` (Korea). Korean stocks use Yahoo's KRX symbols (`005930.KS` for KOSPI, `.KQ` for KOSDAQ) with Korean display names.
- Relative strength and the market stage use SPY (S&P 500) for the US and the KODEX 200 ETF for 코스피200 (not 코스피) in Korea; KOSDAQ (`.KQ`) stocks use the KOSDAQ index `^KQ11`. Yahoo has no VKOSPI, so Korea shows the benchmark's realized volatility instead.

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
