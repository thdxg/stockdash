// 장전 3문장 (Korean home): the previous US session's strong/weak indexes and
// sectors, the Korean sectors they are linked to, and — once the Korean session
// has traded — whether those Korean sectors confirmed the link.
//
// Outside the book: the US → KR link table is our own assumption (가정값,
// RISK_BUDGET_ASSUMPTIONS_VERSION), a hypothesis to check, not a forecast. It
// never feeds the chart layer. Pure functions only (scripts/check-premarket.ts).

import { RISK_BUDGET_ASSUMPTIONS_VERSION } from "../risk-budget/version";

export { RISK_BUDGET_ASSUMPTIONS_VERSION };

export type UsSectorDef = { symbol: string; label: string };

/** US indexes (ETFs) for sentence 1. */
export const US_INDEXES: UsSectorDef[] = [
  { symbol: "SPY", label: "S&P 500" },
  { symbol: "QQQ", label: "나스닥 100" },
  { symbol: "IWM", label: "러셀 2000" },
];

/** The US index the sectors are compared with. */
export const US_BASE = "SPY";

/**
 * US sector ETFs and the Korean sector ids (`src/lib/universe-kr.ts`) each one
 * is linked to. Edit freely: this is a 가정값 table, and changing it means a new
 * RISK_BUDGET_ASSUMPTIONS_VERSION. An empty list means "no Korean link".
 */
export const US_KR_LINKS: { us: UsSectorDef; kr: string[] }[] = [
  { us: { symbol: "SOXX", label: "반도체(SOXX)" }, kr: ["semis"] },
  { us: { symbol: "XLK", label: "기술(XLK)" }, kr: ["semis", "internet"] },
  { us: { symbol: "XLC", label: "커뮤니케이션(XLC)" }, kr: ["internet", "entertainment"] },
  { us: { symbol: "XLY", label: "임의소비재(XLY)" }, kr: ["auto", "cosmetics"] },
  { us: { symbol: "XLP", label: "필수소비재(XLP)" }, kr: ["cosmetics"] },
  { us: { symbol: "XLF", label: "금융(XLF)" }, kr: ["financials"] },
  { us: { symbol: "XLV", label: "헬스케어(XLV)" }, kr: ["bio"] },
  { us: { symbol: "XLI", label: "산업재(XLI)" }, kr: ["heavy"] },
  { us: { symbol: "XLE", label: "에너지(XLE)" }, kr: ["energychem"] },
  { us: { symbol: "XLB", label: "소재(XLB)" }, kr: ["steel", "energychem"] },
  { us: { symbol: "LIT", label: "리튬·배터리(LIT)" }, kr: ["battery"] },
  { us: { symbol: "XLU", label: "유틸리티(XLU)" }, kr: [] },
  { us: { symbol: "XLRE", label: "부동산(XLRE)" }, kr: [] },
];

export const PREMARKET_ASSUMED = {
  /** How many strongest and weakest US sectors (vs S&P 500) are linked. */
  topN: 2,
  /** A Korean sector confirms when its 1-day move vs KODEX 200 is at least this (%p) in the expected direction. */
  confirmBandPp: 0.3,
} as const;

/** One-session move: change1d in %, date = the session's local date. */
export type Move = { symbol: string; label: string; change: number; date: string };

export type LinkStatus = "waiting" | "confirmed" | "contradicted" | "unclear" | "nodata";
export const LINK_STATUS_KO: Record<LinkStatus, string> = {
  waiting: "확인 대기",
  confirmed: "확인",
  contradicted: "불일치",
  unclear: "불분명",
  nodata: "데이터 없음",
};

export type KrLink = {
  sectorId: string;
  sectorName: string;
  expected: "strong" | "weak";
  from: string[]; // US sector labels
  /** KR sector ETF 1-day move minus KODEX 200's, %p (null before the session). */
  relative: number | null;
  status: LinkStatus;
};

export type Premarket = {
  usDate: string | null;
  indexes: Move[];
  base: Move | null;
  strong: (Move & { relative: number })[];
  weak: (Move & { relative: number })[];
  links: KrLink[];
  /** Sectors linked from both sides cancel out and are listed here. */
  conflicts: string[];
  kr: { date: string | null; phase: "before" | "intraday" | "closed"; benchChange: number | null };
  sentences: [string, string, string];
  version: string;
};

