import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { PrivateGate } from "@/components/portfolio/private-gate";
import { getSettings } from "@/lib/portfolio-store";
import { PlanForm } from "../plan-form";
import { loadBudgetBundle } from "@/lib/risk-budget/account";
import { getStockDetail } from "@/lib/snapshot";
import { planPrefill } from "@/lib/plan-prefill";
import { normalizeSymbol } from "@/lib/portfolio-types";

export const metadata = { title: "새 매매계획 · StockDash" };

export default function NewPlanPage({ searchParams }: PageProps<"/plans/new">) {
  return (
    <Suspense fallback={<Skeleton className="h-[800px] w-full" />}>
      <PrivateGate path="/plans/new">
        <NewPlan searchParams={searchParams} />
      </PrivateGate>
    </Suspense>
  );
}

async function NewPlan({ searchParams }: { searchParams: PageProps<"/plans/new">["searchParams"] }) {
  const sp = await searchParams;
  const symbol = Array.isArray(sp.symbol) ? sp.symbol[0] : sp.symbol;
  const from = Array.isArray(sp.from) ? sp.from[0] : sp.from;
  const [settings, budget, detail] = await Promise.all([
    getSettings(),
    loadBudgetBundle().catch(() => null),
    from === "chart" && symbol ? getStockDetail(normalizeSymbol(symbol)).catch(() => null) : Promise.resolve(null),
  ]);
  const prefill = detail ? planPrefill(detail) : null;
  return <PlanForm plan={null} settings={settings} initialSymbol={symbol} budget={budget} prefill={prefill} />;
}
