"use client";

import { useState, useTransition } from "react";
import { Play } from "lucide-react";
import { runJobAction } from "@/app/job-actions";
import { Button } from "@/components/ui/button";
import type { CronRunRow } from "@/lib/cron-log";

const JOBS = [
  { job: "universe", market: "kr", label: "한국 종목 목록 갱신" },
  { job: "universe", market: "us", label: "미국 종목 목록 갱신" },
  { job: "prices", market: "kr", label: "한국 가격 수집" },
  { job: "prices", market: "us", label: "미국 가격 수집" },
] as const;

const when = (iso: string) => new Date(iso).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });

export function JobButtons({ runs }: { runs: CronRunRow[] }) {
  const [pending, start] = useTransition();
  const [active, setActive] = useState<string | null>(null);
  const [result, setResult] = useState<{ key: string; ok: boolean; text: string } | null>(null);
  return (
    <ul className="space-y-3">
      {JOBS.map(({ job, market, label }) => {
        const key = `${job}:${market}`;
        const last = runs.find((r) => r.job === job && r.market === market);
        const running = pending && active === key;
        return (
          <li key={key} className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={pending}
              onClick={() => {
                setActive(key);
                setResult(null);
                start(async () => {
                  try {
                    const r = await runJobAction(job, market);
                    setResult({ key, ok: r.ok, text: r.ok ? r.data.message : r.error });
                  } catch {
                    setResult({ key, ok: false, text: "응답을 받지 못했습니다. 잠시 후 마지막 실행 시각을 확인하세요." });
                  }
                });
              }}
            >
              <Play /> {running ? "실행 중…" : label}
            </Button>
            <span className="text-xs text-muted-foreground">
              마지막 실행: {last ? `${when(last.startedAt)} KST · ${last.ok ? "성공" : `실패${last.message ? ` (${last.message})` : ""}`}` : "기록 없음"}
            </span>
            {result?.key === key && (
              <span role="status" className={result.ok ? "text-xs font-medium" : "text-xs text-destructive"}>
                {result.text}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
