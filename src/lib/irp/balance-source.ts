// Where IRP balances come from. Today: entered by hand (products + quantities
// in irp_products, cash in the IRP account settings). Later: a broker adapter,
// e.g. 한국투자증권 Open API 연금 잔고 조회, can implement the same interface and
// its result can be written back with `applyBalance` (not implemented yet:
// no API key or endpoint is wired in this app).
//
// An adapter must return what the broker reports, not estimates: quantities,
// cash and (if given) the broker's valuation. Prices for listed products are
// still taken from our own market data so manual and synced balances are
// valued the same way.

import { getSettings } from "../portfolio-store";
import { listIrpProducts } from "./store";

export type IrpBalanceHolding = {
  /** KRX code with suffix (360750.KS) when listed; null for unlisted products. */
  symbol: string | null;
  name: string;
  qty: number;
  /** Broker valuation if the source has one (unlisted products need it). */
  value: number | null;
};

export type IrpBalance = {
  source: IrpBalanceSourceId;
  /** When the source's numbers are from (ISO). Manual input: last edit time. */
  asOf: string | null;
  cash: number;
  holdings: IrpBalanceHolding[];
};

export type IrpBalanceSourceId = "manual" | "kis";

export interface IrpBalanceSource {
  id: IrpBalanceSourceId;
  label: string;
  /** Read-only: fetches the current balance. Never places orders. */
  load(): Promise<IrpBalance>;
}

/** Manual input (the only source for now). */
export const manualIrpSource: IrpBalanceSource = {
  id: "manual",
  label: "수동 입력",
  async load() {
    const [products, settings] = await Promise.all([listIrpProducts(), getSettings()]);
    const asOf = products.reduce<string | null>((m, p) => (m == null || p.updatedAt > m ? p.updatedAt : m), null);
    return {
      source: "manual",
      asOf,
      cash: settings.accounts.irp.balances.KRW.cash,
      holdings: products.map((p) => ({ symbol: p.symbol, name: p.name, qty: p.qty, value: p.manualValue })),
    };
  },
};

/** The source in use. Swap in a KIS adapter here once it exists. */
export function irpBalanceSource(): IrpBalanceSource {
  return manualIrpSource;
}
