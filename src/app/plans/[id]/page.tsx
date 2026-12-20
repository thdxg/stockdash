import { Suspense } from "react";
import { notFound } from "next/navigation";
import { Skeleton } from "@/components/ui/skeleton";
import { PrivateGate } from "@/components/portfolio/private-gate";
import { getPlan, getSettings } from "@/lib/portfolio-store";
import { PlanForm } from "../plan-form";

export const metadata = { title: "매매계획 편집 · StockDash" };

export default function EditPlanPage({ params }: PageProps<"/plans/[id]">) {
  return (
    <Suspense fallback={<Skeleton className="h-[800px] w-full" />}>
      <PrivateGate path="/plans">
        <EditPlan params={params} />
      </PrivateGate>
    </Suspense>
  );
}

async function EditPlan({ params }: { params: PageProps<"/plans/[id]">["params"] }) {
  const { id } = await params;
  const [plan, settings] = await Promise.all([getPlan(id), getSettings()]);
  if (!plan) notFound();
  if (plan.status === "executed" || plan.status === "cancelled") {
    return (
      <p className="text-sm text-muted-foreground">
        체결·취소된 계획은 판단 당시 기록을 보존하기 위해 수정하지 않습니다. 복기는 매매일지에 남기세요.
      </p>
    );
  }
  return <PlanForm plan={plan} settings={settings} />;
}
