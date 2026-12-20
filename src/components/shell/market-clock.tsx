"use client";

import { useSyncExternalStore } from "react";
import { cn } from "@/lib/utils";
import { STATE_LABEL, sessionsAt, type SessionInfo } from "./market-session";

// One shared 15-second ticker; the snapshot only changes when the minute does.
let cached: { key: string; value: SessionInfo[] } | null = null;
function snapshot() {
  const now = new Date();
  const key = `${now.getUTCHours()}:${now.getUTCMinutes()}`;
  if (cached?.key !== key) cached = { key, value: sessionsAt(now) };
  return cached.value;
}
function subscribe(cb: () => void) {
  const id = setInterval(cb, 15_000);
  return () => clearInterval(id);
}
const serverSnapshot = () => null;

/** Live KRX / NYSE session status with the local exchange clock. */
export function MarketClock({ className, compact = false }: { className?: string; compact?: boolean }) {
  const sessions = useSyncExternalStore(subscribe, snapshot, serverSnapshot);
  return (
    <div
      className={cn("flex items-center gap-3 text-[11px] leading-none", className)}
      aria-label="거래소 장 상태 (주말만 휴장으로 추정, 공휴일 미반영)"
      title="주말만 휴장으로 추정합니다. 거래소 공휴일·조기 폐장은 반영하지 않습니다."
    >
      {(sessions ?? PLACEHOLDER).map((s) => (
        <SessionPill key={s.id} s={s} compact={compact} loading={!sessions} />
      ))}
    </div>
  );
}

const PLACEHOLDER: SessionInfo[] = [
  { id: "krx", label: "KRX", state: "closed", clock: "--:--", tz: "Asia/Seoul", zone: "KST" },
  { id: "nyse", label: "NYSE", state: "closed", clock: "--:--", tz: "America/New_York", zone: "ET" },
];

function SessionPill({ s, compact, loading }: { s: SessionInfo; compact: boolean; loading: boolean }) {
  const open = s.state === "open";
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <span
        aria-hidden
        className={cn(
          "relative inline-flex size-1.5 rounded-full",
          loading ? "bg-muted-foreground/40" : open ? "bg-positive" : s.state === "holiday" ? "bg-muted-foreground/50" : "bg-warning",
        )}
      >
        {open && !loading && <span className="absolute inset-0 animate-ping rounded-full bg-positive/60 motion-reduce:hidden" />}
      </span>
      <span className="font-medium text-foreground">{s.label}</span>
      <span className={cn("text-muted-foreground", loading && "invisible")}>{STATE_LABEL[s.state]}</span>
      {!compact && (
        <span className="num text-muted-foreground">
          {s.clock} <span className="text-[10px]">{s.zone}</span>
        </span>
      )}
    </span>
  );
}
