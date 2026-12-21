"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, CheckCheck, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ackAlertAction, ackAllAlertsAction, runAlertCheckAction } from "@/app/alerts-actions";
import type { ActionResult } from "@/lib/portfolio-types";

function ActionButton<T>({
  run,
  children,
  confirmText,
  variant = "outline",
  done,
}: {
  run: () => Promise<ActionResult<T>>;
  children: React.ReactNode;
  confirmText?: string;
  variant?: "outline" | "ghost" | "default";
  done?: (d: T) => string;
}) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const router = useRouter();
  return (
    <span className="inline-flex items-center gap-2">
      <Button
        variant={variant}
        size="xs"
        disabled={pending}
        onClick={() => {
          if (confirmText && !confirm(confirmText)) return;
          start(async () => {
            const r = await run();
            setMsg(r.ok ? (done ? { ok: true, text: done(r.data) } : null) : { ok: false, text: r.error });
            router.refresh();
          });
        }}
      >
        {children}
      </Button>
      {pending && <span className="text-[11px] text-muted-foreground">처리 중…</span>}
      {msg && <span className={msg.ok ? "text-[11px] text-muted-foreground" : "text-[11px] text-destructive"}>{msg.text}</span>}
    </span>
  );
}

export function AckButton({ alertKey }: { alertKey: string }) {
  return (
    <ActionButton run={() => ackAlertAction(alertKey)} variant="ghost">
      <Check /> 확인
    </ActionButton>
  );
}

export function AckAllButton() {
  return (
    <ActionButton run={ackAllAlertsAction} confirmText="열린 알림을 모두 확인 처리할까요? 상태가 바뀌기 전까지 다시 보내지 않습니다." done={(d) => `${d.changed}건 확인`}>
      <CheckCheck /> 모두 확인
    </ActionButton>
  );
}

export function RunCheckButton() {
  return (
    <ActionButton run={runAlertCheckAction} done={(d) => `감지 ${d.alerts}건${d.failed ? ` · 점검 실패 ${d.failed}개` : ""}`}>
      <RefreshCw /> 지금 점검
    </ActionButton>
  );
}
