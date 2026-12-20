// Watch-list and held symbols: personal data. They are always kept in the price
// store (so the owner's views have stored bars), but this module must never be
// called from a 'use cache' scope or from anything public (snapshot, breadth,
// decision log).

import { listPositions, listWatch } from "../portfolio-store";

export async function personalSymbols(): Promise<string[]> {
  const [watch, open] = await Promise.all([listWatch().catch(() => []), listPositions("open").catch(() => [])]);
  return Array.from(new Set([...watch.map((w) => w.symbol), ...open.map((p) => p.symbol)]));
}
