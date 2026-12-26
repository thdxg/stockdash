// KRX short codes: six characters, a digit first. Listings since 2024 can carry
// letters inside (0126Z0 삼성에피스홀딩스), so "six digits" misses common stocks.
// A common stock ends in 0; preferred shares end in 5, 7, 9 or a letter.

const CODE = "\\d[0-9A-Z]{5}";
const BARE = new RegExp(`^${CODE}$`, "i");
const SYMBOL = new RegExp(`^${CODE}\\.(KS|KQ)$`, "i");

/** "005930", "0126Z0" */
export const isKrxBareCode = (s: string) => BARE.test(s);
/** "005930.KS", "0126Z0.KS" */
export const isKrxSymbol = (s: string) => SYMBOL.test(s);
export const isKrxCommonCode = (code: string) => isKrxBareCode(code) && code.endsWith("0");
