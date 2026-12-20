// Pure technical-indicator math over arrays of daily closes (oldest first).

export function sma(values: number[], period: number): number | null {
  if (values.length < period) return null;
  let sum = 0;
  for (let i = values.length - period; i < values.length; i++) sum += values[i];
  return sum / period;
}

export function smaSeries(values: number[], period: number): (number | null)[] {
  const out: (number | null)[] = [];
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    out.push(i >= period - 1 ? sum / period : null);
  }
  return out;
}

export function emaSeries(values: number[], period: number): number[] {
  const k = 2 / (period + 1);
  const out: number[] = [];
  values.forEach((v, i) => out.push(i === 0 ? v : v * k + out[i - 1] * (1 - k)));
  return out;
}

/** Wilder's RSI. Returns null when there were no price changes at all. */
export function rsi(values: number[], period = 14): number | null {
  if (values.length <= period) return null;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = values[i] - values[i - 1];
    if (d >= 0) gain += d;
    else loss -= d;
  }
  gain /= period;
  loss /= period;
  for (let i = period + 1; i < values.length; i++) {
    const d = values[i] - values[i - 1];
    gain = (gain * (period - 1) + Math.max(d, 0)) / period;
    loss = (loss * (period - 1) + Math.max(-d, 0)) / period;
  }
  // A flat stretch (e.g. a trading halt) has no gains and no losses: RSI is
  // undefined there, not 100. Report it as missing instead of "overbought".
  if (gain === 0 && loss === 0) return null;
  if (loss === 0) return 100;
  return 100 - 100 / (1 + gain / loss);
}

export function macd(values: number[]) {
  if (values.length < 35) return null;
  const fast = emaSeries(values, 12);
  const slow = emaSeries(values, 26);
  const line = fast.map((f, i) => f - slow[i]);
  const signal = emaSeries(line, 9);
  const n = line.length - 1;
  return {
    macd: line[n],
    signal: signal[n],
    histogram: line[n] - signal[n],
    prevHistogram: line[n - 1] - signal[n - 1],
  };
}

/** Return over the last `days` sessions, as a fraction. */
export function change(values: number[], days: number): number | null {
  if (values.length <= days) return null;
  const past = values[values.length - 1 - days];
  return past ? values[values.length - 1] / past - 1 : null;
}

/** Annualized volatility of daily log returns over `days`. */
export function volatility(values: number[], days = 20): number | null {
  if (values.length <= days) return null;
  const rets: number[] = [];
  for (let i = values.length - days; i < values.length; i++) {
    rets.push(Math.log(values[i] / values[i - 1]));
  }
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const variance = rets.reduce((a, b) => a + (b - mean) ** 2, 0) / (rets.length - 1);
  return Math.sqrt(variance) * Math.sqrt(252);
}

/**
 * Slope of the `period`-day SMA: its change over the last `lookback` sessions,
 * as a fraction (e.g. 0.01 = the average rose 1% in `lookback` days).
 */
export function smaSlope(values: number[], period: number, lookback = 5): number | null {
  if (values.length < period + lookback) return null;
  const now = sma(values, period);
  const before = sma(values.slice(0, values.length - lookback), period);
  return now != null && before ? now / before - 1 : null;
}

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function mean(values: number[]): number | null {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
}

type HLC = { h: number; l: number; c: number };

/**
 * Wilder's Average True Range. True range includes overnight gaps:
 * max(high − low, |high − prev close|, |low − prev close|).
 */
export function atr(bars: HLC[], period = 14): number | null {
  if (bars.length <= period) return null;
  const tr = (i: number) => {
    const b = bars[i];
    const pc = bars[i - 1].c;
    return Math.max(b.h - b.l, Math.abs(b.h - pc), Math.abs(b.l - pc));
  };
  let value = 0;
  for (let i = 1; i <= period; i++) value += tr(i);
  value /= period;
  for (let i = period + 1; i < bars.length; i++) value = (value * (period - 1) + tr(i)) / period;
  return value;
}
