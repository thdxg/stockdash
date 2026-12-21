"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, RefreshCw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cleanupMockAction, requestSyncAction } from "@/app/broker-actions";

function RunButton({ confirmText, run, children, variant = "outline" }: { confirmText?: string; run: () => Promise<{ ok: boolean; error?: string }>; children: React.ReactNode; variant?: "outline" | "destructive" }) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const router = useRouter();
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Button
        variant={variant}
        size="sm"
        disabled={pending}
        onClick={() => {
          if (confirmText && !confirm(confirmText)) return;
          start(async () => {
            const r = await run();
            setMsg(r.ok ? { ok: true, text: "완료" } : { ok: false, text: r.error ?? "실패" });
            router.refresh();
          });
        }}
      >
        {children}
      </Button>
      {msg && <span className={msg.ok ? "text-xs text-muted-foreground" : "text-xs text-destructive"}>{msg.text}</span>}
    </span>
  );
}

export function RequestSyncButton() {
  return (
    <RunButton run={requestSyncAction}>
      <RefreshCw /> 지금 동기화 요청
    </RunButton>
  );
}

export function CleanupMockButton({ positions, trades }: { positions: number; trades: number }) {
  return (
    <RunButton
      variant="destructive"
      confirmText={`모의 동기화로 생긴 포지션 ${positions}개와 일지 ${trades}건을 지우고, 체결됨이 된 계획서를 실행 대기로, 일반-시스템 원화 잔고를 모의 전 값으로 되돌립니다. 계속할까요?`}
      run={cleanupMockAction}
    >
      <Trash2 /> 모의 데이터 정리
    </RunButton>
  );
}

export function CopyButton({ text, label = "복사" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <Button
      variant="outline"
      size="xs"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        } catch {
          window.prompt("복사하세요", text);
        }
      }}
    >
      {done ? <Check /> : <Copy />} {done ? "복사됨" : label}
    </Button>
  );
}
