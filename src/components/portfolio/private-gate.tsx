import { redirect } from "next/navigation";
import { AlertTriangle, LogOut } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { logoutAction } from "@/app/login/actions";
import { getAccess } from "@/lib/portfolio-session";

/**
 * Wraps a private page's dynamic content. Must sit inside <Suspense> (it reads
 * cookies). Redirects to /login when APP_PASSWORD is set and there is no valid
 * session; shows a setup notice when the database is not configured.
 */
export async function PrivateGate({ path, children }: { path: string; children: React.ReactNode }) {
  const access = await getAccess();
  if (!access.ok) {
    if (access.reason === "unauthorized") redirect(`/login?next=${encodeURIComponent(path)}`);
    return <SetupNotice reason={access.reason} message={access.message} />;
  }
  return (
    <>
      {children}
      {access.authEnabled && (
        <form action={logoutAction} className="flex justify-end pt-2">
          <Button type="submit" variant="ghost" size="sm" className="text-muted-foreground">
            <LogOut /> 로그아웃
          </Button>
        </form>
      )}
    </>
  );
}

function SetupNotice({ reason, message }: { reason: "auth-misconfigured" | "db-not-configured"; message: string }) {
  return (
    <Alert variant="destructive">
      <AlertTriangle />
      <AlertTitle>{reason === "db-not-configured" ? "데이터베이스 설정이 필요합니다" : "인증 설정이 필요합니다"}</AlertTitle>
      <AlertDescription className="space-y-2">
        <p>{message}</p>
        {reason === "db-not-configured" ? (
          <ul className="list-disc space-y-1 pl-4 text-xs">
            <li>
              Vercel 프로젝트 → Storage에서 Neon(Postgres) 데이터베이스를 만들어 프로젝트에 연결하면 <code>DATABASE_URL</code>이 자동으로
              추가됩니다. 다른 Postgres(Supabase 등)는 환경변수 <code>DATABASE_URL</code>에 접속 문자열을 넣으세요.
            </li>
            <li>환경변수를 추가한 뒤 다시 배포(Redeploy)해야 적용됩니다. 표는 처음 접속할 때 자동으로 만들어집니다.</li>
          </ul>
        ) : (
          <p className="text-xs">
            환경변수 <code>AUTH_SECRET</code>(임의의 긴 문자열)을 추가하거나, 로그인 없이 쓰려면 <code>APP_PASSWORD</code>를 지우세요.
          </p>
        )}
      </AlertDescription>
    </Alert>
  );
}
