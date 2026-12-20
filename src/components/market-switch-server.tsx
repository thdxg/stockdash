import { Suspense } from "react";
import { getMarketId } from "@/lib/market-pref";
import { MarketSwitch } from "./market-switch";

async function Current() {
  return <MarketSwitch value={await getMarketId()} />;
}

export function MarketSwitchSlot() {
  return (
    <Suspense fallback={<MarketSwitch value={null} />}>
      <Current />
    </Suspense>
  );
}
