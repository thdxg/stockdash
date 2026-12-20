// Client-side approximation of exchange sessions. Weekends count as 휴장;
// exchange holidays are not modeled (the label says "추정").

export type SessionState = "open" | "closed" | "holiday";
export type SessionInfo = { id: "krx" | "nyse"; label: string; state: SessionState; clock: string; tz: string; zone: string };

const SESSIONS = [
  { id: "krx", label: "KRX", tz: "Asia/Seoul", zone: "KST", open: 9 * 60, close: 15 * 60 + 30 },
  { id: "nyse", label: "NYSE", tz: "America/New_York", zone: "ET", open: 9 * 60 + 30, close: 16 * 60 },
] as const;

function partsIn(date: Date, tz: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return { weekday: get("weekday"), hour: Number(get("hour")), minute: Number(get("minute")) };
}

export function sessionsAt(date: Date): SessionInfo[] {
  return SESSIONS.map((s) => {
    const { weekday, hour, minute } = partsIn(date, s.tz);
    const mins = hour * 60 + minute;
    const weekend = weekday === "Sat" || weekday === "Sun";
    const state: SessionState = weekend ? "holiday" : mins >= s.open && mins < s.close ? "open" : "closed";
    const clock = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
    return { id: s.id, label: s.label, state, clock, tz: s.tz, zone: s.zone };
  });
}

export const STATE_LABEL: Record<SessionState, string> = { open: "정규장", closed: "장 마감", holiday: "휴장" };
