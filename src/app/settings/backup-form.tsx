"use client";

import { useActionState } from "react";
import { Download, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ResultMessage } from "@/components/portfolio/form-bits";
import { importBackupAction } from "@/app/portfolio-actions";

export function BackupForm() {
  const [state, action, pending] = useActionState(importBackupAction, null);
  return (
    <div className="space-y-4">
      <Button asChild variant="outline">
        {/* Route handler: downloads every table as one JSON file. */}
        <a href="/settings/export" download>
          <Download /> JSON으로 내보내기
        </a>
      </Button>
      <form action={action} className="space-y-3 rounded-lg border p-3">
        <p className="text-sm font-medium">백업 가져오기</p>
        <Input type="file" name="file" accept="application/json,.json" />
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          <input type="checkbox" name="confirm" className="size-4 accent-primary" />
          현재 저장된 설정·계획·포지션·일지·관심 종목을 모두 이 파일의 내용으로 대체합니다.
        </label>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" variant="secondary" disabled={pending}>
            <Upload /> {pending ? "가져오는 중…" : "가져오기"}
          </Button>
          <ResultMessage state={state} okText={state?.ok ? `가져왔습니다: ${state.data.counts}` : undefined} />
        </div>
      </form>
    </div>
  );
}