const sg = (x: number, d = 1) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(d)}`;
const md = (d: string | null) => (d ? `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}` : "—");

export function linkStatus(expected: "strong" | "weak", relative: number | null, band: number = PREMARKET_ASSUMED.confirmBandPp): LinkStatus {
  if (relative == null) return "nodata";
  if (Math.abs(relative) < band) return "unclear";
  return (relative > 0) === (expected === "strong") ? "confirmed" : "contradicted";
}

export function buildPremarket(input: {
  usIndexes: Move[];
  usSectors: Move[];
  /** Korean sector id → name, ETF 1-day move (%) on the KR session date. */
  krSectors: { id: string; name: string; change: number | null }[];
  kr: { date: string | null; provisional: boolean; benchChange: number | null };
  a?: typeof PREMARKET_ASSUMED;
  links?: typeof US_KR_LINKS;
}): Premarket {
  const a = input.a ?? PREMARKET_ASSUMED;
  const links = input.links ?? US_KR_LINKS;
  const base = input.usIndexes.find((m) => m.symbol === US_BASE) ?? null;
  const usDate = base?.date ?? input.usIndexes[0]?.date ?? null;
  const ranked = base
    ? input.usSectors.map((m) => ({ ...m, relative: m.change - base.change })).sort((x, y) => y.relative - x.relative)
    : [];
  const strong = ranked.slice(0, a.topN).filter((m) => m.relative > 0);
  const weak = ranked.slice(-a.topN).reverse().filter((m) => m.relative < 0);

  // KR session is "after" the US one when its date is later (US closes before the KRX opens).
  const krAfter = input.kr.date != null && usDate != null && input.kr.date > usDate;
  const phase: Premarket["kr"]["phase"] = !krAfter ? "before" : input.kr.provisional ? "intraday" : "closed";

  const expect = new Map<string, { expected: "strong" | "weak"; from: string[] }[]>();
  const add = (m: Move, expected: "strong" | "weak") => {
    for (const id of links.find((l) => l.us.symbol === m.symbol)?.kr ?? []) {
      const list = expect.get(id) ?? [];
      list.push({ expected, from: [m.label] });
      expect.set(id, list);
    }
  };
  strong.forEach((m) => add(m, "strong"));
  weak.forEach((m) => add(m, "weak"));
  const conflicts: string[] = [];
  const krLinks: KrLink[] = [];
  for (const [id, list] of expect) {
    const sec = input.krSectors.find((s) => s.id === id);
    const name = sec?.name ?? id;
    if (new Set(list.map((x) => x.expected)).size > 1) {
      conflicts.push(name);
      continue;
    }
    const relative =
      phase !== "before" && sec?.change != null && input.kr.benchChange != null ? sec.change - input.kr.benchChange : null;
    krLinks.push({
      sectorId: id,
      sectorName: name,
      expected: list[0].expected,
      from: list.flatMap((x) => x.from),
      relative,
      status: phase === "before" ? "waiting" : linkStatus(list[0].expected, relative, a.confirmBandPp),
    });
  }

  const s1 = base
    ? `전날(${md(usDate)}) 미국: ${input.usIndexes.map((m) => `${m.label} ${sg(m.change)}%`).join(", ")}${
        input.usIndexes.length > 1
          ? ` — 가장 강한 지수 ${[...input.usIndexes].sort((x, y) => y.change - x.change)[0].label}, 가장 약한 지수 ${
              [...input.usIndexes].sort((x, y) => x.change - y.change)[0].label
            }.`
          : "."
      }`
    : "전날 미국 지수 데이터를 불러오지 못했습니다.";
  const s2 = base
    ? `S&P 500 대비 강한 업종 ${strong.length ? strong.map((m) => `${m.label} ${sg(m.relative)}%p`).join(", ") : "없음"}, 약한 업종 ${
        weak.length ? weak.map((m) => `${m.label} ${sg(m.relative)}%p`).join(", ") : "없음"
      }.`
    : "미국 업종 데이터를 불러오지 못했습니다.";
  const part = (exp: "strong" | "weak") =>
    krLinks
      .filter((l) => l.expected === exp)
      .map((l) => `${l.sectorName}${phase === "before" ? "" : ` ${LINK_STATUS_KO[l.status]}${l.relative != null ? `(${sg(l.relative, 2)}%p)` : ""}`}`)
      .join(", ");
  const strongPart = part("strong");
  const weakPart = part("weak");
  const s3 = krLinks.length
    ? `연결 가설(가정값): 한국 ${[strongPart && `${strongPart} 상대 강세`, weakPart && `${weakPart} 상대 약세`].filter(Boolean).join(" / ")} — ${
        phase === "before"
          ? "확인 대기 (한국 장 시작 전)"
          : `${phase === "intraday" ? "장중 잠정" : "마감"} 기준 KODEX 200 대비`
      }.`
    : "연결 가설: 연결된 한국 업종이 없습니다.";

  return {
    usDate,
    indexes: input.usIndexes,
    base,
    strong,
    weak,
    links: krLinks,
    conflicts,
    kr: { date: input.kr.date, phase, benchChange: input.kr.benchChange },
    sentences: [s1, s2, s3],
    version: RISK_BUDGET_ASSUMPTIONS_VERSION,
  };
}
