// Exchange sessions from the holiday calendar (data/calendar/market-holidays.json):
// weekends, KRX/NYSE holidays, early closes and late opens are applied. Years
// outside the file's coverage fall back to weekends only (`covered: false`).

import { sessionStatus, specialLabel, type SessionState } from "@/lib/calendar";

export type { SessionState } from "@/lib/calendar";
export type SessionInfo = {
  id: "krx" | "nyse";
  label: string;
  state: SessionState;
  clock: string;
  tz: string;
  zone: string;
  /** Holiday name (or 주말) when closed for the day. */
  holiday: string | null;
  /** Special hours today, e.g. "조기 폐장 13:00". */
  special: string | null;
  covered: boolean;
};

const SESSIONS = [
  { id: "krx", market: "kr", label: "KRX", tz: "Asia/Seoul", zone: "KST" },
  { id: "nyse", market: "us", label: "NYSE", tz: "America/New_York", zone: "ET" },
] as const;

export function sessionsAt(date: Date): SessionInfo[] {
  return SESSIONS.map((s) => {
    const st = sessionStatus(s.market, date);
    const clock = `${String(Math.floor(st.minutes / 60)).padStart(2, "0")}:${String(st.minutes % 60).padStart(2, "0")}`;
    return {
      id: s.id,
      label: s.label,
      state: st.state,
      clock,
      tz: s.tz,
      zone: s.zone,
      holiday: st.holiday,
      special: specialLabel(s.market, st.day),
      covered: st.covered,
    };
  });
}

export const STATE_LABEL: Record<SessionState, string> = { pre: "장 시작 전", open: "정규장", closed: "장 마감", holiday: "휴장" };
