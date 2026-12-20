import { Suspense } from "react";
import { redirect } from "next/navigation";
import { Lock } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { authMode, safeNext } from "@/lib/auth";
import { isLoggedIn } from "@/lib/portfolio-session";
import { LoginForm } from "./login-form";

export const metadata = { title: "로그인 · StockDash" };

export default function LoginPage({ searchParams }: PageProps<"/login">) {
  return (
    <div className="mx-auto max-w-sm py-8">
      <Suspense fallback={<Skeleton className="h-56 w-full" />}>
        <Login searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Login({ searchParams }: { searchParams: PageProps<"/login">["searchParams"] }) {
  const sp = await searchParams;
  const next = safeNext(Array.isArray(sp.next) ? sp.next[0] : sp.next);
  const m = authMode();
  // Auth disabled (no APP_PASSWORD): nothing to log in to.
  if (m.mode === "off" || (await isLoggedIn())) redirect(next);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Lock className="size-4" /> 운영 페이지 로그인
        </CardTitle>
        <CardDescription>포트폴리오·매매계획·매매일지·설정은 소유자 전용입니다.</CardDescription>
      </CardHeader>
      <CardContent>
        {m.mode === "misconfigured" ? (
          <p className="text-sm text-destructive">{m.message}</p>
        ) : (
          <LoginForm next={next} />
        )}
      </CardContent>
    </Card>
  );
}
