// Industry → sector mapping tables (editable). A sector id must exist in the
// market's sector list (universe.ts / universe-kr.ts), which gives it a sector
// ETF for sector RS. `null` = no sector ETF: the stock still gets market RS and
// is ranked inside its own industry group in the selection funnel.
//
// KR: Naver 업종 names (m.stock.naver.com/api/stocks/industry, 79 groups).
// US: GICS sector names (S&P 500 constituents file) → SPDR sector ETF ids; for
//     Nasdaq-100 members outside the S&P 500, the TRBC economic sector Naver
//     reports is used as an approximation (labeled).
// Changing a mapping changes sector membership and so breadth and sector
// scores: bump ASSUMPTIONS_VERSION when you edit it.

export const KR_INDUSTRY_SECTOR: Record<string, string | null> = {
  반도체와반도체장비: "semis",
  전기제품: "battery", // 2차전지 셀·소재 대형주가 이 업종에 분류됨
  자동차: "auto",
  자동차부품: "auto",
  제약: "bio",
  생물공학: "bio",
  생명과학도구및서비스: "bio",
  건강관리장비와용품: "bio",
  건강관리업체및서비스: "bio",
  건강관리기술: "bio",
  은행: "financials",
  증권: "financials",
  손해보험: "financials",
  생명보험: "financials",
  기타금융: "financials",
  카드: "financials",
  창업투자: "financials",
  양방향미디어와서비스: "internet",
  게임엔터테인먼트: "internet",
  소프트웨어: "internet",
  IT서비스: "internet",
  조선: "heavy",
  우주항공과국방: "heavy",
  기계: "heavy",
  전기장비: "heavy",
  화학: "energychem",
  석유와가스: "energychem",
  에너지장비및서비스: "energychem",
  철강: "steel",
  비철금속: "steel",
  무선통신서비스: "telecom",
  다각화된통신서비스: "telecom",
  방송과엔터테인먼트: "entertainment",
  광고: "entertainment",
  화장품: "cosmetics",
  가정용품: "cosmetics",
  건설: "construction",
  건축자재: "construction",
  건축제품: "construction",

  // No sector ETF of ours follows these (checked 2026-12-26 against the holdings of 16 theme/sector
  // ETFs: at most a quarter to a half of an industry's members, usually one stock, is in any of them).
  // They stay null on purpose: market RS as usual, and the funnel ranks them inside their own 업종.
  식품: null,
  음료: null,
  담배: null,
  전자장비와기기: null,
  전자제품: null,
  핸드셋: null,
  통신장비: null,
  디스플레이패널: null,
  디스플레이장비및부품: null,
  복합기업: null,
  무역회사와판매업체: null,
  "섬유,의류,신발,호화품": null,
  백화점과일반상점: null,
  인터넷과카탈로그소매: null,
  가정용기기와용품: null,
  가구: null,
  "호텔,레스토랑,레저": null,
  부동산: null,
  항공사: null,
  해운사: null,
  항공화물운송과물류: null,
  도로와철도운송: null,
  운송인프라: null,
  전기유틸리티: null,
  가스유틸리티: null,
  복합유틸리티: null,
  상업서비스와공급품: null,
  포장재: null,
};

export const US_GICS_SECTOR: Record<string, string> = {
  "Information Technology": "tech",
  "Communication Services": "comm",
  "Consumer Discretionary": "discretionary",
  "Consumer Staples": "staples",
  Financials: "financials",
  "Health Care": "health",
  Industrials: "industrials",
  Energy: "energy",
  Materials: "materials",
  Utilities: "utilities",
  "Real Estate": "realestate",
};

/** TRBC economic sector (first two digits of Naver's industry code) → nearest GICS-based sector. Approximate. */
export const US_TRBC_SECTOR: Record<string, string> = {
  "50": "energy",
  "51": "materials",
  "52": "industrials",
  "53": "discretionary",
  "54": "staples",
  "55": "financials",
  "56": "health",
  "57": "tech",
  "59": "utilities",
  "60": "realestate",
};
