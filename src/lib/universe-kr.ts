// Korean market (KRX) universe. Daily bars for these symbols come from Naver's
// chart API (see market-data.ts); FX/US tiles still come from Yahoo.
// Note: Yahoo does not serve VKOSPI, and ^KS200 has no daily history there,
// so the KOSPI 200 tile uses the KODEX 200 ETF and no volatility index is set.
// ^KQ11 (코스닥 지수) has 2y of daily history and is the benchmark for .KQ stocks.

import type { MarketConfig, MarketTicker, Sector } from "./universe";

const KR_SECTORS: Sector[] = [
  {
    id: "semis",
    name: "반도체",
    etf: "091160.KS",
    stocks: ["005930.KS", "000660.KS", "042700.KS", "000990.KS", "403870.KQ", "058470.KQ", "240810.KQ"],
  },
  {
    id: "battery",
    name: "2차전지",
    etf: "305720.KS",
    stocks: ["373220.KS", "006400.KS", "003670.KS", "066970.KS", "247540.KQ", "086520.KQ"],
  },
  {
    id: "auto",
    name: "자동차",
    etf: "091180.KS",
    stocks: ["005380.KS", "000270.KS", "012330.KS", "086280.KS", "161390.KS", "204320.KS"],
  },
  {
    id: "bio",
    name: "바이오/헬스케어",
    etf: "244580.KS",
    stocks: ["207940.KS", "068270.KS", "000100.KS", "128940.KS", "326030.KS", "196170.KQ", "028300.KQ"],
  },
  {
    id: "financials",
    name: "금융",
    etf: "139270.KS",
    stocks: ["105560.KS", "055550.KS", "086790.KS", "316140.KS", "323410.KS", "032830.KS", "006800.KS"],
  },
  {
    id: "internet",
    name: "인터넷/게임",
    etf: "365000.KS",
    stocks: ["035420.KS", "035720.KS", "259960.KS", "036570.KS", "251270.KS", "377300.KS"],
  },
  {
    id: "heavy",
    name: "조선/방산",
    etf: "139230.KS",
    stocks: ["329180.KS", "009540.KS", "042660.KS", "010140.KS", "012450.KS", "064350.KS", "079550.KS"],
  },
  {
    id: "energychem",
    name: "화학/에너지",
    etf: "117460.KS",
    stocks: ["051910.KS", "096770.KS", "010950.KS", "011170.KS", "078930.KS"],
  },
  {
    id: "steel",
    name: "철강/소재",
    etf: "117680.KS",
    stocks: ["005490.KS", "004020.KS", "010130.KS", "103140.KS", "001430.KS"],
  },
  {
    id: "telecom",
    name: "통신",
    etf: "315270.KS",
    stocks: ["017670.KS", "030200.KS", "032640.KS", "402340.KS"],
  },
  {
    id: "entertainment",
    name: "엔터/미디어",
    etf: "228810.KS",
    stocks: ["352820.KS", "041510.KQ", "035900.KQ", "122870.KQ", "253450.KQ", "035760.KQ"],
  },
  {
    id: "cosmetics",
    name: "화장품/소비재",
    etf: "228790.KS",
    stocks: ["090430.KS", "051900.KS", "278470.KS", "192820.KS", "161890.KS"],
  },
  {
    // Added with the wide universe (가정값 v5): Naver 업종 건설·건축자재·건축제품.
    id: "construction",
    name: "건설",
    etf: "117700.KS",
    stocks: ["000720.KS", "028260.KS", "006360.KS", "047040.KS", "375500.KS"],
  },
];

const KR_TICKERS: MarketTicker[] = [
  { symbol: "^KS11", label: "코스피", kind: "index" },
  { symbol: "^KQ11", label: "코스닥", kind: "index" },
  { symbol: "069500.KS", label: "코스피200 (KODEX 200 ETF)", kind: "index" },
  { symbol: "KRW=X", label: "원/달러 환율", kind: "fx" },
  { symbol: "^GSPC", label: "S&P 500", kind: "index" },
  { symbol: "^IXIC", label: "나스닥", kind: "index" },
  { symbol: "^SOX", label: "필라델피아 반도체", kind: "index" },
  { symbol: "CL=F", label: "WTI 원유", kind: "commodity" },
  { symbol: "GC=F", label: "금", kind: "commodity" },
  { symbol: "BTC-KRW", label: "비트코인 (원화)", kind: "crypto" },
];

