"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowDown, ArrowUp } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { DECISION_KO, type Decision } from "@/lib/analysis";
import type { ScreenerItem } from "@/lib/screener-item";
import { MA_SHORT, type MaPositionCode } from "@/lib/ma-position";
import { isKrxCode, primaryLabel, priceDigits, secondaryLabel } from "@/lib/markets";
import { fmtNum, fmtPct, fmtPrice } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Delta } from "./delta";
import { EventBadges } from "@/components/analysis/event-badges";
import { AssumptionTag, DecisionBadge, LeadershipBadge, PositionBadge, ProvisionalTag, ScoreMeter } from "./signal-badge";
import type { Leadership } from "@/lib/chart-facts";

type Key =
  | "symbol"
  | "price"
  | "change1d"
  | "change1m"
  | "change3m"
  | "position"
  | "typeDays"
  | "rs60"
  | "leadership"
  | "rsi"
  | "fromHigh"
  | "score"
  | "decision"
  | "events"
  | "sectorRs";

/** Something on the events layer worth seeing: an event in the window, the ch16 warning or a KRX risk tag. */
const eventWeight = (s: ScreenerItem) =>
  (s.events?.risk.some((r) => r.state === "yes" && r.id !== "preferred") ? 4 : 0) +
  (s.events?.near.length ? 2 : 0) +
  (s.volEventWarning ? 1 : 0);

const POSITION_ORDER: MaPositionCode[] = ["A", "B", "C", "D", "E", "watch", "ignore", "F", "na"];
const POSITION_KO: Record<MaPositionCode, string> = {
  A: "A유형",
  B: "B유형",
  C: "C유형",
  D: "D유형",
  E: "E유형",
  F: "F유형",
  watch: "관심종목으로 관찰",
  ignore: "관심 가질 필요 없음",
  na: "판정 불가",
};
/** "Recent" type change for the filter (가정값: a display window, not a rule). */
const RECENT_TURN_DAYS = 5;
const LEADERSHIP_RANK: Record<Leadership, number> = { sustained: 3, eventDriven: 2, none: 1, unknown: 0 };
const DECISION_ORDER: Record<Decision, number> = { review: 0, wait: 1, exclude: 2 };

const value = (s: ScreenerItem, k: Key, sectorRs: Record<string, number | null>): string | number | null => {
  switch (k) {
    case "symbol":
      return s.symbol;
    case "position":
      return -POSITION_ORDER.indexOf(s.position.code);
    case "typeDays":
      return s.position.code === "na" ? null : s.typeRun.days;
    case "rs60":
      return s.rs60;
    case "leadership":
      return LEADERSHIP_RANK[s.leadership.id];
    case "sectorRs":
      return sectorRs[s.symbol] ?? null;
    case "decision":
      return -DECISION_ORDER[s.decision.decision];
    case "events":
      return eventWeight(s);
    default:
      return s[k];
  }
};

const COLS: { key: Key; label: string; title?: string; align?: "right"; hide?: boolean; hideSm?: boolean }[] = [
  { key: "symbol", label: "종목" },
  { key: "price", label: "현재가", align: "right" },
  { key: "change1d", label: "1일", align: "right" },
  { key: "change1m", label: "20일", align: "right", hide: true },
  { key: "change3m", label: "60일", align: "right", hideSm: true },
  { key: "position", label: "위치", title: "저자의 A~F 위치 유형 (20·60·200일선, 종가 ≥ 이평 = 위)", hideSm: true },
  {
    key: "typeDays",
    label: "유형 지속",
    title: "현재 A~F 유형이 이어진 확정 거래일 수 (전환일 포함). '+'는 조회 범위(250거래일)보다 길다는 뜻. 지속일수는 관찰이며 매매 규칙이 아님",
    align: "right",
    hideSm: true,
  },
  { key: "rs60", label: "RS60 백분위", title: "유니버스 내 60거래일 수익률 백분위 (모집단 N은 셀 툴팁)", align: "right", hide: true },
  {
    key: "leadership",
    label: "주도성",
    title: "지속 주도 = 60·120(·252)거래일 초과수익 양(+) + A·B 위치 / 단기 이벤트성 = 5·20일만 강하거나 20일 상승의 대부분이 하루 (가정값, 순위 아님)",
    hide: true,
  },
  { key: "sectorRs", label: "업종 내 RS", title: "같은 업종(섹터 매핑, 없으면 원 업종) 안 60거래일 수익률 백분위", align: "right", hide: true },
  { key: "rsi", label: "RSI(14)", align: "right", hide: true },
  { key: "fromHigh", label: "52주 종가고점 대비", align: "right", hide: true },
  { key: "score", label: "점수*", title: "참고 점수 (가정값·미검증)" },
  {
    key: "events",
    label: "이벤트·위험",
    title: "±3거래일 이벤트, 고변동+이벤트 경고, KRX 위험군 태그. '공시 미확인'은 통과가 아님",
    hideSm: true,
  },
  { key: "decision", label: "판정" },
];

