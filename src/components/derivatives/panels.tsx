import { CalendarClock, CircleHelp, Eye, Lightbulb } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Delta } from "@/components/dashboard/delta";
import { cn } from "@/lib/utils";
import {
  DAY_CHANGE_KO,
  KOSPI200_FUTURES_MULTIPLIER,
  daysBetween,
  type DerivativesSnapshot,
  type FlowRow,
  type InvestorFlow,
} from "@/lib/derivatives";

const signed = (n: number | null | undefined) =>
  n == null ? "—" : `${n > 0 ? "+" : ""}${Math.round(n).toLocaleString("ko-KR")}`;

function Signed({ value, unit, className }: { value: number | null | undefined; unit?: string; className?: string }) {
  if (value == null) return <span className={cn("text-muted-foreground", className)}>미확인</span>;
  return (
    <span
      className={cn(
        "tabular-nums",
        value > 0 ? "text-up" : value < 0 ? "text-down" : "text-muted-foreground",
        className,
      )}
    >
      {signed(value)}
      {unit && <span className="ml-0.5 text-xs text-muted-foreground">{unit}</span>}
    </span>
  );
}

function streakText(f: InvestorFlow) {
  if (f.streak.sign === 0) return "—";
  return `${f.streak.days}일 연속 ${f.streak.sign > 0 ? "순매수" : "순매도"}`;
}

/** The book's three axes for a flow window: days, size, concentration. */
function WindowLine({ f, i, unit }: { f: InvestorFlow; i: number; unit: string }) {
  const s = f.stats[i];
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
      <span className="text-muted-foreground">{s.window}일</span>
      <Signed value={s.sum} unit={unit} className="font-medium" />
      <span className="text-xs text-muted-foreground tabular-nums">
        순매수 {s.buyDays}·순매도 {s.sellDays}
        {s.observed < s.window && ` (자료 ${s.observed}/${s.window}일)`}
      </span>
      {s.maxDay && (
        <span className="w-full text-xs text-muted-foreground tabular-nums">
          최대 하루 {signed(s.maxDay.value)} ({s.maxDay.date.slice(5)})
          {s.maxShare != null && ` · 누적의 ${Math.round(s.maxShare * 100)}%`}
        </span>
      )}
    </div>
  );
}

