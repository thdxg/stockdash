// Kiwoom TRs used by the sync, and their parsing into the app's broker types.
//
// ⚠ Field names follow Kiwoom's REST guide as published (openapi.kiwoom.com, 국내주식 > 계좌).
// They could not be checked against the live guide from the development sandbox
// (the host is not reachable there), so every mapping is in this one file and the
// worker's `check` command prints the raw keys of each response: compare them with
// the guide on the server before switching to 실전. A missing field is parsed as
// null (shown as 미확인), never as 0.
//
//   kt00001  예수금상세현황요청        /api/dostk/acnt  {qry_tp: "3" (추정조회)}
//            → entr 예수금, d2_entra D+2 추정예수금, ord_alow_amt 주문가능금액
//   kt00018  계좌평가잔고내역요청      /api/dostk/acnt  {qry_tp: "1" (합산), dmst_stex_tp: "KRX"}
//            → tot_pur_amt, tot_evlt_amt, prsm_dpst_aset_amt 추정예탁자산,
//              acnt_evlt_remn_indv_tot[]: stk_cd, stk_nm, rmnd_qty 보유수량, trde_able_qty 매매가능수량,
//              pur_pric 매입가, cur_prc 현재가, evlt_amt 평가금액, evltv_prft 평가손익
//   ka10076  체결요청 (당일)           /api/dostk/acnt  {stk_cd: "", qry_tp: "0" 전체, sell_tp: "0" 전체, ord_no: "", stex_tp: "0" 통합}
//            → cntr[]: ord_no, stk_cd, stk_nm, io_tp_nm (…매수/…매도), ord_pric, ord_qty,
//              cntr_pric 체결가, cntr_qty 체결량 (주문 누적), tdy_trde_cmsn 당일매매수수료,
//              tdy_trde_tax 당일매매세금, ord_stt 주문상태, ord_tm 주문시간
//   ka10059  종목별투자자기관별요청      /api/dostk/stkinfo  {dt: YYYYMMDD, stk_cd, amt_qty_tp: "2" 수량, trde_tp: "0" 순매수, unit_tp: "1" 단주}
//            → stk_invsr_orgn[] (newest first): dt 일자, frgnr_invsr 외국인투자자 순매수
//
// 해외주식: the REST guide's 국내주식 TRs above are the only ones this worker uses. Whether
// Kiwoom REST serves US balances/fills could not be confirmed (sources disagree), and 모의투자
// is KRX only, so US sync reports "미지원" instead of guessing endpoints.

import { type BrokerFill, type BrokerHolding, type BrokerKrSnapshot, codeOf, knum, kprice } from "../../src/lib/broker/rules";
import type { KiwoomClient } from "./client";

export const ACNT = "/api/dostk/acnt";
export const ORDR = "/api/dostk/ordr";
export const STKINFO = "/api/dostk/stkinfo";

type Obj = Record<string, unknown>;
const list = (b: Obj, key: string): Obj[] => (Array.isArray(b[key]) ? (b[key] as Obj[]) : []);
const s = (v: unknown) => (v == null ? "" : String(v).trim());

export async function fetchDeposit(c: KiwoomClient): Promise<{ deposit: number | null; d2: number | null; orderable: number | null; raw: Obj }> {
  const r = await c.call<Obj>("kt00001", ACNT, { qry_tp: "3" });
  const b = r.body;
  return { deposit: knum(b.entr), d2: knum(b.d2_entra), orderable: knum(b.ord_alow_amt), raw: b };
}