const DECISIONS: Decision[] = ["review", "wait", "exclude"];

export function Screener({
  stocks,
  sectors,
  passed,
  sectorRsPct = {},
}: {
  stocks: ScreenerItem[];
  sectors: { id: string; name: string }[];
  /** Selection-funnel survivors; when given, the table starts with these only. */
  passed?: string[];
  sectorRsPct?: Record<string, number | null>;
}) {
  const passSet = useMemo(() => (passed ? new Set(passed) : null), [passed]);
  const [onlyPassed, setOnlyPassed] = useState(!!passed);
  const [sector, setSector] = useState("all");
  const [decision, setDecision] = useState<Decision | "all">("all");
  const [position, setPosition] = useState<MaPositionCode | "all">("all");
  const [eventsOnly, setEventsOnly] = useState(false);
  const [recentTurn, setRecentTurn] = useState(false);
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<{ key: Key; dir: 1 | -1 }>({ key: "decision", dir: -1 });

  const rows = useMemo(() => {
    const query = q.trim().toLowerCase();
    return stocks
      .filter((s) => !onlyPassed || !passSet || passSet.has(s.symbol))
      .filter((s) => sector === "all" || s.sectorId === sector)
      .filter((s) => decision === "all" || s.decision.decision === decision)
      .filter((s) => position === "all" || s.position.code === position)
      .filter((s) => !eventsOnly || eventWeight(s) > 0 || s.events?.risk.some((r) => r.state === "yes"))
      .filter((s) => !recentTurn || (s.position.code !== "na" && !s.typeRun.capped && s.typeRun.days <= RECENT_TURN_DAYS))
      .filter((s) => !query || s.symbol.toLowerCase().includes(query) || s.name.toLowerCase().includes(query))
      .sort((a, b) => {
        const av = value(a, sort.key, sectorRsPct);
        const bv = value(b, sort.key, sectorRsPct);
        if (av == null) return 1;
        if (bv == null) return -1;
        const c = (av < bv ? -1 : av > bv ? 1 : 0) * sort.dir;
        return c || b.score - a.score;
      });
  }, [stocks, sector, decision, position, eventsOnly, recentTurn, q, sort, onlyPassed, passSet, sectorRsPct]);

  const selectCls =
    "h-8 rounded-md border border-input bg-transparent px-2 text-base outline-none sm:text-sm focus-visible:ring-2 focus-visible:ring-ring/50";

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          종목 스크리너 <AssumptionTag />
        </CardTitle>
        <CardDescription>
          분석한 전체 {stocks.length}개 종목{passSet ? ` 중 선정 퍼널 통과 ${passSet.size}개를 먼저 보여줍니다` : "입니다"}. 판정(매수 검토 / 관망 /
          배제)이 기본 정렬이고, 점수는 참고용입니다. 지표는 확정 종가 기준이며 장중 가격은 &lsquo;장중 잠정&rsquo;으로 표시됩니다.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="티커 또는 종목명으로 검색"
            aria-label="티커 또는 종목명으로 검색"
            className={cn(selectCls, "w-full sm:w-56")}
          />
          <select aria-label="섹터" value={sector} onChange={(e) => setSector(e.target.value)} className={selectCls}>
            <option value="all">전체 섹터</option>
            {sectors.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <select
            aria-label="판정"
            value={decision}
            onChange={(e) => setDecision(e.target.value as Decision | "all")}
            className={selectCls}
          >
            <option value="all">전체 판정</option>
            {DECISIONS.map((d) => (
              <option key={d} value={d}>
                {DECISION_KO[d]}
              </option>
            ))}
          </select>
          <select
            aria-label="위치 유형"
            value={position}
            onChange={(e) => setPosition(e.target.value as MaPositionCode | "all")}
            className={selectCls}
          >
            <option value="all">전체 위치 유형</option>
            {POSITION_ORDER.map((p) => (
              <option key={p} value={p}>
                {POSITION_KO[p]}
              </option>
            ))}
          </select>
          {passSet && (
            <label className="flex items-center gap-1.5 text-xs">
              <input type="checkbox" checked={onlyPassed} onChange={(e) => setOnlyPassed(e.target.checked)} />
              퍼널 통과만
            </label>
          )}
          <label className="flex items-center gap-1.5 text-xs">
            <input type="checkbox" checked={eventsOnly} onChange={(e) => setEventsOnly(e.target.checked)} />
            이벤트·위험군만
          </label>
          <label className="flex items-center gap-1.5 text-xs" title="현재 A~F 유형이 최근 몇 거래일 안에 바뀐 종목 (관찰용, 매매 신호 아님)">
            <input type="checkbox" checked={recentTurn} onChange={(e) => setRecentTurn(e.target.checked)} />
            최근 {RECENT_TURN_DAYS}일 내 유형 전환
          </label>
          <span className="ml-auto text-xs text-muted-foreground">{rows.length}개 표시</span>
        </div>
        <div className="max-h-[calc(100dvh-15rem)] min-h-[420px] overflow-auto rounded-md border">
          <Table>
            <TableHeader className="sticky top-0 z-10 bg-card">
              <TableRow>
                {COLS.map((c) => (
                  <TableHead key={c.key} title={c.title} className={cn(c.align === "right" && "text-right", c.hide && "hidden md:table-cell", c.hideSm && "hidden sm:table-cell")}>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="-mx-2 h-7 px-2"
                      onClick={() =>
                        setSort((s) => ({ key: c.key, dir: s.key === c.key ? ((-s.dir) as 1 | -1) : c.key === "symbol" ? 1 : -1 }))
                      }
                    >
                      {c.label}
                      {sort.key === c.key && (sort.dir === 1 ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />)}
                    </Button>
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((s) => (
                <TableRow key={s.symbol}>
                  <TableCell>
                    <Link href={`/stock/${encodeURIComponent(s.symbol)}`} className="hover:underline">
                      <div className={isKrxCode(s.symbol) ? "max-w-28 truncate font-medium sm:max-w-40" : "font-mono font-medium"}>{primaryLabel(s)}</div>
                      <div className="max-w-28 truncate text-xs text-muted-foreground sm:max-w-40">{secondaryLabel(s)}</div>
                    </Link>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {s.provisional && <ProvisionalTag className="mr-1" />}
                    {fmtPrice(s.price, priceDigits(s.currency))}
                  </TableCell>
                  <TableCell className="text-right"><Delta value={s.change1d} /></TableCell>
                  <TableCell className="hidden text-right md:table-cell"><Delta value={s.change1m} /></TableCell>
                  <TableCell className="hidden text-right sm:table-cell"><Delta value={s.change3m} /></TableCell>
                  <TableCell className="hidden sm:table-cell"><PositionBadge position={s.position} /></TableCell>
                  <TableCell
                    className="hidden text-right tabular-nums sm:table-cell"
                    title={s.typeRun.since ? `${s.typeRun.since}부터${s.typeRun.prev ? ` (이전 ${MA_SHORT[s.typeRun.prev]})` : ""}` : undefined}
                  >
                    {s.position.code === "na" ? (
                      "—"
                    ) : s.typeRun.days === 1 && s.typeRun.prev ? (
                      <span className="font-medium text-warning">{MA_SHORT[s.typeRun.prev]}→{MA_SHORT[s.position.code]}</span>
                    ) : (
                      `${s.typeRun.days}일${s.typeRun.capped ? "+" : ""}`
                    )}
                  </TableCell>
                  <TableCell className="hidden text-right tabular-nums md:table-cell" title={`N=${s.rsN60}`}>
                    {fmtNum(s.rs60, 0)}
                  </TableCell>
                  <TableCell className="hidden md:table-cell" title={s.leadership.detail}>
                    <LeadershipBadge id={s.leadership.id} />
                  </TableCell>
                  <TableCell className="hidden text-right tabular-nums md:table-cell">{fmtNum(sectorRsPct[s.symbol] ?? null, 0)}</TableCell>
                  <TableCell className="hidden text-right tabular-nums md:table-cell">{fmtNum(s.rsi, 0)}</TableCell>
                  <TableCell className="hidden text-right tabular-nums md:table-cell">{fmtPct(s.fromHigh)}</TableCell>
                  <TableCell><ScoreMeter score={s.score} className="[&>div]:hidden sm:[&>div]:block" /></TableCell>
                  <TableCell className="hidden sm:table-cell">
                    <EventBadges events={s.events} volWarning={s.volEventWarning} className="max-w-56" />
                  </TableCell>
                  <TableCell title={s.decision.summary}>
                    <DecisionBadge decision={s.decision.decision} marketOverride={s.decision.marketOverride} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </CardContent>
    </Card>
  );
}
