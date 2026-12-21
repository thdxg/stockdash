import { Suspense } from "react";
import Link from "next/link";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Section } from "@/components/dashboard/states";
import { PrivateGate } from "@/components/portfolio/private-gate";
import { ALERTS_ASSUMPTIONS_VERSION, CATEGORY_KO, SEVERITY_KO, type AlertCategory } from "@/lib/alerts/rules";
import { type StoredAlert, getFeedState, listAlertHistory, listOpenAlerts } from "@/lib/alerts/state";
import { getDb } from "@/lib/db/client";
import { AckAllButton, AckButton, RunCheckButton } from "./alert-buttons";

export const metadata = { title: "알림 · StockDash" };

export default function AlertsPage() {
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        푸시 알림의 상태입니다. 예약 작업이 <code>/api/alerts</code>를 읽어 Claude 앱 푸시로 보내고, 보낸 알림은 상태가 바뀌기 전까지 다시 보내지 않습니다. 확인 처리한
        알림도 다시 보내지 않습니다. 중요도와 임계값은 가정값({ALERTS_ASSUMPTIONS_VERSION})입니다.
      </p>
      <Suspense fallback={<Skeleton className="h-[600px] w-full" />}>
        <PrivateGate path="/alerts">
          <Alerts />
        </PrivateGate>
      </Suspense>
    </div>
  );
}

const SEV_CLASS: Record<StoredAlert["severity"], string> = {
  urgent: "border-red-500/50 bg-red-500/10 text-red-700 dark:text-red-400",
  warning: "border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-400",
  info: "border-border bg-muted text-muted-foreground",
};

function Sev({ s }: { s: StoredAlert["severity"] }) {
  return (
    <Badge variant="outline" className={cn("shrink-0", SEV_CLASS[s])}>
      {SEVERITY_KO[s]}
    </Badge>
  );
}

const fmt = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }) : "—";

function ago(iso: string | null, now: number) {
  if (!iso) return "기록 없음";
  const m = Math.round((now - new Date(iso).getTime()) / 60_000);
  if (m < 1) return "방금";
  if (m < 60) return `${m}분 전`;
  if (m < 48 * 60) return `${Math.round(m / 60)}시간 전`;
  return `${Math.round(m / 1440)}일 전`;
}

async function Alerts() {
  const db = await getDb();
  const [open, history, feed] = await Promise.all([listOpenAlerts(db), listAlertHistory(db, 60), getFeedState(db)]);
  const now = new Date(feed.now).getTime();
  const lastCheck = open.reduce<string | null>((m, a) => (!m || a.lastSeenAt > m ? a.lastSeenAt : m), null);
  const unacked = open.filter((a) => a.ackedAt == null);
  const feedStale = !feed.lastReadAt || now - new Date(feed.lastReadAt).getTime() > 26 * 3_600_000;
  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-3">
        <Card>
          <CardContent className="space-y-1 py-3">
            <p className="text-xs text-muted-foreground">예약 작업이 마지막으로 읽은 시각</p>
            <p className={cn("text-lg font-semibold tabular-nums", feedStale && "text-amber-600 dark:text-amber-400")}>{fmt(feed.lastReadAt)}</p>
            <p className="text-[11px] text-muted-foreground">
              {ago(feed.lastReadAt, now)}
              {feedStale && " · 하루 넘게 읽지 않음: 예약 작업과 ALERTS_TOKEN을 확인하세요"}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="space-y-1 py-3">
            <p className="text-xs text-muted-foreground">마지막 전송 처리 (mark=sent)</p>
            <p className="text-lg font-semibold tabular-nums">{fmt(feed.lastMarkAt)}</p>
            <p className="text-[11px] text-muted-foreground">{feed.lastMarkAt ? `${feed.lastMarkCount}건 전송 처리` : "전송 처리 기록 없음"}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="space-y-1 py-3">
            <p className="text-xs text-muted-foreground">마지막 점검 (감지)</p>
            <p className="text-lg font-semibold tabular-nums">{fmt(lastCheck)}</p>
            <div className="pt-1">
              <RunCheckButton />
            </div>
          </CardContent>
        </Card>
      </div>

      <Section title={`현재 알림 ${open.length}건`} description="마지막 점검 때 감지된 알림, 중요도순. 확인 처리는 /api/alerts?mark=ack 와 같습니다: 상태(중요도·조건)가 바뀌기 전까지 다시 보내지 않습니다.">
        {open.length === 0 ? (
          <Card>
            <CardContent className="py-6 text-center text-sm text-muted-foreground">열린 알림이 없습니다.</CardContent>
          </Card>
        ) : (
          <div className="space-y-2">
            {unacked.length > 1 && (
              <div className="flex justify-end">
                <AckAllButton />
              </div>
            )}
            {open.map((a) => (
              <Card key={a.key} className={cn(a.ackedAt && "opacity-60")}>
                <CardContent className="space-y-1.5 py-3">
                  <div className="flex flex-wrap items-start gap-2">
                    <Sev s={a.severity} />
                    <span className="min-w-0 flex-1 text-sm font-medium">{a.title}</span>
                    {a.ackedAt ? <Badge variant="secondary">확인됨</Badge> : <AckButton alertKey={a.key} />}
                  </div>
                  {a.details.length > 0 && (
                    <ul className="list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">
                      {a.details.map((d, i) => (
                        <li key={i}>{d}</li>
                      ))}
                    </ul>
                  )}
                  <p className="text-[11px] text-muted-foreground">
                    {CATEGORY_KO[a.category as AlertCategory] ?? a.category} · 처음 감지 {fmt(a.firstSeenAt)} · 마지막 감지 {fmt(a.lastSeenAt)} · 전송 {fmt(a.sentAt)}
                    {a.ackedAt && ` · 확인 ${fmt(a.ackedAt)}`}
                    {a.symbol && (
                      <>
                        {" · "}
                        <Link href={`/stock/${encodeURIComponent(a.symbol)}`} className="underline">
                          종목 보기
                        </Link>
                      </>
                    )}
                    {a.version && ` · ${a.version}`}
                  </p>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </Section>

      <Section title="최근 이력" description="알림마다 감지·전송·확인·해소 시각. 해소 = 조건이 사라져 더 이상 감지되지 않음 (그 점검이 성공했을 때만).">
        <Card className="py-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-14">중요도</TableHead>
                <TableHead>알림</TableHead>
                <TableHead className="whitespace-nowrap">감지</TableHead>
                <TableHead className="whitespace-nowrap">전송</TableHead>
                <TableHead className="whitespace-nowrap">확인</TableHead>
                <TableHead className="whitespace-nowrap">해소</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {history.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="py-6 text-center text-muted-foreground">
                    아직 기록이 없습니다.
                  </TableCell>
                </TableRow>
              ) : (
                history.map((a) => (
                  <TableRow key={a.key}>
                    <TableCell>
                      <Sev s={a.severity} />
                    </TableCell>
                    <TableCell className="max-w-[28rem] text-xs whitespace-normal">{a.title}</TableCell>
                    <TableCell className="text-xs tabular-nums">{fmt(a.firstSeenAt)}</TableCell>
                    <TableCell className="text-xs tabular-nums">{fmt(a.sentAt)}</TableCell>
                    <TableCell className="text-xs tabular-nums">{fmt(a.ackedAt)}</TableCell>
                    <TableCell className="text-xs tabular-nums">{a.resolvedAt ? fmt(a.resolvedAt) : <span className="text-muted-foreground">열림</span>}</TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </Card>
      </Section>
    </div>
  );
}
