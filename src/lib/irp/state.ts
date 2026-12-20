// Server-side loader for the IRP page (and the IRP value in 통합 순자산).
// Personal data: callers check access first. Prices and market stages are
// public data and may come from caches; balances never do.

import { getSettings, today } from "../portfolio-store";
import { getQuotes } from "../portfolio-market";
import { getSnapshot } from "../snapshot";
import type { Settings } from "../portfolio-types";
import { irpBalanceSource, type IrpBalance } from "./balance-source";
import { listDcaPlans, listIrpProducts } from "./store";
import {
  type Allocation,
  type DcaPlan,
  type DcaStatus,
  type IrpProduct,
  type PricedHolding,
  type RebalanceDraft,
  type Stage,
  type StageInput,
  type StageTargets,
  allocation,
  dcaStatus,
  rebalanceDraft,
  stageTargets,
} from "./rules";

/** The book's 1st-step market stage per market (KOSPI 200 / S&P 500); null when the data could not be loaded. */
export async function marketStages(): Promise<StageInput & { labels: Record<"kr" | "us", string | null> }> {
  const one = async (id: "kr" | "us"): Promise<{ stage: Stage | null; label: string | null }> => {
    try {
      const snap = await getSnapshot(id);
      if (snap.regime.indexes.length === 0) return { stage: null, label: null };
      return { stage: snap.regime.stage, label: snap.regime.indexes[0]?.label ?? snap.benchmarkLabel };
    } catch {
      return { stage: null, label: null };
    }
  };
  const [kr, us] = await Promise.all([one("kr"), one("us")]);
  return { kr: kr.stage, us: us.stage, labels: { kr: kr.label, us: us.label } };
}

export type IrpView = {
  settings: Settings;
  balance: IrpBalance;
  products: IrpProduct[];
  holdings: PricedHolding[];
  /** Holdings the balance source reports that match no registered product. */
  unregistered: string[];
  stages: Awaited<ReturnType<typeof marketStages>>;
  targets: StageTargets;
  alloc: Allocation;
  draft: RebalanceDraft;
  extraCash: number;
  dca: { plan: DcaPlan; status: DcaStatus }[];
  priceTime: number | null;
};

export async function loadIrpView(opts: { extraCash?: number } = {}): Promise<IrpView> {
  const source = irpBalanceSource();
  const [settings, products, balance, dcaPlans, stages] = await Promise.all([
    getSettings(),
    listIrpProducts(),
    source.load(),
    listDcaPlans(),
    marketStages(),
  ]);
  const quotes = await getQuotes(products.flatMap((p) => (p.symbol ? [p.symbol] : [])));
  // Join the balance (what the account holds) to the registered products (how each is classified).
  const matched = new Set<number>();
  const holdings: PricedHolding[] = products.map((p) => {
    const i = balance.holdings.findIndex((h, k) => !matched.has(k) && (p.symbol ? h.symbol === p.symbol : h.name === p.name));
    if (i >= 0) matched.add(i);
    const h = i >= 0 ? balance.holdings[i] : null;
    const product = { ...p, qty: h?.qty ?? 0, manualValue: h ? h.value : p.manualValue };
    return { product, price: p.symbol ? (quotes.get(p.symbol)?.price ?? null) : null };
  });
  const unregistered = balance.holdings.filter((_, k) => !matched.has(k)).map((h) => h.name);

  const targets = stageTargets(settings.irp, stages);
  const extraCash = Math.max(0, opts.extraCash ?? 0);
  const alloc = allocation(holdings, balance.cash, settings.irp);
  const draft = rebalanceDraft({ holdings, cash: balance.cash, extraCash, targets: targets.targets, irp: settings.irp, buyable: holdings });
  const t = today();
  const dca = dcaPlans.map((plan) => ({ plan, status: dcaStatus(plan, targets.speed, t) }));
  const times = products.flatMap((p) => (p.symbol && quotes.get(p.symbol) ? [quotes.get(p.symbol)!.marketTime] : []));
  return {
    settings,
    balance,
    products,
    holdings,
    unregistered,
    stages,
    targets,
    alloc,
    draft,
    extraCash,
    dca,
    priceTime: times.length ? Math.max(...times) : null,
  };
}

/** IRP value from priced holdings + cash, or null when nothing is registered (then the settings balance is used). */
export async function irpLiveValue(): Promise<number | null> {
  const [settings, products, balance] = await Promise.all([getSettings(), listIrpProducts(), irpBalanceSource().load()]);
  if (products.length === 0) return null;
  const quotes = await getQuotes(products.flatMap((p) => (p.symbol ? [p.symbol] : [])));
  const holdings: PricedHolding[] = products.map((p) => ({ product: p, price: p.symbol ? (quotes.get(p.symbol)?.price ?? null) : null }));
  const a = allocation(holdings, balance.cash, settings.irp);
  return a.unpriced.length ? null : a.total;
}
