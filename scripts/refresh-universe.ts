// Refreshes the tracked universe from the sources (see src/lib/stock-universe/sources.ts),
// stores it in the DB and writes the committed baseline data/universe/<market>.json.
// Run periodically (index reviews: KOSPI 200 / KOSDAQ 150 in June and December,
// S&P 500 quarterly) and after editing src/lib/stock-universe/sector-map.ts:
//   NODE_USE_ENV_PROXY=1 npx tsx scripts/refresh-universe.ts [kr|us] [--no-db]
import { writeFileSync } from "node:fs";
import path from "node:path";
import { buildUniverse, saveUniverse, universeCounts } from "../src/lib/stock-universe";
import type { MarketId } from "../src/lib/universe";

async function main() {
  const args = process.argv.slice(2);
  const markets = (args.filter((a) => a === "kr" || a === "us") as MarketId[]).length
    ? (args.filter((a) => a === "kr" || a === "us") as MarketId[])
    : (["kr", "us"] as MarketId[]);
  const asOf = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Seoul" });
  for (const m of markets) {
    const r = await buildUniverse(m, asOf);
    const counts = universeCounts(r.members);
    console.log(`[${m}] ${counts.total} members (${counts.common} common) in ${r.ms} ms`, counts.bySource, counts.byBasis);
    for (const n of r.notes) console.log(`  - ${n}`);
    writeFileSync(path.join(process.cwd(), "data", "universe", `${m}.json`), JSON.stringify(r.members, null, 0) + "\n");
    if (!args.includes("--no-db")) await saveUniverse(m, r, asOf);
  }
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
