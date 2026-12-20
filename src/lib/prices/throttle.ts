// Polite request pacing for the free data sources (Naver, Yahoo): at most
// `concurrency` requests in flight per host group, and at least `minGapMs`
// between request starts. One limiter per provider, shared by every caller in
// the process (cron batch, universe refresh, scripts).

export type Limiter = <T>(fn: () => Promise<T>) => Promise<T>;

export function createLimiter(opts: { concurrency: number; minGapMs: number }): Limiter {
  let active = 0;
  let lastStart = 0;
  const queue: (() => void)[] = [];
  const pump = () => {
    if (active >= opts.concurrency || queue.length === 0) return;
    const wait = Math.max(0, lastStart + opts.minGapMs - Date.now());
    if (wait > 0) {
      setTimeout(pump, wait);
      return;
    }
    lastStart = Date.now();
    active++;
    queue.shift()!();
  };
  return <T>(fn: () => Promise<T>) =>
    new Promise<T>((resolve, reject) => {
      queue.push(() => {
        fn()
          .then(resolve, reject)
          .finally(() => {
            active--;
            pump();
          });
        pump();
      });
      pump();
    });
}

/** 가정값 (courtesy, not a documented quota): requests in flight and spacing per provider. */
export const PROVIDER_PACE = {
  naver: { concurrency: 4, minGapMs: 120 },
  yahoo: { concurrency: 3, minGapMs: 200 },
} as const;

type G = typeof globalThis & { __stockdashLimiters?: Record<string, Limiter> };

export function limiterFor(provider: keyof typeof PROVIDER_PACE): Limiter {
  const g = globalThis as G;
  g.__stockdashLimiters ??= {};
  return (g.__stockdashLimiters[provider] ??= createLimiter(PROVIDER_PACE[provider]));
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
