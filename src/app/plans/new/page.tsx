import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { PrivateGate } from "@/components/portfolio/private-gate";
import { getSettings } from "@/lib/portfolio-store";
import { PlanForm } from "../plan-form";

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
  return <PlanForm plan={null} settings={await getSettings()} initialSymbol={symbol} />;
}
