@AGENTS.md

# StockDash

US + Korean stock trend dashboard and one-person investment operations (Next.js 16, shadcn/ui, Korean UI). See README.md for architecture.

## Analysis scope: what the book governs and what it does not

The app is a one-person investment system with three accounts: **IRP**, **일반-장기** (long-term holdings) and **일반-시스템** (system-trading pilot). Two layers, kept apart:

1. **Chart judgement — governed by 「차트로 결정한다」.** Trend, SMA 20/60/200 position types A–F, market stage and breadth, relative strength, wait flags (관망 플래그), stop and position size, expectancy. Follow `docs/chart-lessons/` exactly (below).
2. **Everything else — outside the book.** Macro, events and disclosures, asset allocation (e.g. the IRP module), portfolio concentration and risk budgets across accounts. The book is not a source for these: do not cite it as justification and do not add them to `docs/chart-lessons/`. Every threshold in this layer is a 가정값 shown with the label and a version tag (e.g. `IRP_ASSUMPTIONS_VERSION`); changing a number means a new version.

The outside layer may *read* chart-layer outputs (e.g. the IRP risk target uses the market stage), but must never change them: chart decisions, A–F types and wait flags are computed the same way whatever the account or allocation says.

### Two separate strategies: 추천종목 and 강한종목발굴

**추천종목과 강한종목발굴은 별개 전략이다. 상호 필터 금지.** (owner decision)

- 추천종목 (`/picks`, home, screener, funnel) = the chart judgement above. 강한종목발굴 (`/strong`, `src/lib/strong/`) = its own rules, outside the book, with its own version tag (`STRONG_ASSUMPTIONS_VERSION`).
- Never filter, rank, score or label one by the other's result, and never cite one as a reason for the other. They share only the population and the confirmed bars. `scripts/check-strong.ts` fails when either side imports or cites the other.
- Both use the one Korean population: common stocks (KOSPI/KOSDAQ) with a market cap of at least KRW 500B. Breadth, RS percentiles, sectors, decisions, the decision log, funnel and 강한종목 all take it from `uni.members`; watched/held stocks outside it are analysed and shown but never counted. `scripts/check-universe.ts` guards this.

## 가정값 version rules

- **Bundle changes**: collect 가정값 changes and ship them together under one new version, not one version per tweak. Every bump splits the records on `/validation` and restarts N.
- **Never the same number on two branches**: before bumping, check the version on `main` and on the other open branches and take the next free number. If two branches collide, the one merged later is renumbered before the merge.
- A number that already has recorded trading days is frozen: any further change of a number, population or sector mapping needs a new version.
- `claude/remove-trading-value-floor`: **do not merge**. It also calls itself `가정값 v7`, which `main` uses for the 5천억 population. If the owner ever decides to merge it, renumber it to `가정값 v8` first; v8 stays reserved for it.

## Analysis gold standard (chart judgement): 「차트로 결정한다」

All chart-judgement analysis, scoring, signals and related UI must follow the lessons from the chart-trading book 「차트로 결정한다」, distilled in `docs/chart-lessons/`.
When code and those docs disagree, change the code to match the docs.

- Start with `docs/chart-lessons/README.md`: the book's fixed rules plus a prioritized list of where the code currently deviates.
- Before changing analysis logic, open only the chapter files relevant to the change (index below).
- Numbers in the book are the author's illustrative assumptions: expose them as settings labeled 가정값, never as validated results.

| Topic | File |
| --- | --- |
| What charts can/can't show; prediction vs conditional response | `ch01-what-charts-show.md` |
| 7-step decision order (market → sector → stock → position → entry → stop → hold/sell/wait) | `ch02-seven-step-decision.md` |
| Stop, position size, max loss before buying | `ch03-stop-size-max-loss.md` |
| Candles | `ch04-candles.md` |
| Trend, swing highs/lows, support/resistance, false breaks | `ch05-trend-support-resistance.md` |
| Moving averages (SMA 20/60/200) | `ch06-moving-averages.md` |
| Volume, trading value, relative volume | `ch07-volume-trading-value.md` |
| Chart patterns | `ch08-chart-patterns.md` |
| Timeframes, data distortions (splits, halts, log scale) | `ch09-timeframes-distortions.md` |
| Market phases (up/down/sideways) | `ch10-market-phases.md` |
| Market breadth (B20/B60/B200, A/D, new highs/lows) | `ch11-market-breadth.md` |
| Leading sectors and relative strength (RS) | `ch12-relative-strength-leaders.md` |
| **Author's A–F position types (20/60/200)** | `ch13-ma-position-types-a-f.md` |
| Stocks to trade vs avoid; liquidity; dilution | `ch14-stocks-to-trade-or-avoid.md` |
| RSI, MACD, ADX | `ch15-trend-strength-rsi-macd-adx.md` |
| Volatility, Bollinger, ATR, VWAP | `ch16-volatility-bollinger-atr-vwap.md` |
| Foreign/institutional/program flows | `ch17-investor-flows.md` |
| Futures/options vs the cash index | `ch18-futures-options-index.md` |
| KRX trading rules, sessions, price limits | `ch19-krx-trading-rules-sessions.md` |
| Breakout trading | `ch20-breakout-trading.md` |
| Pullbacks in uptrends | `ch21-pullback-trading.md` |
| New highs and leaders | `ch22-new-highs-leaders.md` |
| Gaps, wide-range candles, intraday | `ch23-gaps-intraday.md` |
| Crash rebounds and reversals | `ch24-crash-rebound-reversal.md` |
| Charts not to trade (wait/exclude flags) | `ch25-charts-not-to-trade.md` |
| Pre-buy trade plan | `ch26-trade-plan.md` |
| Exits: stops, trailing, profit-taking | `ch27-exits-stops-profit-taking.md` |
| Win rate, payoff, expectancy, account risk | `ch28-win-rate-expectancy-account.md` |
| Validating strategies statistically | `ch29-strategy-validation.md` |
| Trade journal and failure review | `ch30-trade-journal.md` |
| Blind chart exercises (decision procedure) | `ch31-blind-chart-practice.md` |
| End-to-end practice, market to exit | `ch32-end-to-end-practice.md` |
| Cross-chapter summaries | `appendix-cross-cutting.md` |
