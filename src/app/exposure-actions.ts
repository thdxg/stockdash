"use server";

// Server actions for the consolidated portfolio view (/exposure): concentration
// limits, owner exceptions and the hand-entered ETF top 10. Outside the book
// (PORTFOLIO_ASSUMPTIONS_VERSION). Every action checks access itself (guarded).

import { refresh } from "next/cache";
import { InvalidInput, guarded, isDate, reqNum, text } from "@/lib/action-guard";
import { getSettings, saveSettings, today } from "@/lib/portfolio-store";
import { type ActionResult, normalizeSymbol } from "@/lib/portfolio-types";
import { type ConcentrationKind, type PortfolioLimits, mergePortfolioSettings } from "@/lib/exposure/settings";
import { fetchNaverEtf, listLookThrough, saveAuto, saveManual, type ManualLookThrough } from "@/lib/exposure/lookthrough";

const KINDS: ConcentrationKind[] = ["stock", "sector", "currency"];

export async function savePortfolioLimitsAction(_prev: unknown, f: FormData): Promise<ActionResult> {
  return guarded(async () => {
    const pct = (k: string, label: string) => {
      const n = reqNum(f, k, label);
      if (n <= 0 || n > 100) throw new InvalidInput(`${label}은(는) 0 초과 100 이하여야 합니다 (100 = 한도 없음).`);
      return n;
    };
    const near = reqNum(f, "nearRatio", "근접 기준");
    if (near < 0.1 || near > 1) throw new InvalidInput("근접 기준은 0.1~1 사이입니다 (0.8 = 한도의 80%부터 근접).");
    const limits: PortfolioLimits = {
      maxStockPct: pct("maxStockPct", "단일 종목 한도 %"),
      maxSectorPct: pct("maxSectorPct", "단일 섹터 한도 %"),
      maxForeignCurrencyPct: pct("maxForeignCurrencyPct", "단일 외화 한도 %"),
      maxHomeCurrencyPct: pct("maxHomeCurrencyPct", "원화 한도 %"),
      nearRatio: near,
    };
    const s = await getSettings();
    await saveSettings({ ...s, portfolio: mergePortfolioSettings({ ...s.portfolio, limits }) });
    refresh();
  });
}

/** Mark a bucket over its limit as a deliberate exception (사용자 예외). It stays visible everywhere. */
export async function addExceptionAction(_prev: unknown, f: FormData): Promise<ActionResult> {
  return guarded(async () => {
    const kind = text(f, "kind") as ConcentrationKind;
    const key = text(f, "key");
    const label = text(f, "label") || key;
    if (!KINDS.includes(kind) || !key) throw new InvalidInput("예외 대상이 올바르지 않습니다.");
    const note = text(f, "note").slice(0, 200);
    if (!note) throw new InvalidInput("예외 사유를 적어 주세요 (예: 장기 보유 의도, 재검토 시점).");
    const s = await getSettings();
    const exceptions = [...s.portfolio.exceptions.filter((e) => !(e.kind === kind && e.key === key)), { kind, key, label, note, createdAt: today() }];
    await saveSettings({ ...s, portfolio: mergePortfolioSettings({ ...s.portfolio, exceptions }) });
    refresh();
  });
}

export async function removeExceptionAction(kind: string, key: string): Promise<ActionResult> {
  return guarded(async () => {
    const s = await getSettings();
    const exceptions = s.portfolio.exceptions.filter((e) => !(e.kind === kind && e.key === key));
    await saveSettings({ ...s, portfolio: { ...s.portfolio, exceptions } });
    refresh();
  });
}

const MAX_ROWS = 10;

/** Hand-entered top 10 with its 기준일 (overrides Naver's constituent list; breakdowns stay from Naver). */
export async function saveManualLookThroughAction(_prev: unknown, f: FormData): Promise<ActionResult> {
  return guarded(async () => {
    const symbol = text(f, "symbol");
    if (!symbol) throw new InvalidInput("ETF 코드가 없습니다.");
    const name = text(f, "name");
    const asOf = text(f, "asOf");
    if (!isDate(asOf)) throw new InvalidInput("기준일을 YYYY-MM-DD로 입력하세요 (운용사 PDF·구성종목 공시일).");
    if (asOf > today()) throw new InvalidInput("기준일이 오늘보다 늦습니다.");
    const constituents: ManualLookThrough["constituents"] = [];
    for (let i = 0; i < MAX_ROWS; i++) {
      const n = text(f, `c${i}.name`);
      const w = text(f, `c${i}.weight`).replace(/[%,]/g, "");
      const code = text(f, `c${i}.symbol`).toUpperCase();
      if (!n && !w && !code) continue;
      if (!n) throw new InvalidInput(`${i + 1}번째 줄: 종목명을 입력하세요.`);
      const weight = Number(w);
      if (!(weight > 0 && weight <= 100)) throw new InvalidInput(`${n}: 비중(%)은 0 초과 100 이하입니다.`);
      const sym = code ? (/^[0-9A-Z]{6}$/.test(code) ? `${code}.KS` : normalizeSymbol(code)) : null;
      constituents.push({ symbol: sym, name: n, weightPct: weight });
    }
    if (!constituents.length) throw new InvalidInput("구성종목을 한 줄 이상 입력하세요.");
    const sum = constituents.reduce((a, c) => a + c.weightPct, 0);
    if (sum > 100.5) throw new InvalidInput(`비중 합계가 ${sum.toFixed(1)}%입니다 (100% 이하).`);
    const hedgedRaw = text(f, "hedged");
    await saveManual(symbol, name, {
      asOf,
      constituents,
      hedged: hedgedRaw === "yes" ? true : hedgedRaw === "no" ? false : undefined,
      note: text(f, "note").slice(0, 200) || undefined,
    });
    refresh();
  });
}

export async function clearManualLookThroughAction(symbol: string): Promise<ActionResult> {
  return guarded(async () => {
    await saveManual(symbol, "", null);
    refresh();
  });
}

/** Fetch Naver's ETF analysis again now (instead of waiting for the daily refresh). */
export async function refreshLookThroughAction(symbol: string): Promise<ActionResult> {
  return guarded(async () => {
    if (!/^[0-9A-Z]{6}\.(KS|KQ)$/.test(symbol)) throw new InvalidInput("국내 상장 ETF만 자동 조회됩니다. 해외 ETF는 수동 입력하세요.");
    const row = (await listLookThrough()).find((r) => r.symbol === symbol);
    const name = row?.name ?? symbol;
    try {
      const auto = await fetchNaverEtf(symbol, (code) => `${code}.KS`);
      await saveAuto(symbol, name, auto ? { auto, error: null } : { auto: null, error: null, notEtf: true });
    } catch (e) {
      await saveAuto(symbol, name, { auto: null, error: e instanceof Error ? e.message : String(e) });
      throw new InvalidInput(`조회 실패: ${e instanceof Error ? e.message : e} (이전 값 유지)`);
    }
    refresh();
  });
}