const KR_NAMES: Record<string, string> = {
  // Benchmark and sector ETFs
  "069500.KS": "KODEX 200",
  "091160.KS": "KODEX 반도체",
  "305720.KS": "KODEX 2차전지산업",
  "091180.KS": "KODEX 자동차",
  "244580.KS": "KODEX 바이오",
  "139270.KS": "TIGER 200 금융",
  "365000.KS": "TIGER 인터넷TOP10",
  "139230.KS": "TIGER 200 중공업",
  "117460.KS": "KODEX 에너지화학",
  "117680.KS": "KODEX 철강",
  "315270.KS": "TIGER 200 커뮤니케이션서비스",
  "228810.KS": "TIGER 미디어컨텐츠",
  "228790.KS": "TIGER 화장품",
  // 반도체
  "005930.KS": "삼성전자",
  "000660.KS": "SK하이닉스",
  "042700.KS": "한미반도체",
  "000990.KS": "DB하이텍",
  "403870.KQ": "HPSP",
  "058470.KQ": "리노공업",
  "240810.KQ": "원익IPS",
  // 2차전지
  "373220.KS": "LG에너지솔루션",
  "006400.KS": "삼성SDI",
  "003670.KS": "포스코퓨처엠",
  "066970.KS": "엘앤에프",
  "247540.KQ": "에코프로비엠",
  "086520.KQ": "에코프로",
  // 자동차
  "005380.KS": "현대차",
  "000270.KS": "기아",
  "012330.KS": "현대모비스",
  "086280.KS": "현대글로비스",
  "161390.KS": "한국타이어앤테크놀로지",
  "204320.KS": "HL만도",
  // 바이오/헬스케어
  "207940.KS": "삼성바이오로직스",
  "068270.KS": "셀트리온",
  "000100.KS": "유한양행",
  "128940.KS": "한미약품",
  "326030.KS": "SK바이오팜",
  "196170.KQ": "알테오젠",
  "028300.KQ": "HLB",
  // 금융
  "105560.KS": "KB금융",
  "055550.KS": "신한지주",
  "086790.KS": "하나금융지주",
  "316140.KS": "우리금융지주",
  "323410.KS": "카카오뱅크",
  "032830.KS": "삼성생명",
  "006800.KS": "미래에셋증권",
  // 인터넷/게임
  "035420.KS": "NAVER",
  "035720.KS": "카카오",
  "259960.KS": "크래프톤",
  "036570.KS": "엔씨소프트",
  "251270.KS": "넷마블",
  "377300.KS": "카카오페이",
  // 조선/방산
  "329180.KS": "HD현대중공업",
  "009540.KS": "HD한국조선해양",
  "042660.KS": "한화오션",
  "010140.KS": "삼성중공업",
  "012450.KS": "한화에어로스페이스",
  "064350.KS": "현대로템",
  "079550.KS": "LIG넥스원",
  // 화학/에너지
  "051910.KS": "LG화학",
  "096770.KS": "SK이노베이션",
  "010950.KS": "S-Oil",
  "011170.KS": "롯데케미칼",
  "078930.KS": "GS",
  // 철강/소재
  "005490.KS": "POSCO홀딩스",
  "004020.KS": "현대제철",
  "010130.KS": "고려아연",
  "103140.KS": "풍산",
  "001430.KS": "세아베스틸지주",
  // 통신
  "017670.KS": "SK텔레콤",
  "030200.KS": "KT",
  "032640.KS": "LG유플러스",
  "402340.KS": "SK스퀘어",
  // 엔터/미디어
  "352820.KS": "하이브",
  "041510.KQ": "에스엠",
  "035900.KQ": "JYP Ent.",
  "122870.KQ": "와이지엔터테인먼트",
  "253450.KQ": "스튜디오드래곤",
  "035760.KQ": "CJ ENM",
  // 화장품/소비재
  "090430.KS": "아모레퍼시픽",
  "051900.KS": "LG생활건강",
  "278470.KS": "에이피알",
  "192820.KS": "코스맥스",
  "161890.KS": "한국콜마",
  // 건설
  "000720.KS": "현대건설",
  "028260.KS": "삼성물산",
  "006360.KS": "GS건설",
  "047040.KS": "대우건설",
  "375500.KS": "DL이앤씨",
  // Market tiles
  "^KS11": "코스피",
  "^KQ11": "코스닥",
  "KRW=X": "원/달러 환율",
  "^GSPC": "S&P 500",
  "^IXIC": "나스닥",
  "^SOX": "필라델피아 반도체",
  "CL=F": "WTI 원유",
  "GC=F": "금",
  "BTC-KRW": "비트코인 (원화)",
};

export const KR: MarketConfig = {
  id: "kr",
  label: "한국",
  currency: "KRW",
  benchmark: "069500.KS",
  // 코스피200 ≠ 코스피: the benchmark is the KOSPI 200 index, tracked here via the KODEX 200 ETF.
  benchmarkLabel: "코스피200 (KODEX 200 ETF)",
  // KOSDAQ stocks are compared with the KOSDAQ composite index, not with KOSPI 200.
  subBenchmarks: [{ suffix: ".KQ", symbol: "^KQ11", label: "코스닥 지수" }],
  tickers: KR_TICKERS,
  sectors: KR_SECTORS,
  names: KR_NAMES,
};
