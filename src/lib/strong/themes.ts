// Themes shown next to a stock in 강한종목발굴. data/themes/kr.json maps a 6-digit code to
// theme names, from theme-ETF holdings and a few entries written by hand; a stock without
// one falls back to its 업종. A theme says what the stock belongs to, not why it rose.

import krThemes from "../../../data/themes/kr.json";

const THEMES = krThemes.themes as Record<string, string[]>;
export const THEMES_AS_OF: string = krThemes.asOf;

export function themesOf(symbol: string, industry: string | null): string[] {
  return THEMES[symbol.slice(0, 6)] ?? (industry ? [industry] : []);
}
