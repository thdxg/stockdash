// Runs the price ingest in batches until nothing is left (first 2-year backfill,
// or catching up after missed days), with the same budget per batch as the cron.
//
//   NODE_USE_ENV_PROXY=1 npx tsx scripts/backfill-prices.ts [kr|us|all] [--budget=45000] [--max-batches=20]
//
// Re-runnable: each batch picks up what is not stored yet and retries failures first.

import { runIngest } from "../src/lib/prices/ingest";
import { personalSymbols } from "../src/lib/prices/personal";
import type { MarketId } from "../src/lib/universe";

const arg = (k: string) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split("=")[1];
const which = process.argv[2] && !process.argv[2].startsWith("--") ? process.argv[2] : "all";
const markets: MarketId[] = which === "all" ? ["kr", "us"] : [which as MarketId];
const budgetMs = Number(arg("budget") ?? 45_000);
const maxBatches = Number(arg("max-batches") ?? 20);

async function main() {
  const extra = await personalSymbols().catch(() => []);
  for (const m of markets) {
    const t0 = Date.now();
    let batches = 0, ok = 0, failed = 0, backfilled = 0, rebackfilled = 0, targets = 0, fresh = 0;
    const errors: string[] = [];
    for (;;) {
      const r = await runIngest(m, { budgetMs, extra, log: console.log });
      batches++;
      targets = r.targets;
      if (batches === 1) fresh = r.fresh;
      ok += r.ok; failed += r.failed; backfilled += r.backfilled; rebackfilled += r.rebackfilled;
      errors.push(...r.errors);
      console.log(`[${m}] batch ${batches}: ${r.processed} processed (ok ${r.ok}, failed ${r.failed}, backfilled ${r.backfilled}, rebackfilled ${r.rebackfilled}) in ${(r.durationMs / 1000).toFixed(1)}s, remaining ${r.remaining}`);
      // Stop when done, or when a batch made no progress (only failures left).
      if (r.remaining === 0 || r.ok === 0 || batches >= maxBatches) break;
    }
    const secs = (Date.now() - t0) / 1000;
    const attempts = ok + failed;
    console.log(
      `[${m}] done: targets ${targets} (already fresh ${fresh}), ${batches} batches, ${secs.toFixed(1)}s, ok ${ok}, failed ${failed}` +
        ` (failure rate ${attempts ? ((failed / attempts) * 100).toFixed(1) : "0.0"}%), backfilled ${backfilled}, rebackfilled ${rebackfilled}`,
    );
    if (errors.length) console.log(`[${m}] errors:\n  ${Array.from(new Set(errors)).slice(0, 20).join("\n  ")}`);
  }
}

main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
