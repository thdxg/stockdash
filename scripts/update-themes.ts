// Refreshes data/themes/kr.json (the 연관 테마 labels of 강한종목발굴) from its source:
// theme-ETF holdings published in github.com/themoka7/myMoney (data/meta/themes.json).
// Hand-written entries (`manual`) are kept as they are; edit them in the JSON.
//
//   NODE_USE_ENV_PROXY=1 npx tsx scripts/update-themes.ts [--dry]
//   npx tsx scripts/update-themes.ts --file=themes.json     from a downloaded copy
//
// Review the printed changes, then commit the file. asOf becomes today (Korea): the day the
// holdings were taken, not the day the source last changed.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isKrxBareCode } from "../src/lib/krx-code";

const URL_ = "https://raw.githubusercontent.com/themoka7/myMoney/main/data/meta/themes.json";
const FILE = path.join(process.cwd(), "data", "themes", "kr.json");

/** The ETFs' cash line (원화현금), listed like a stock. */
const CASH = "010010";

type Source = Record<string, { etf: string; etf_name: string; tickers: string[] }>;
type Themes = { asOf: string; source: string; manual: Record<string, string[]>; auto: Record<string, string[]> };

async function main() {
  const args = process.argv.slice(2);
  const file = args.find((a) => a.startsWith("--file="))?.slice(7);
  let src: Source;
  if (file) src = JSON.parse(readFileSync(file, "utf8")) as Source;
  else {
    const res = await fetch(URL_, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status} ${URL_}`);
    src = (await res.json()) as Source;
  }
  const cur = JSON.parse(readFileSync(FILE, "utf8")) as Themes;

  const by = new Map<string, string[]>();
  for (const [theme, v] of Object.entries(src)) {
    if (!Array.isArray(v?.tickers)) throw new Error(`unexpected source format at "${theme}": nothing written`);
    for (const code of v.tickers) if (isKrxBareCode(code) && code !== CASH) by.set(code, [...(by.get(code) ?? []), theme]);
  }
  const before = Object.keys(cur.auto).length;
  if (by.size < before * 0.7) throw new Error(`only ${by.size} stocks (was ${before}): source looks broken, nothing written`);
  const auto = Object.fromEntries([...by].sort(([a], [b]) => a.localeCompare(b)));

  const text = (t?: string[]) => t?.join("·") ?? "없음";
  const changed = [...new Set([...Object.keys(cur.auto), ...by.keys()])].filter((c) => text(cur.auto[c]) !== text(auto[c])).sort();
  for (const c of changed) console.log(`${c}: ${text(cur.auto[c])} → ${text(auto[c])}`);
  console.log(`${Object.keys(src).length} themes, ${by.size} stocks (was ${before}), ${changed.length} changed, ${Object.keys(cur.manual).length} manual kept`);
  if (args.includes("--dry")) return;
  const asOf = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Seoul" });
  writeFileSync(FILE, JSON.stringify({ asOf, source: cur.source, manual: cur.manual, auto } satisfies Themes, null, 1) + "\n");
  console.log(`wrote data/themes/kr.json (${asOf})`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
