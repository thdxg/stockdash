// Loader for 장전 3문장 (Korean home). Public market data; short cache because
// the Korean confirmation changes during the session.

import { cacheLife, cacheTag } from "next/cache";
import { confirmedBars, fetchMany, type History } from "../market-data";
import { KR } from "../universe-kr";
import { type Move, type Premarket, US_INDEXES, US_KR_LINKS, buildPremarket } from "./rules";

const dateIn = (t: number, tz: string) => new Date(t * 1000).toLocaleDateString("en-CA", { timeZone: tz });

/** Last confirmed session's move (US: a provisional bar is dropped). */
function usMove(h: History | undefined, label: string): Move | null {
  if (!h) return null;
  const b = confirmedBars(h);
  if (b.length < 2) return null;
  const last = b[b.length - 1];
  return { symbol: h.symbol, label, change: (last.c / b[b.length - 2].c - 1) * 100, date: dateIn(last.t, "America/New_York") };
}

/** Latest KRX session's move, including a provisional (장중) bar. */
function krMove(h: History | undefined): { change: number; date: string } | null {
  if (!h || h.bars.length < 2) return null;
  const last = h.bars[h.bars.length - 1];
  return { change: (last.c / h.bars[h.bars.length - 2].c - 1) * 100, date: dateIn(last.t, "Asia/Seoul") };
}

export async function getPremarket(): Promise<Premarket & { generatedAt: number; errors: string[] }> {
  "use cache";
  cacheLife("minutes");
  cacheTag("market", "premarket");
  const usSymbols = [...US_INDEXES.map((x) => x.symbol), ...US_KR_LINKS.map((l) => l.us.symbol)];
  const krSymbols = [KR.benchmark, ...KR.sectors.map((s) => s.etf)];
  const { results, errors } = await fetchMany([...new Set([...usSymbols, ...krSymbols])]);

  const usIndexes = US_INDEXES.flatMap((d) => usMove(results.get(d.symbol), d.label) ?? []);
  const usSectors = US_KR_LINKS.flatMap((l) => usMove(results.get(l.us.symbol), l.us.label) ?? []);
  const benchH = results.get(KR.benchmark);
  const bench = krMove(benchH);
  const krSectors = KR.sectors.map((s) => {
    const m = krMove(results.get(s.etf));
    return { id: s.id, name: s.name, change: m && bench && m.date === bench.date ? m.change : null };
  });
  const p = buildPremarket({
    usIndexes,
    usSectors,
    krSectors,
    kr: { date: bench?.date ?? null, provisional: benchH?.provisional ?? false, benchChange: bench?.change ?? null },
  });
  return { ...p, generatedAt: Date.now(), errors };
}
