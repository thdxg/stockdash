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
      aria-label="거래소 장 상태 (휴장일 달력 기준)"
      title="휴장일 달력(data/calendar/market-holidays.json) 기준: 공휴일·임시 휴장·조기 폐장·개장 지연을 반영합니다. 달력 범위 밖 연도는 주말만 휴장으로 추정합니다."
    >
      {(sessions ?? PLACEHOLDER).map((s) => (
        <SessionPill key={s.id} s={s} compact={compact} loading={!sessions} />
      ))}
    </div>
  );
}

const PLACEHOLDER: SessionInfo[] = [
  { id: "krx", label: "KRX", state: "closed", clock: "--:--", tz: "Asia/Seoul", zone: "KST", holiday: null, special: null, covered: true },
  { id: "nyse", label: "NYSE", state: "closed", clock: "--:--", tz: "America/New_York", zone: "ET", holiday: null, special: null, covered: true },
];

function SessionPill({ s, compact, loading }: { s: SessionInfo; compact: boolean; loading: boolean }) {
  const open = s.state === "open";
  return (
    <span
      className="inline-flex items-center gap-1.5 whitespace-nowrap"
      title={[s.holiday && s.state === "holiday" ? `휴장: ${s.holiday}` : null, s.special, s.covered ? null : "달력 범위 밖: 주말만 반영 (추정)"].filter(Boolean).join(" · ") || undefined}
    >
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
      <span className={cn("text-muted-foreground", loading && "invisible")}>
        {STATE_LABEL[s.state]}
        {!compact && s.special && s.state !== "holiday" && <span className="text-warning"> ({s.special})</span>}
        {!s.covered && "(추정)"}
      </span>
      {!compact && (
        <span className="num text-muted-foreground">
          {s.clock} <span className="text-[10px]">{s.zone}</span>
        </span>
      )}
    </span>
  );
}
