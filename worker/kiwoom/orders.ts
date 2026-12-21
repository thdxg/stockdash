// Order API (kt10000 매수 / kt10001 매도 / kt10003 취소). Compiled in, OFF by default.
//
// This stage never sends orders: every function refuses unless
// ORDER_EXECUTION_ENABLED=true, and nothing in the sync calls them. The app's
// order drafts (/broker) are for the owner to copy and enter by hand.
//
//   kt10000 / kt10001 body: {dmst_stex_tp: "KRX", stk_cd, ord_qty, ord_uv, trde_tp, cond_uv}
//     trde_tp: "0" 보통(지정가), "3" 시장가, "28" 스톱지정가 (cond_uv = 조건가)
//     → {ord_no, dmst_stex_tp, return_code, return_msg}
//   kt10003 body: {dmst_stex_tp, orig_ord_no, stk_cd, cncl_qty ("0" = 전량)}
// (Field names per the REST guide; verify against the live guide before enabling.)

import type { WorkerConfig } from "../config";
import type { Logger } from "../log";
import { type KiwoomClient, KiwoomError } from "./client";
import { ORDR } from "./tr";

export class OrderDisabledError extends Error {
  constructor() {
    super("주문 실행이 비활성화되어 있습니다 (ORDER_EXECUTION_ENABLED=false). 이번 단계에서는 주문을 보내지 않습니다.");
  }
}

export type OrderRequest = {
  side: "buy" | "sell";
  code: string;
  qty: number;
  /** Limit price; omitted for a market order. */
  price?: number;
  kind: "limit" | "market" | "stopLimit";
  /** Trigger price for a stop-limit order. */
  trigger?: number;
};

const TRDE_TP: Record<OrderRequest["kind"], string> = { limit: "0", market: "3", stopLimit: "28" };

export function orderBody(o: OrderRequest): Record<string, string> {
  if (!/^\d{6}$/.test(o.code)) throw new Error(`종목코드가 올바르지 않습니다: ${o.code}`);
  if (!Number.isInteger(o.qty) || o.qty <= 0) throw new Error(`수량이 올바르지 않습니다: ${o.qty}`);
  if (o.kind !== "market" && !(o.price && o.price > 0)) throw new Error("지정가 주문에는 가격이 필요합니다.");
  if (o.kind === "stopLimit" && !(o.trigger && o.trigger > 0)) throw new Error("스톱지정가 주문에는 조건가가 필요합니다.");
  return {
    dmst_stex_tp: "KRX",
    stk_cd: o.code,
    ord_qty: String(o.qty),
    ord_uv: o.kind === "market" ? "" : String(o.price),
    trde_tp: TRDE_TP[o.kind],
    cond_uv: o.kind === "stopLimit" ? String(o.trigger) : "",
  };
}

export class OrderApi {
  constructor(
    private readonly client: KiwoomClient,
    private readonly cfg: WorkerConfig,
    private readonly log: Logger,
  ) {}

  private guard() {
    if (!this.cfg.orderExecutionEnabled) throw new OrderDisabledError();
  }

  async place(o: OrderRequest): Promise<{ orderNo: string }> {
    this.guard();
    const body = orderBody(o);
    const apiId = o.side === "buy" ? "kt10000" : "kt10001";
    this.log.warn("ORDER SEND", { apiId, mode: this.cfg.mode, code: o.code, qty: o.qty, kind: o.kind });
    // Orders are never retried automatically: a timeout may still have reached the exchange.
    const r = await this.client.call<{ ord_no?: string }>(apiId, ORDR, body, undefined, { retry: false });
    if (!r.body.ord_no) throw new KiwoomError("주문번호 없음", apiId, null, null, false);
    return { orderNo: String(r.body.ord_no) };
  }

  async cancel(code: string, origOrderNo: string, qty = 0): Promise<{ orderNo: string }> {
    this.guard();
    const r = await this.client.call<{ ord_no?: string }>("kt10003", ORDR, { dmst_stex_tp: "KRX", orig_ord_no: origOrderNo, stk_cd: code, cncl_qty: String(qty) }, undefined, { retry: false });
    return { orderNo: String(r.body.ord_no ?? "") };
  }
}
