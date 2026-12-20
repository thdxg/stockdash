// The instruments the dashboard tracks. Edit freely: add tickers to a sector,
// or add a sector with its benchmark ETF.

export type Sector = {
  id: string;
  name: string;
  etf: string;
  stocks: string[];
};

export const SECTORS: Sector[] = [
  {
    id: "tech",
    name: "기술",
    etf: "XLK",
    stocks: ["AAPL", "MSFT", "NVDA", "AVGO", "ORCL", "AMD", "CRM", "ADBE"],
  },
  {
    id: "comm",
    name: "커뮤니케이션 서비스",
    etf: "XLC",
    stocks: ["GOOGL", "META", "NFLX", "DIS", "TMUS", "VZ"],
  },
  {
    id: "discretionary",
    name: "임의소비재",
    etf: "XLY",
    stocks: ["AMZN", "TSLA", "HD", "MCD", "NKE", "BKNG", "LOW"],
  },
  {
    id: "staples",
    name: "필수소비재",
    etf: "XLP",
    stocks: ["WMT", "COST", "PG", "KO", "PEP", "PM"],
  },
  {
    id: "financials",
    name: "금융",
    etf: "XLF",
    stocks: ["JPM", "BAC", "GS", "MS", "V", "MA", "BRK-B"],
  },
  {
    id: "health",
    name: "헬스케어",
    etf: "XLV",
    stocks: ["LLY", "UNH", "JNJ", "ABBV", "MRK", "TMO", "ISRG"],
  },
  {
    id: "industrials",
    name: "산업재",
    etf: "XLI",
    stocks: ["GE", "CAT", "RTX", "HON", "UBER", "DE", "LMT"],
  },
  {
    id: "energy",
    name: "에너지",
    etf: "XLE",
    stocks: ["XOM", "CVX", "COP", "SLB", "EOG", "OXY"],
  },
  {
    id: "materials",
    name: "소재",
    etf: "XLB",
    stocks: ["LIN", "SHW", "FCX", "NEM", "APD"],
  },
  {
    id: "utilities",
    name: "유틸리티",
    etf: "XLU",
    stocks: ["NEE", "SO", "DUK", "CEG", "VST"],
  },
  {
    id: "realestate",
    name: "부동산",
    etf: "XLRE",
    stocks: ["PLD", "AMT", "EQIX", "WELL", "SPG"],
  },
];

export type MarketTicker = { symbol: string; label: string; kind: "index" | "rate" | "commodity" | "crypto" | "fx" | "volatility" };

export const MARKET_TICKERS: MarketTicker[] = [
  { symbol: "SPY", label: "S&P 500", kind: "index" },
  { symbol: "QQQ", label: "Nasdaq 100", kind: "index" },
  { symbol: "DIA", label: "다우 30", kind: "index" },
  { symbol: "IWM", label: "러셀 2000", kind: "index" },
  { symbol: "^VIX", label: "VIX", kind: "volatility" },
  { symbol: "^TNX", label: "미 10년물 금리", kind: "rate" },
  { symbol: "DX-Y.NYB", label: "달러 인덱스", kind: "fx" },
  { symbol: "GC=F", label: "금", kind: "commodity" },
  { symbol: "CL=F", label: "WTI 원유", kind: "commodity" },
  { symbol: "BTC-USD", label: "비트코인", kind: "crypto" },
];

export const BENCHMARK = "SPY";

export function sectorOf(symbol: string): Sector | undefined {
  return SECTORS.find((s) => s.stocks.includes(symbol));
}