export async function fetchBalance(c: KiwoomClient): Promise<{ totals: Pick<BrokerKrSnapshot, "equity" | "totalPurchase" | "totalEval">; holdings: BrokerHolding[]; raw: Obj[] }> {
  const pages = await c.callAll<Obj>("kt00018", ACNT, { qry_tp: "1", dmst_stex_tp: "KRX" });
  const first = pages[0] ?? {};
  const holdings: BrokerHolding[] = [];
  const byCode = new Map<string, BrokerHolding>();
  for (const p of pages)
    for (const h of list(p, "acnt_evlt_remn_indv_tot")) {
      const code = codeOf(s(h.stk_cd));
      const qty = knum(h.rmnd_qty) ?? 0;
      const row: BrokerHolding = {
        code,
        name: s(h.stk_nm),
        qty,
        sellableQty: knum(h.trde_able_qty),
        avgPrice: kprice(h.pur_pric),
        lastPrice: kprice(h.cur_prc),
        evalAmount: knum(h.evlt_amt),
        pnl: knum(h.evltv_prft),
      };
      // The same code can appear once per credit type: sum quantities.
      const prev = byCode.get(code);
      if (prev) {
        prev.qty += row.qty;
        prev.sellableQty = (prev.sellableQty ?? 0) + (row.sellableQty ?? 0);
        prev.evalAmount = (prev.evalAmount ?? 0) + (row.evalAmount ?? 0);
        prev.pnl = (prev.pnl ?? 0) + (row.pnl ?? 0);
      } else {
        byCode.set(code, row);
        holdings.push(row);
      }
    }
  return {
    totals: { equity: knum(first.prsm_dpst_aset_amt), totalPurchase: knum(first.tot_pur_amt), totalEval: knum(first.tot_evlt_amt) },
    holdings: holdings.filter((h) => h.qty > 0),
    raw: pages,
  };
}

/** "093015" → "09:30:15". */
const hms = (t: string) => (/^\d{6}$/.test(t) ? `${t.slice(0, 2)}:${t.slice(2, 4)}:${t.slice(4, 6)}` : t);

/** Today's orders with a fill (ka10076 lists today only; tradeDate is the KST date of the sync). */
export async function fetchTodayFills(c: KiwoomClient, tradeDate: string): Promise<{ fills: BrokerFill[]; raw: Obj[] }> {
  const pages = await c.callAll<Obj>("ka10076", ACNT, { stk_cd: "", qry_tp: "0", sell_tp: "0", ord_no: "", stex_tp: "0" });
  const fills: BrokerFill[] = [];
  for (const p of pages)
    for (const o of list(p, "cntr")) {
      const io = s(o.io_tp_nm);
      const side = /매도/.test(io) ? "sell" : /매수/.test(io) ? "buy" : null;
      const filledQty = knum(o.cntr_qty) ?? 0;
      const avg = kprice(o.cntr_pric);
      if (!side || !(filledQty > 0) || avg == null) continue;
      fills.push({
        orderNo: s(o.ord_no),
        tradeDate,
        code: codeOf(s(o.stk_cd)),
        name: s(o.stk_nm),
        side,
        orderQty: knum(o.ord_qty),
        orderPrice: kprice(o.ord_pric),
        filledQty,
        avgPrice: avg,
        fee: knum(o.tdy_trde_cmsn),
        tax: knum(o.tdy_trde_tax),
        time: hms(s(o.ord_tm)),
        status: s(o.ord_stt),
      });
    }
  return { fills, raw: pages };
}

/** Net-buying numbers can carry a doubled sign ("--1,234" = sold). */
export const netQty = (v: unknown): number | null => knum(typeof v === "string" ? v.trim().replace(/^--/, "-") : v);

/**
 * Foreign net buying (shares) summed over the given sessions. Every session must be in the
 * answer with a readable number; otherwise null with the reason, never a partial sum.
 */
export async function fetchForeignNet(c: KiwoomClient, code: string, sessions: string[]): Promise<{ net: number | null; note: string | null; raw: Obj }> {
  const latest = sessions.reduce((a, b) => (a > b ? a : b));
  const r = await c.call<Obj>("ka10059", STKINFO, { dt: latest.replaceAll("-", ""), stk_cd: code, amt_qty_tp: "2", trde_tp: "0", unit_tp: "1" });
  const byDate = new Map(list(r.body, "stk_invsr_orgn").map((x) => [s(x.dt), netQty(x.frgnr_invsr)]));
  let net = 0;
  for (const d of sessions) {
    const v = byDate.get(d.replaceAll("-", ""));
    if (v == null) return { net: null, note: `${d} 외국인 순매수 값 없음`, raw: r.body };
    net += v;
  }
  return { net, note: null, raw: r.body };
}

/** Field names of a response (for `worker check`: compare with the official guide). */
export function shapeOf(b: unknown): Record<string, string[]> {
  const o = (b ?? {}) as Obj;
  const out: Record<string, string[]> = { top: Object.keys(o).sort() };
  for (const [k, v] of Object.entries(o)) if (Array.isArray(v) && v[0] && typeof v[0] === "object") out[k] = Object.keys(v[0] as Obj).sort();
  return out;
}
