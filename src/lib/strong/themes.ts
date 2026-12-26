// Themes shown next to a stock in 강한종목발굴. data/themes/kr.json maps a 6-character code to
// theme names, from theme-ETF holdings (`auto`) and entries written by hand (`manual`, which
// win); a stock without one falls back to its 업종. A theme says what the stock belongs to,
// not why it rose. Refresh: scripts/update-themes.ts.

import krThemes from "../../../data/themes/kr.json";

const AUTO = krThemes.auto as Record<string, string[]>;
const MANUAL = krThemes.manual as Record<string, string[]>;

/** The day the list was last taken from its source. */
export const THEMES_AS_OF: string = krThemes.asOf;
export const THEMES_SOURCE: string = `${krThemes.source}, 직접 적은 ${Object.keys(MANUAL).length}종목`;
/** Older than this, /strong asks for a refresh. */
export const THEMES_MAX_AGE_DAYS = 30;

/** Calendar days since THEMES_AS_OF, in Korea. */
export function themesAgeDays(now = new Date(), asOf = THEMES_AS_OF): number {
  const today = now.toLocaleDateString("en-CA", { timeZone: "Asia/Seoul" });
  return Math.round((Date.parse(today) - Date.parse(asOf)) / 86_400_000);
}

export function themesOf(symbol: string, industry: string | null): string[] {
  const code = symbol.slice(0, 6);
  return MANUAL[code] ?? AUTO[code] ?? (industry ? [industry] : []);
}