/** Foreign spot and futures side by side: the focus of this page. */
export function ForeignFlowCards({ snap }: { snap: DerivativesSnapshot }) {
  const fut = snap.futFlows.find((f) => f.key === "foreign");
  const spot = snap.spotFlows.find((f) => f.key === "foreign");
  const price = snap.futures?.price ?? null;
  const items = [
    {
      title: "외국인 · 코스피200 선물",
      desc: "단위 계약 (원자료 단위 표기 없음, 규모로 판단한 가정)",
      f: fut,
      unit: "계약",
      notional:
        fut?.latest != null && price != null ? fut.latest * price * KOSPI200_FUTURES_MULTIPLIER : null,
    },
    {
      title: "외국인 · 코스피 현물",
      desc: "단위 억원 · 코스피 시장 전체 (코스피200과 모집단이 다름)",
      f: spot,
      unit: "억원",
      notional: null,
    },
  ];
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {items.map(({ title, desc, f, unit, notional }) => (
        <Card key={title}>
          <CardHeader>
            <CardDescription>{title}</CardDescription>
            <CardTitle className="flex items-baseline gap-2 text-2xl">
              <Signed value={f?.latest} unit={unit} />
              {snap.provisional && <Badge variant="outline">장중 잠정</Badge>}
            </CardTitle>
            <p className="text-xs text-muted-foreground">{desc}</p>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            {f ? (
              <>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div>
                    <div className="text-muted-foreground">연속</div>
                    <div className="font-medium">{streakText(f)}</div>
                  </div>
                  <div>
                    <div className="text-muted-foreground">전일 대비</div>
                    <div className="font-medium">{f.change ? DAY_CHANGE_KO[f.change] : "—"}</div>
                  </div>
                </div>
                {notional != null && (
                  <p className="text-xs text-muted-foreground tabular-nums">
                    명목 추정 약 {(Math.abs(notional) / 1e12).toFixed(2)}조원 (선물가 × 25만원 × 계약 수)
                  </p>
                )}
                <div className="space-y-2 border-t pt-3">
                  <WindowLine f={f} i={0} unit={unit} />
                  <WindowLine f={f} i={1} unit={unit} />
                </div>
              </>
            ) : (
              <p className="text-muted-foreground">데이터를 불러오지 못했습니다.</p>
            )}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

/** All investor types for one market. Investor and program numbers are never summed. */
export function InvestorTable({ title, flows, unit }: { title: string; flows: InvestorFlow[]; unit: string }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{title}</CardTitle>
        <CardDescription>단위 {unit} · 5일·20일 창은 고정 (기간을 바꿔가며 고르지 않음)</CardDescription>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>투자자</TableHead>
              <TableHead className="text-right">당일</TableHead>
              <TableHead className="text-right">5일 누적</TableHead>
              <TableHead className="text-right">20일 누적</TableHead>
              <TableHead className="hidden text-right sm:table-cell">연속</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {flows.map((f) => (
              <TableRow key={f.key} className={f.key === "foreign" ? "font-medium" : undefined}>
                <TableCell>{f.label}</TableCell>
                <TableCell className="text-right">
                  <Signed value={f.latest} />
                </TableCell>
                <TableCell className="text-right">
                  <Signed value={f.stats[0].sum} />
                </TableCell>
                <TableCell className="text-right">
                  <Signed value={f.stats[1].sum} />
                </TableCell>
                <TableCell className="hidden text-right text-xs text-muted-foreground sm:table-cell">
                  {streakText(f)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <p className="mt-2 text-xs text-muted-foreground">
          기관계는 금융투자·연기금·투신 등의 합계라 하위 집단끼리 엇갈릴 수 있습니다. 기타법인은 표시하지 않아 합계가 0이 되지 않습니다.
        </p>
      </CardContent>
    </Card>
  );
}

/** Day-by-day: index move, foreign spot vs futures, and whether they agree. */
export function RecentTable({ rows }: { rows: FlowRow[] }) {
  const recent = rows.slice(-10).reverse();
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>날짜</TableHead>
          <TableHead className="text-right">K200</TableHead>
          <TableHead className="text-right">
            외국인 선물<span className="block text-[10px] font-normal text-muted-foreground">계약</span>
          </TableHead>
          <TableHead className="text-right">
            외국인 현물<span className="block text-[10px] font-normal text-muted-foreground">억원</span>
          </TableHead>
          <TableHead className="hidden text-right sm:table-cell">선물−현물 종가 차이</TableHead>
          <TableHead className="hidden md:table-cell">현물·선물 방향</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {recent.map((r) => {
          const both = r.spotForeign != null && r.futForeign != null && r.spotForeign !== 0 && r.futForeign !== 0;
          const same = both && Math.sign(r.spotForeign!) === Math.sign(r.futForeign!);
          return (
            <TableRow key={r.date}>
              <TableCell className="tabular-nums">
                {r.date.slice(5)}
                {r.roll && (
                  <Badge variant="outline" className="ml-1 px-1 text-[10px]">
                    월물 교체
                  </Badge>
                )}
              </TableCell>
              <TableCell className="text-right">
                <Delta value={r.k200Chg} digits={2} />
              </TableCell>
              <TableCell className="text-right">
                <Signed value={r.futForeign} />
              </TableCell>
              <TableCell className="text-right">
                <Signed value={r.spotForeign} />
              </TableCell>
              <TableCell className="hidden text-right tabular-nums sm:table-cell">
                {r.closeDiff != null ? `${r.closeDiff >= 0 ? "+" : ""}${r.closeDiff.toFixed(2)}` : "—"}
              </TableCell>
              <TableCell className="hidden text-xs md:table-cell">
                {both ? (
                  same ? (
                    <span>같은 방향</span>
                  ) : (
                    <span className="text-muted-foreground">엇갈림</span>
                  )
                ) : (
                  <span className="text-muted-foreground">—</span>
                )}
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

/** Observation / hypothesis / unknown, kept apart as the book asks. */
export function ReadingCard({ snap }: { snap: DerivativesSnapshot }) {
  const { observations, hypotheses, unknowns } = snap.reading;
  const blocks = [
    { icon: Eye, title: "관찰된 사실", items: observations, muted: false },
    { icon: Lightbulb, title: "가능한 설명 (가설, 검증 안 됨)", items: hypotheses, muted: false },
    { icon: CircleHelp, title: "무엇을 모르는가", items: unknowns, muted: true },
  ];
  return (
    <Card>
      <CardHeader>
        <CardDescription>파생·수급 확인서</CardDescription>
        <CardTitle className="text-base">외국인 동향 읽기: 사실, 가설, 모르는 것</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        {blocks.map(({ icon: Icon, title, items, muted }) =>
          items.length ? (
            <div key={title} className="space-y-1.5">
              <h3 className="flex items-center gap-1.5 font-medium">
                <Icon className="size-4 text-muted-foreground" aria-hidden />
                {title}
              </h3>
              <ul className={cn("list-disc space-y-1 pl-5", muted && "text-muted-foreground")}>
                {items.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            </div>
          ) : null,
        )}
        <p className="border-t pt-3 text-xs text-muted-foreground">
          파생·수급 정보는 지수의 가격 구조를 확인하는 보조 자료입니다. 매수·매도 신호가 아니며 종목 점수, 이동평균 위치 유형, 손절가와
          포지션 크기를 바꾸지 않습니다. 외국인 선물 순매수가 커졌다고 위험 예산을 늘리지 않습니다.
        </p>
      </CardContent>
    </Card>
  );
}

export function SpotFuturesCard({ snap }: { snap: DerivativesSnapshot }) {
  const { futures, k200, closeDiff } = snap;
  const pos = k200?.position;
  const line = (label: string, v: number | null | undefined, above: boolean | null | undefined) => (
    <div className="flex justify-between gap-2">
      <span className="text-muted-foreground">{label}</span>
      <span className="tabular-nums">
        {v != null ? v.toFixed(2) : "—"}
        {above != null && <span className="ml-1 text-xs text-muted-foreground">{above ? "위" : "아래"}</span>}
      </span>
    </div>
  );
  return (
    <Card>
      <CardHeader>
        <CardDescription>① 현물지수 먼저, ② 선물은 그다음</CardDescription>
        <CardTitle className="text-base">코스피200 현물과 선물</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <div className="space-y-1.5">
          <div className="flex items-baseline justify-between">
            <span className="font-medium">코스피200 (현물)</span>
            <span className="flex items-baseline gap-2 tabular-nums">
              {k200 ? k200.close.toFixed(2) : "—"}
              <Delta value={k200?.change1d ?? null} digits={2} />
            </span>
          </div>
          {pos && (
            <>
              <Badge variant="secondary" className="whitespace-normal text-left">
                {pos.label}
              </Badge>
              {line("20일선", pos.sma20, pos.above20)}
              {line("60일선", pos.sma60, pos.above60)}
              {line("200일선", pos.sma200, pos.above200)}
              <p className="text-xs text-muted-foreground">
                종가 기준 단순이동평균, 종가 = 이평이면 위. 위치 유형은 관찰 분류이며 수급·파생 자료로 바꾸지 않습니다.
              </p>
            </>
          )}
        </div>
        <div className="space-y-1.5 border-t pt-3">
          <div className="flex items-baseline justify-between">
            <span className="font-medium">
              코스피200 선물 {futures ? `${futures.contract.slice(2, 4)}년 ${Number(futures.contract.slice(5))}월물` : ""}
            </span>
            <span className="flex items-baseline gap-2 tabular-nums">
              {futures ? futures.price.toFixed(2) : "—"}
              {futures && <Delta value={futures.price / futures.prevClose - 1} digits={2} />}
            </span>
          </div>
          {futures && (
            <>
              <div className="flex justify-between">
                <span className="text-muted-foreground">만기 (최종거래일)</span>
                <span className="tabular-nums">
                  {futures.expiry} · D-{futures.daysToExpiry}
                </span>
              </div>
              {futures.expiryMonth && futures.expiryMonth !== futures.contract && (
                <p className="text-xs text-muted-foreground">
                  제공처 표시 월물: {futures.expiryMonth} (계산된 근월물과 다름, 제공처 기준을 확인하세요)
                </p>
              )}
              <div className="flex justify-between">
                <span className="text-muted-foreground">거래량</span>
                <span className="tabular-nums">
                  {futures.volume != null ? `${futures.volume.toLocaleString("ko-KR")}계약` : "—"}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">1계약 명목</span>
                <span className="tabular-nums">
                  약 {((futures.price * KOSPI200_FUTURES_MULTIPLIER) / 1e8).toFixed(2)}억원
                </span>
              </div>
            </>
          )}
          {closeDiff && (
            <div className="flex justify-between">
              <span className="text-muted-foreground">선물−현물 종가 차이</span>
              <span className="tabular-nums">
                {closeDiff.today >= 0 ? "+" : ""}
                {closeDiff.today.toFixed(2)}p
                {closeDiff.change != null && (
                  <span className="ml-1 text-xs text-muted-foreground">
                    (전일 {closeDiff.change >= 0 ? "+" : ""}
                    {closeDiff.change.toFixed(2)})
                  </span>
                )}
                {closeDiff.roll && <span className="ml-1 text-xs text-muted-foreground">(월물 교체일)</span>}
              </span>
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            종가 차이는 동시각 베이시스가 아닙니다(현물 15:30, 선물 15:45 마감). 이론가가 없어 고평가·저평가를 판단하지 않습니다.
            선물 시세는 20분 지연됩니다.
          </p>
        </div>
      </CardContent>
    </Card>
  );
}

export function ProgramBreadthCard({ snap }: { snap: DerivativesSnapshot }) {
  const { program, breadth } = snap.extras;
  return (
    <Card>
      <CardHeader>
        <CardDescription>다른 종류의 정보 (중복 합산 금지)</CardDescription>
        <CardTitle className="text-base">프로그램 매매 · 코스피 등락 종목</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <div className="space-y-1.5">
          <div className="flex justify-between">
            <span className="text-muted-foreground">기준일</span>
            <span className="tabular-nums">{program?.date ?? "—"}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted-foreground">차익 순매수</span>
            <Signed value={program?.arbitrage} unit="억원" />
          </div>
          <div className="flex justify-between">
            <span className="text-muted-foreground">비차익 순매수</span>
            <Signed value={program?.nonArbitrage} unit="억원" />
          </div>
          <div className="flex justify-between">
            <span className="text-muted-foreground">합계</span>
            <Signed value={program?.total} unit="억원" />
          </div>
          <p className="text-xs text-muted-foreground">
            프로그램은 “누가”가 아니라 바스켓 거래 방식의 분류입니다. 외국인 순매수와 더하면 중복 집계가 됩니다. 비차익 순매수는 지수
            추종·리밸런싱 자금일 수 있어 장기 낙관을 뜻하지 않습니다. 제공처가 당일 값만 줘서 이력은 없습니다.
          </p>
        </div>
        {breadth && (
          <div className="space-y-1.5 border-t pt-3">
            <div className="flex justify-between">
              <span className="text-muted-foreground">상승 / 하락 / 보합</span>
              <span className="tabular-nums">
                <span className="text-up">{breadth.rise}</span> / <span className="text-down">{breadth.fall}</span> /{" "}
                {breadth.steady}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">상한가 / 하한가</span>
              <span className="tabular-nums">
                {breadth.upper} / {breadth.lower}
              </span>
            </div>
            <p className="text-xs text-muted-foreground">
              지수는 시가총액 가중이라 대형주 몇 개가 움직일 수 있습니다. 지수 방향과 등락 종목 수가 엇갈리면 폭넓은 움직임이 아닐 수
              있습니다.
            </p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function ExpiryCard({ snap }: { snap: DerivativesSnapshot }) {
  const today = snap.today;
  const events = snap.expiries.filter((e) => e.kind !== "weeklyMon" && e.kind !== "weeklyThu").slice(0, 2);
  const weeklies = snap.expiries.filter((e) => e.kind === "weeklyMon" || e.kind === "weeklyThu").slice(0, 4);
  const list = [...events, ...weeklies].sort((a, b) => a.date.localeCompare(b.date));
  return (
    <Card>
      <CardHeader>
        <CardDescription>향후 31일 예정 만기 (음력 명절·임시 휴장 미반영)</CardDescription>
        <CardTitle className="flex items-center gap-2 text-base">
          <CalendarClock className="size-4" aria-hidden />
          선물·옵션 만기 캘린더
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <ul className="space-y-1.5">
          {list.map((e) => (
            <li key={`${e.date}-${e.kind}`} className="flex items-baseline justify-between gap-2">
              <span className={cn(e.kind === "quarterly" || e.kind === "monthly" ? "font-medium" : "text-muted-foreground")}>
                {e.label}
              </span>
              <span className="shrink-0 tabular-nums">
                {e.date.slice(5)} <span className="text-xs text-muted-foreground">D-{daysBetween(today, e.date)}</span>
              </span>
            </li>
          ))}
        </ul>
        <p className="text-xs text-muted-foreground">
          만기일은 방향 신호가 아니라 체결·유동성 위험이 커질 수 있는 날입니다. 동시만기에는 롤오버·바스켓 조정·베이시스 수렴이 겹칠 수
          있어 동시호가 체결가가 계획과 달라질 수 있습니다. 월물은 둘째 주 목요일, 위클리는 매주 월·목 기준이며 양력 고정 휴장일은 직전 거래일로 당겼습니다. 음력 명절·임시
          휴장은 거래소 공지를 확인하세요.
        </p>
      </CardContent>
    </Card>
  );
}
