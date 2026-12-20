import { Suspense } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { PrivateGate } from "@/components/portfolio/private-gate";
import { getSettings, hasSettings } from "@/lib/portfolio-store";
import { dbStatus } from "@/lib/db/client";
import { authMode } from "@/lib/auth";
import { SettingsForm } from "./settings-form";
import { BackupForm } from "./backup-form";

export const metadata = { title: "설정 · StockDash" };

export default function SettingsPage() {
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        계좌 규모·위험 한도·거래 비용은 포지션 계산기, 매매계획, 포트폴리오 위험, 매매일지 통계에 공통으로 쓰입니다.
      </p>
      <Suspense fallback={<Skeleton className="h-[600px] w-full" />}>
        <PrivateGate path="/settings">
          <SettingsContent />
        </PrivateGate>
      </Suspense>
    </div>
  );
}

async function SettingsContent() {
  const [settings, saved] = await Promise.all([getSettings(), hasSettings()]);
  const db = dbStatus();
  const auth = authMode();
  return (
    <div className="space-y-4">
      <SettingsForm settings={settings} saved={saved} />
      <Card>
        <CardHeader>
          <CardTitle>백업 (JSON)</CardTitle>
          <CardDescription>모든 개인 데이터를 한 파일로 내보내거나 되돌립니다.</CardDescription>
        </CardHeader>
        <CardContent>
          <BackupForm />
        </CardContent>
      </Card>
      <p className="text-xs text-muted-foreground">
        저장소: {db.ok ? (db.kind === "postgres" ? "Postgres (DATABASE_URL)" : "로컬 PGlite (.data/pglite, 개발용)") : "미설정"} · 로그인:{" "}
        {auth.mode === "on" ? "사용 (APP_PASSWORD)" : auth.mode === "off" ? "사용 안 함 — URL을 아는 누구나 접근 가능" : "설정 오류"}
      </p>
    </div>
  );
}
