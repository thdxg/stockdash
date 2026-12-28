import { Suspense } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { PrivateGate } from "@/components/portfolio/private-gate";
import { getSettings, hasSettings } from "@/lib/portfolio-store";
import { dbStatus } from "@/lib/db/client";
import { authMode } from "@/lib/auth";
import { SettingsForm } from "./settings-form";
import { BackupForm } from "./backup-form";
import { RecordsForm } from "./records-form";
import { RECORD_TABLES } from "@/lib/records-backup";
import { JobButtons } from "./job-buttons";
import { latestCronRuns } from "@/lib/cron-log";
import Link from "next/link";
import { FUNNEL_LABEL, defaultFunnelParams, fmtValue } from "@/lib/funnel";

export const metadata = { title: "설정 · StockDash" };

// Also the limit of the "지금 실행" server action (a price run works for up to 45 s).
export const maxDuration = 60;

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
  const [settings, saved, runs] = await Promise.all([getSettings(), hasSettings(), latestCronRuns().catch(() => [])]);
  const db = dbStatus();
  const auth = authMode();
  return (
    <div className="space-y-4">
      <SettingsForm settings={settings} saved={saved} />
      <Card>
        <CardHeader>
          <CardTitle>선정 퍼널 컷오프 (시장별)</CardTitle>
          <CardDescription>
            거래대금 하한(제7·14장) 등 스크리너 퍼널의 컷오프를 시장별로 저장합니다. 값은 <Link href="/screener" className="underline">스크리너</Link>의 퍼널
            카드에서 바꾸고 &lsquo;설정에 저장&rsquo;을 누르세요. 저장하지 않은 항목은 가정값을 씁니다. 판정·기록·시장 폭에는 쓰이지 않습니다.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 text-sm sm:grid-cols-2">
          {(["kr", "us"] as const).map((m) => {
            const o = settings.funnel[m];
            const d = defaultFunnelParams(m);
            const keys = Object.keys(o) as (keyof typeof o)[];
            return (
              <div key={m} className="space-y-1">
                <p className="font-medium">{m === "kr" ? "한국" : "미국"}</p>
                {keys.length === 0 ? (
                  <p className="text-xs text-muted-foreground">저장값 없음 (가정값 사용: 거래대금 20일 중앙값 ≥ {fmtValue(d.minTradingValue, m)})</p>
                ) : (
                  <ul className="space-y-0.5 text-xs">
                    {keys.map((k) => (
                      <li key={k}>
                        {FUNNEL_LABEL[k]}: <b>{k === "minTradingValue" ? fmtValue(o[k] as number, m) : String(o[k])}</b>{" "}
                        <span className="text-muted-foreground">(가정값 {k === "minTradingValue" ? fmtValue(d.minTradingValue, m) : String(d[k])})</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>데이터 작업 지금 실행</CardTitle>
          <CardDescription>
            예약 작업을 기다리지 않고 바로 실행합니다. 최대 1분쯤 걸리니 끝날 때까지 이 화면을 열어 두세요. 끝난 뒤 화면 위의 &lsquo;새로고침&rsquo;을
            누르면 분석에 반영됩니다.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <JobButtons runs={runs.filter((r) => r.job === "universe" || r.job === "prices")} />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>백업 (JSON)</CardTitle>
          <CardDescription>모든 개인 데이터를 한 파일로 내보내거나 되돌립니다.</CardDescription>
        </CardHeader>
        <CardContent>
          <BackupForm />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>기록 백업 (판정·강한종목·게이트)</CardTitle>
          <CardDescription>매일 자동으로 쌓인 기록입니다. 위의 개인 데이터 백업에는 들어 있지 않으므로 다른 사이트로 옮길 때는 두 파일이 모두 필요합니다.</CardDescription>
        </CardHeader>
        <CardContent>
          <RecordsForm labels={Object.fromEntries(Object.entries(RECORD_TABLES).map(([t, v]) => [t, v.label]))} />
        </CardContent>
      </Card>
      <p className="text-xs text-muted-foreground">
        저장소: {db.ok ? (db.kind === "postgres" ? "Postgres (DATABASE_URL)" : "로컬 PGlite (.data/pglite, 개발용)") : "미설정"} · 로그인:{" "}
        {auth.mode === "on" ? "사용 (APP_PASSWORD)" : auth.mode === "off" ? "사용 안 함 — URL을 아는 누구나 접근 가능" : "설정 오류"}
      </p>
    </div>
  );
}
