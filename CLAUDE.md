@AGENTS.md

# StockDash

US + Korean stock trend dashboard and one-person investment operations (Next.js 16, shadcn/ui, Korean UI). See README.md for architecture.

## Analysis scope: what the book governs and what it does not

The app is a one-person investment system with three accounts: **IRP**, **일반-장기** (long-term holdings) and **일반-시스템** (system-trading pilot). Two layers, kept apart:

1. **Chart judgement — governed by 「차트로 결정한다」.** Trend, SMA 20/60/200 position types A–F, market stage and breadth, relative strength, wait flags (관망 플래그), stop and position size, expectancy. Follow `docs/chart-lessons/` exactly (below).
2. **Everything else — outside the book.** Macro, events and disclosures, asset allocation (e.g. the IRP module), portfolio concentration and risk budgets across accounts. The book is not a source for these: do not cite it as justification and do not add them to `docs/chart-lessons/`. Every threshold in this layer is a 가정값 shown with the label and a version tag (e.g. `IRP_ASSUMPTIONS_VERSION`); changing a number means a new version.

The outside layer may *read* chart-layer outputs (e.g. the IRP risk target uses the market stage), but must never change them: chart decisions, A–F types and wait flags are computed the same way whatever the account or allocation says.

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
