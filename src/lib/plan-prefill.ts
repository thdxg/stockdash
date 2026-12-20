// "계획서 만들기" from the stock page's decision card (ch26): a draft built from
// the chart layer's own outputs. Pure. Everything is a starting point the owner
// edits; checklist states stay 미확인 (only the observed facts are written in).

import { STAGE_KO, STANCE_KO, type StockAnalysis } from "./analysis";
import type { StopCandidate } from "./exits/rules";
import type { StockDetail } from "./snapshot";
import { TREND_KO } from "./swing";
import type { ChecklistKey } from "./portfolio-types";

export type PlanPrefill = {
  symbol: string;
  name: string;
  /** Last confirmed close (판정 기준). */
  entry: number;
  stop: number | null;
  stopReason: string;
  stopOptions: StopCandidate[];
  targets: number[];
  target: { price: number; label: string } | null;
  strategy: string;
  invalidation: string;
  notes: Partial<Record<ChecklistKey, string>>;
  assumptions: string;
  closeDate: string;
};

const f = (a: StockAnalysis, x: number) => x.toLocaleString("ko-KR", { maximumFractionDigits: a.close >= 1000 ? 0 : 2 });

export function planPrefill(detail: StockDetail): PlanPrefill {
  const a = detail.analysis;
  const pb = a.pullback;
  const options = detail.stops;
  const structural = options.filter((c) => !c.comparisonOnly);
  // Pullback low first when it is the setup; otherwise the nearest structural candidate below the close.
  const pbStop: StopCandidate | null =
    pb?.candidate && pb.low < a.close
      ? { id: "swingLow", label: "조정 저점 (눌림목)", price: pb.low, distPct: pb.low / a.close - 1, basis: `종가가 조정 저점 ${f(a, pb.low)} 아래면 눌림목 가설 무효화`, comparisonOnly: false }
      : null;
  const first = pbStop ?? structural[0] ?? null;
  const res = detail.resistance;
  const tz = detail.currency === "KRW" ? "Asia/Seoul" : "America/New_York";
  const ix = detail.index;
  const sec = detail.sector;
  const r60 = a.rs[60].excess;
  return {
    symbol: a.symbol,
    name: a.name,
    entry: a.close,
    stop: first?.price ?? null,
    stopReason: first ? `${first.label}: ${first.basis}` : "",
    stopOptions: pbStop ? [pbStop, ...options] : options,
    targets: res ? [res.price] : [],
    target: res,
    strategy: pb?.candidate ? "눌림목 (ch21)" : a.breakoutOnVolume ? "박스 돌파 (ch20)" : a.isNewHigh ? "신고가 추세추종 (ch22)" : "",
    invalidation: first ? `종가 기준 ${f(a, first.price)} 아래 마감 (${first.label}). ${a.structureText}` : a.structureText,
    notes: {
      market: ix ? `${ix.label}: ${STAGE_KO[ix.stage]} · ${ix.position.label}${ix.swingText ? ` · ${ix.swingText}` : ""}` : "시장 자료 없음",
      sector: sec ? `${sec.name} (${sec.etf}) ${sec.rank}/${sec.count}위 · ${STANCE_KO[sec.stance]}` : "추적 업종 아님",
      rs: r60 != null ? `vs ${a.benchmarkLabel} 60일 초과수익 ${(r60 * 100).toFixed(1)}%p` : "자료 부족",
      ma: `${a.position.label}${a.structure ? ` · 스윙 ${TREND_KO[a.structure]}` : ""}`,
      risk: first
        ? `손절 후보 ${first.label} ${f(a, first.price)} (${(first.distPct * 100).toFixed(1)}%)${res ? ` · 첫 저항 ${res.label} ${f(a, res.price)}` : ""}`
        : "구조 손절 후보 없음",
    },
    assumptions: detail.assumptions,
    closeDate: new Date(a.closeTime * 1000).toLocaleDateString("sv-SE", { timeZone: tz }),
  };
}
