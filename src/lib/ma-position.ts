// The author's A–F moving-average position types (docs/chart-lessons/ch13).
// Close vs SMA 20/60/200, "above" means close >= SMA. Observation only:
// the type is not a buy/sell signal and is never changed by flows or derivatives.

import { sma } from "./indicators";

export type MaPositionCode = "A" | "B" | "C" | "D" | "E" | "F" | "watch" | "ignore" | "na";

export type MaPosition = {
  code: MaPositionCode;
  label: string;
  above20: boolean | null;
  above60: boolean | null;
  above200: boolean | null;
  sma20: number | null;
  sma60: number | null;
  sma200: number | null;
};

const TYPES: Record<string, { code: MaPositionCode; label: string }> = {
  "111": { code: "A", label: "A유형: 20·60·200일선 모두 위" },
  "011": { code: "B", label: "B유형: 20일선 아래, 60·200일선 위" },
  "101": { code: "C", label: "C유형: 20일선 위, 60일선 아래, 200일선 위" },
  "001": { code: "D", label: "D유형: 20·60일선 아래, 200일선 위" },
  "110": { code: "E", label: "E유형: 20·60일선 위, 200일선 아래" },
  "000": { code: "F", label: "F유형: 20·60·200일선 모두 아래" },
  "100": { code: "watch", label: "관심종목으로 관찰해야 한다 (20일선 위, 60·200일선 아래)" },
  "010": { code: "ignore", label: "관심 가질 필요가 없다 (20일선 아래, 60일선 위, 200일선 아래)" },
};

export function classifyMaPosition(closes: number[]): MaPosition {
  const close = closes.at(-1);
  const sma20 = sma(closes, 20);
  const sma60 = sma(closes, 60);
  const sma200 = sma(closes, 200);
  const above = (m: number | null) => (close == null || m == null ? null : close >= m);
  const a20 = above(sma20);
  const a60 = above(sma60);
  const a200 = above(sma200);
  if (a20 == null || a60 == null || a200 == null) {
    return {
      code: "na",
      label: "판정 불가 (200봉 미만)",
      above20: a20,
      above60: a60,
      above200: a200,
      sma20,
      sma60,
      sma200,
    };
  }
  const key = `${+a20}${+a60}${+a200}`;
  return { ...TYPES[key], above20: a20, above60: a60, above200: a200, sma20, sma60, sma200 };
}
