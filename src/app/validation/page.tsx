import { Suspense } from "react";
import { AlertTriangle } from "lucide-react";
import { cn } from "cn";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Section } from "@/components/dashboard/states";
import { AssumptionTag } from "@/components/dashboard/signal-badge";
import { tone } from "@/components/portfolio/fmt";
import { PrivateGate } from "@/components/portfolio/private-gate";
import { DECISION_KO, STAGE_KO, WAIT_FLAG_KO, type MarketStage, type WaitFlagId } from "@/lib/analysis";
import { listDecisionRows } from "@/lib/decision-log";
import { MA_SHORT, type MaPositionCode } from "@/lib/ma-position";
import { getMarketId } from "@/lib/market-pref";
import { MARKETS, benchmarkFor } from "@/lib/markets";
import { getSettings } from "@/lib/portfolio-store";
import { HORIZONS, TRANSITION_ORDER, groupStats, observe, transitionKeys, versionSpans, type DailySeries, type GroupStats, type Horizon, type VersionSpan } from "@/lib/validation";
import { getDailySeries, getDailySeriesMany } from "@/lib/validation-data";
import { listStrongRows } from "@/lib/strong/store";
import { strongVsPopulation, type StrongGroup } from "@/lib/strong/validation";
import { listBudgetRows } from "@/lib/risk-budget/log";
import { budgetGroups, observeBudgets, type BudgetGroup } from "@/lib/risk-budget/validation";
import { BUDGET_ASSUMED, RISK_BUDGET_ASSUMPTIONS_VERSION } from "@/lib/risk-budget/rules";

export const metadata = { title: "판정 사후 성과 · StockDash" };

export default function ValidationPage() {
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        매 거래일 장 마감 후 앱의 매수 검토 / 관망 / 배제 판정을 확정 종가 기준으로 기록하고, 그 뒤 5·20·60거래일 동안 실제 가격이 어떻게 움직였는지
        모읍니다 (제29장). 판정 규칙이 맞는지 확인하기 위한 관측 자료이며, 검증된 성과가 아닙니다.
      </p>
      <Suspense fallback={<Skeleton className="h-[600px] w-full" />}>
        <PrivateGate path="/validation">
          <Validation />
          <BudgetValidation />
        </PrivateGate>
      </Suspense>
    </div>
  );
}

const MA_ORDER = ["A", "B", "C", "D", "E", "F", "watch", "ignore", "na"];
const MA_KO: Record<string, string> = {
  watch: "관심종목으로 관찰 (20일선 위, 60·200일선 아래)",
  ignore: "관심 가질 필요 없음 (20일선 아래, 60일선 위, 200일선 아래)",
  na: "판정 불가 (200봉 미만)",
};
const DECISION_ORDER = ["review", "wait", "exclude"];
const STAGE_ORDER = ["active", "reduce", "hold", "none"];
const FLAG_ORDER = Object.keys(WAIT_FLAG_KO);

async function Validation() {
  const marketId = await getMarketId();
  const cfg = MARKETS[marketId];
  const [rows, settings] = await Promise.all([listDecisionRows(marketId), getSettings()]);
  const strongRows = marketId === "kr" ? await listStrongRows() : [];
  const minN = settings.minSampleSize;

  if (rows.length === 0) {
    return (
      <Card>
        <CardContent className="space-y-2 py-8 text-center text-sm text-muted-foreground">
          <p>{cfg.label} 시장의 판정 기록이 아직 없습니다.</p>
          <p className="text-xs">
            기록은 장 마감 후 자동으로 쌓입니다 (한국 16:30 KST, 미국 07:00 KST · <code>/api/cron/record-decisions</code>). 장중 잠정 판정은 기록하지
            않습니다.
          </p>
        </CardContent>
      </Card>
    );
  }

  // Prices: every recorded symbol plus the benchmarks they are judged against.
  const benchSymbols = Array.from(new Set(rows.map((r) => benchmarkFor(cfg, r.symbol).symbol)));
  const symbols = Array.from(new Set([...rows.map((r) => r.symbol), ...benchSymbols]));
  const fetched = Array.from(await getDailySeriesMany(symbols, marketId));
  const series = new Map<string, DailySeries>(fetched.flatMap(([s, d]) => (d ? [[s, d] as const] : [])));
  const failed = fetched.filter(([, d]) => !d).map(([s]) => s);

  const obs = observe(
    rows,
    (s) => series.get(s),
    (s) => series.get(benchmarkFor(cfg, s).symbol),
  );

  const days = Array.from(new Set(rows.map((r) => r.tradeDate))).sort();
  const versions = Array.from(new Set(rows.map((r) => r.assumptionsVersion)));
  const lastCreated = rows.reduce((m, r) => (r.createdAt && r.createdAt > m ? r.createdAt : m), "");
  const benchLabels = [cfg.benchmarkLabel, ...(cfg.subBenchmarks ?? []).map((b) => `${b.label}(${b.suffix} 종목)`)].join(", ");

  const all = groupStats(obs, () => ["all"]);
  const byDecision = groupStats(obs, (r) => [r.decision], DECISION_ORDER, { includeEmpty: true });
  const waitObs = obs.filter((o) => o.row.decision === "wait");
  const byFlag = groupStats(waitObs, (r) => r.waitFlags, FLAG_ORDER);
  const byMa = groupStats(obs, (r) => [r.maType], MA_ORDER);
  const turns = transitionKeys(rows);
  const byTurn = groupStats(obs, (r) => {
    const k = turns.get(`${r.tradeDate}|${r.symbol}`);
    return k ? [k] : [];
  }, TRANSITION_ORDER);
  const byStage = groupStats(obs, (r) => [r.marketStage ?? "none"], STAGE_ORDER);
  const byVersion = groupStats(obs, (r) => [r.assumptionsVersion]);
  const byEventCheck = groupStats(obs, (r) => [r.eventCheck ?? "none"], ["checked", "partial", "unknown", "none"]);
  const eventCheckLabel = (k: string) =>
    ({ checked: "공시 확인됨", partial: "일부 확인 (실적 일정만)", unknown: "공시 미확인", none: "기록 없음 (v4 이전)" })[k] ?? k;

  const decisionLabel = (k: string) => (k === "all" ? "전체" : DECISION_KO[k as keyof typeof DECISION_KO] ?? k);
  const flagLabel = (k: string) => WAIT_FLAG_KO[k as WaitFlagId] ?? k;
  const maShort = (k: string) => MA_SHORT[k as MaPositionCode] ?? k;
  const maLabel = (k: string) => (MA_KO[k] ? MA_KO[k] : `${k}유형`);
  const stageLabel = (k: string) => (k === "none" ? "단계 없음" : STAGE_KO[k as MarketStage] ?? k);

  return (
    <div className="space-y-4 sm:space-y-5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
        <span className="inline-flex items-center gap-1.5 rounded-sm border bg-card px-1.5 py-0.5 font-medium text-foreground">
          <span aria-hidden>{marketId === "kr" ? "🇰🇷" : "🇺🇸"}</span>
          {cfg.label}
        </span>
        <span>
          기록 <span className="num text-foreground">{rows.length.toLocaleString("ko-KR")}</span>건 · 거래일{" "}
          <span className="num text-foreground">{days.length}</span>일 (<span className="num">{days[0]}</span> ~ <span className="num">{days.at(-1)}</span>)
        </span>
        <span>벤치마크 {benchLabels} (가격지수, 배당 미포함)</span>
        <span>판정 규칙 {versions.join(", ")}</span>
        {lastCreated && <span>마지막 기록 {new Date(lastCreated).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" })} KST</span>}
        <AssumptionTag />
        {failed.length > 0 && (
          <span title={failed.join("\n")} className="inline-flex items-center gap-1 text-warning">
            <AlertTriangle className="size-3" aria-hidden />
            <span className="num">{failed.length}</span>개 종목 시세 불러오기 실패 (결측 처리)
          </span>
        )}
      </div>

      <Caveats minN={minN} />

      <VersionBoundaries spans={versionSpans(rows)} />

      <Tabs defaultValue="20">
        <TabsList>
          {HORIZONS.map((h) => (
            <TabsTrigger key={h} value={String(h)}>
              {h}거래일 후 <span className="ml-1 num text-muted-foreground">N {all[0].byHorizon[h].n}</span>
            </TabsTrigger>
          ))}
        </TabsList>
        {HORIZONS.map((h) => (
          <TabsContent key={h} value={String(h)} className="space-y-5 pt-2">
            <GroupTable title="전체" h={h} groups={all} label={decisionLabel} minN={minN} />
            <GroupTable title="판정별" description="기록일 확정 종가에 내린 매수 검토 / 관망 / 배제" h={h} groups={byDecision} label={decisionLabel} minN={minN} />
            <GroupTable
              title="관망 플래그별"
              description="관망 판정만. 플래그가 여러 개인 기록은 각 플래그에 한 번씩 들어갑니다 (그룹끼리 겹침)."
              h={h}
              groups={byFlag}
              label={flagLabel}
              minN={minN}
            />
            <GroupTable title="A~F 위치 유형별" description="20·60·200일선 위치 (관찰 분류이며 매수 신호가 아님)" h={h} groups={byMa} label={maLabel} minN={minN} />
            <GroupTable
              title="A~F 유형 전환 시점별"
              description="유형이 바뀐 첫 확정 거래일(전환일)의 기록만 모아 이후 성과를 봅니다 (제13장). v12 이전 기록은 같은 종목의 직전 기록일과 비교하고, 기록이 빠진 날은 전환으로 추정하지 않습니다. 전환은 관찰이며 매매 신호가 아닙니다."
              h={h}
              groups={byTurn}
              label={(k) => k.split("→").map(maShort).join(" → ")}
              minN={minN}
            />
            <GroupTable title="시장 단계별" description="종목이 속한 지수의 기록일 시장 단계 (제29장: 국면별로 나눠 봅니다)" h={h} groups={byStage} label={stageLabel} minN={minN} />
            <GroupTable title="가정값 버전별" description="규칙을 바꾸면 새 버전 = 새 가설. 버전끼리 섞어 평가하지 않습니다." h={h} groups={byVersion} label={(k) => k} minN={minN} />
            <GroupTable
              title="공시 확인 상태별"
              description="판정 당시 이벤트·공시 소스가 응답했는지 (책 밖 레이어). 미확인 판정은 확인된 판정과 섞어 해석하지 않습니다."
              h={h}
              groups={byEventCheck}
              label={eventCheckLabel}
              minN={minN}
            />
          </TabsContent>
        ))}
      </Tabs>

      {marketId === "kr" && <StrongValidation groups={strongVsPopulation(strongRows, obs)} />}
    </div>
  );
}

/** 강한종목발굴 (a separate strategy) against the average of its own population. */
function StrongValidation({ groups }: { groups: StrongGroup[] }) {
  return (
    <Section
      title="강한종목 목록 vs 모집단"
      description="강한종목발굴은 위 판정과 별개 전략입니다. 초과수익 = 목록 종목 수익률 − 같은 기록일 모집단(시총 5천억 원 이상 보통주) 평균 수익률. 기록일 종가 → h거래일 후 종가."
    >
      {groups.length === 0 ? (
        <p className="text-xs text-muted-foreground">강한종목 기록이 아직 없습니다. 판정 기록과 같은 장 마감 후 작업에서 매일 저장됩니다 (strong_snapshots).</p>
      ) : (
        <div className="overflow-x-auto rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>구분</TableHead>
                {HORIZONS.map((h) => (
                  <TableHead key={h} className="text-right">
                    {h}거래일 초과수익 평균 / 중앙값
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {groups.map((g) => (
                <TableRow key={`${g.version}|${g.label}`}>
                  <TableCell className="whitespace-nowrap">
                    <div className="font-medium">{g.label}</div>
                    <div className="text-[11px] text-muted-foreground">
                      {g.version} · 기록 <span className="num">{g.records}</span> · 거래일 <span className="num">{g.days}</span>
                    </div>
                  </TableCell>
                  {HORIZONS.map((h) => {
                    const s = g.byHorizon[h];
                    return (
                      <TableCell key={h} className="num text-right">
                        <span className={tone(s.meanExcess)}>{pctCell(s.meanExcess, "%p")}</span> / <span className={tone(s.medianExcess)}>{pctCell(s.medianExcess, "%p")}</span>
                        <div className="text-[11px] text-muted-foreground">
                          목록 {pctCell(s.meanRet, "%")} · 모집단 {pctCell(s.popRet, "%")}
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          N {s.n} (모집단 {s.popN.toLocaleString("ko-KR")}) · 미도래 {s.pending} · 결측 {s.missing}
                        </div>
                      </TableCell>
                    );
                  })}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </Section>
  );
}

const UNIVERSE_KO: Record<string, string> = {
  db: "확장 유니버스 (한국: v7부터 시총 5천억 원 이상, 이전은 지수 구성종목 + 거래대금 상위 / 미국: 지수 구성종목)",
  baseline: "확장 유니버스 (커밋된 기준 목록)",
  curated: "기본 추적 종목 (근사)",
  "기록 없음": "기본 추적 종목 (v5 이전, 유니버스 미기록)",
};

/** Rule-version and universe boundaries (ch29: a new version is a new hypothesis). */
function VersionBoundaries({ spans }: { spans: VersionSpan[] }) {
  return (
    <Section
      title="판정 규칙·유니버스 경계"
      description="가정값 버전이나 판정 모집단(유니버스)이 바뀐 날부터는 새 가설입니다. 시장 폭·RS 백분위가 모집단에 따라 달라지므로 경계를 넘어 섞어 평가하지 않습니다."
    >
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>가정값 버전</TableHead>
            <TableHead>기간</TableHead>
            <TableHead className="text-right">거래일</TableHead>
            <TableHead className="text-right">기록</TableHead>
            <TableHead className="text-right">일평균 종목</TableHead>
            <TableHead>유니버스</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {spans.map((v) => (
            <TableRow key={v.version}>
              <TableCell className="font-medium">{v.version}</TableCell>
              <TableCell className="num text-xs">
                {v.first} ~ {v.last}
              </TableCell>
              <TableCell className="num text-right">{v.days}</TableCell>
              <TableCell className="num text-right">{v.rows.toLocaleString("ko-KR")}</TableCell>
              <TableCell className="num text-right">{v.perDay.toFixed(0)}</TableCell>
              <TableCell className="text-xs text-muted-foreground">{v.universes.map((u) => UNIVERSE_KO[u] ?? u).join(", ")}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Section>
  );
}

const LEVEL_ORDER = ["0", "1", "2"];
const FLAGCOUNT_ORDER = ["0", "1", "2+"];

async function BudgetValidation() {
  const marketId = await getMarketId();
  const cfg = MARKETS[marketId];
  const [rows, settings] = await Promise.all([listBudgetRows(marketId), getSettings()]);
  const minN = settings.minSampleSize;
  const title = "위험 예산 수준별 이후 시장 성과";
  if (rows.length === 0) {
    return (
      <Section title={title} description="책 밖 레이어: 매일 기록한 위험 예산 수준과 그 뒤 지수 수익률">
        <p className="text-xs text-muted-foreground">
          {cfg.label} 시장의 위험 예산 기록이 아직 없습니다. 판정 기록과 같은 장 마감 후 작업에서 지수별로 함께 기록됩니다 (risk_budget_snapshots).
        </p>
      </Section>
    );
  }
  const indexSymbols = Array.from(new Set(rows.map((r) => r.indexSymbol)));
  const fetched = await Promise.all(indexSymbols.map(async (s) => [s, await getDailySeries(s, marketId)] as const));
  const series = new Map<string, DailySeries>(fetched.flatMap(([s, d]) => (d ? [[s, d] as const] : [])));
  const labels = Object.fromEntries(rows.map((r) => [r.indexSymbol, r.indexLabel]));
  const days = Array.from(new Set(rows.map((r) => r.tradeDate))).sort();
  const versions = Array.from(new Set(rows.map((r) => r.assumptionsVersion)));
  const levelLabel = (k: string) => {
    const d = BUDGET_ASSUMED.levels[Number(k)];
    return d ? `${d.label} (노출 ${d.exposurePct}% · 위험 ${d.riskMult}배)` : k;
  };
  return (
    <Section
      title={title}
      description={`책 밖 레이어 (${versions.join(", ")}). 기록일 지수 확정 종가 → h거래일 후 종가. 예산이 위험을 줄인 날 실제로 시장이 약했는지 보는 관측 자료이며 검증된 결과가 아닙니다.`}
    >
      <p className="text-[11px] text-muted-foreground">
        기록 {rows.length}건 · 거래일 {days.length}일 ({days[0]} ~ {days.at(-1)}) · 지수 {indexSymbols.map((s) => labels[s]).join(", ")} ·{" "}
        <AssumptionTag version={RISK_BUDGET_ASSUMPTIONS_VERSION} /> · 같은 날 지수끼리, 이어진 날끼리 기간이 겹쳐 독립 관측이 아닙니다.
      </p>
      {indexSymbols.map((sym) => {
        const obs = observeBudgets(
          rows.filter((r) => r.indexSymbol === sym),
          (s) => series.get(s),
        );
        return (
          <div key={sym} className="space-y-3">
            <p className="text-sm font-medium">
              {labels[sym]} {series.has(sym) ? "" : <span className="text-xs text-warning">(시세 불러오기 실패: 결측)</span>}
            </p>
            <BudgetTable title="예산 수준별" groups={budgetGroups(obs, (r) => String(r.level), LEVEL_ORDER)} label={levelLabel} minN={minN} />
            <BudgetTable
              title="켜진 맥락 플래그 수별"
              groups={budgetGroups(obs, (r) => (r.flagCount >= 2 ? "2+" : String(r.flagCount)), FLAGCOUNT_ORDER)}
              label={(k) => `플래그 ${k === "2+" ? "2개 이상" : `${k}개`}`}
              minN={minN}
            />
          </div>
        );
      })}
    </Section>
  );
}

function BudgetTable({ title, groups, label, minN }: { title: string; groups: BudgetGroup[]; label: (k: string) => string; minN: number }) {
  return (
    <div className="overflow-x-auto rounded-md border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{title}</TableHead>
            {HORIZONS.map((h) => (
              <TableHead key={h} className="text-right">
                {h}거래일 후 평균 / 중앙값
              </TableHead>
            ))}
            <TableHead className="text-right">20일 N · 상승 · 최악</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {groups.map((g) => {
            const s20 = g.byHorizon[20];
            return (
              <TableRow key={g.key}>
                <TableCell className="whitespace-nowrap">
                  <div className="font-medium">{label(g.key)}</div>
                  <div className="text-[11px] text-muted-foreground">
                    기록 <span className="num">{g.records}</span> · 거래일 <span className="num">{g.days}</span>
                  </div>
                </TableCell>
                {HORIZONS.map((h) => {
                  const st = g.byHorizon[h];
                  return (
                    <TableCell key={h} className="num text-right">
                      <span className={tone(st.meanRet)}>{pctCell(st.meanRet, "%")}</span> / <span className={tone(st.medianRet)}>{pctCell(st.medianRet, "%")}</span>
                      <div className="text-[10px] text-muted-foreground">
                        N {st.n} · 미도래 {st.pending} · 결측 {st.missing}
                      </div>
                    </TableCell>
                  );
                })}
                <TableCell className="num text-right text-xs">
                  {s20.n ? `${s20.n} · ${s20.positive}/${s20.n} · ${pctCell(s20.worst, "%")}` : "—"}
                  {g.records > 0 && s20.n < minN && (
                    <div className="inline-flex items-center gap-1 text-[10px] text-amber-700 dark:text-amber-400">
                      <AlertTriangle className="size-3" aria-hidden /> 표본 부족
                    </div>
                  )}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}

function Caveats({ minN }: { minN: number }) {
  return (
    <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs">
      <div className="mb-1 flex items-center gap-1.5 font-medium">
        <AlertTriangle className="size-3.5 shrink-0" /> 검증 미완료 — 관측치이며 수익 보장이나 검증된 성과가 아닙니다 <AssumptionTag />
      </div>
      <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">
        <li>
          수익률 = 기록일 확정 종가 → h번째 거래일 확정 종가 (종가 대 종가). 실제로는 T일 종가에 확정한 판정을 T+1일에야 체결할 수 있으므로 체결 가능한 수익률이
          아닙니다. 비용·세금·슬리피지 미반영.
        </li>
        <li>초과수익 = 종목 수익률 − 같은 기간 벤치마크 수익률 (%p). 벤치마크는 기록 전에 정해 둔 종목별 기준 지수입니다.</li>
        <li>아직 h거래일이 지나지 않은 기록은 &lsquo;미도래&rsquo;, 시세가 없는 기록은 &lsquo;결측&rsquo;으로 세고 평균에 넣지 않습니다 (추정·보간 없음).</li>
        <li>
          N &lt; {minN}건이면 표본 부족 <span className="text-amber-700 dark:text-amber-400">(기준 {minN}건도 가정값, 설정에서 변경)</span>. 같은 종목을 매일 기록하므로
          기간이 겹치는 관측끼리 독립이 아니며, 실제 불확실성은 N이 말하는 것보다 큽니다.
        </li>
        <li>추적 종목은 현재 구성 종목이라 생존편향을 배제하지 못합니다. 결과를 보고 규칙을 바꾸면 새 가정값 버전으로 새 자료에서 다시 확인합니다.</li>
      </ul>
    </div>
  );
}

const pctCell = (x: number | null, unit: "%" | "%p") =>
  x == null || !Number.isFinite(x) ? "—" : `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x * 100).toFixed(2)}${unit}`;

function GroupTable({
  title,
  description,
  h,
  groups,
  label,
  minN,
}: {
  title: string;
  description?: string;
  h: Horizon;
  groups: GroupStats[];
  label: (key: string) => string;
  minN: number;
}) {
  return (
    <Section title={`${title} · ${h}거래일 후`} description={description}>
      {groups.length === 0 ? (
        <p className="text-xs text-muted-foreground">해당 기록 없음</p>
      ) : (
        <div className="overflow-x-auto rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>구분</TableHead>
                <TableHead className="text-right" title="수익률이 확정된 관측 수">N</TableHead>
                <TableHead className="text-right" title="아직 h거래일이 지나지 않은 기록">미도래</TableHead>
                <TableHead className="text-right" title="시세가 없어 계산하지 못한 기록">결측</TableHead>
                <TableHead className="text-right">수익률 평균</TableHead>
                <TableHead className="text-right">중앙값</TableHead>
                <TableHead className="text-right">초과수익 평균</TableHead>
                <TableHead className="text-right">중앙값</TableHead>
                <TableHead className="text-right" title="초과수익이 0보다 큰 관측 수 / N">초과 &gt; 0</TableHead>
                <TableHead>비고</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {groups.map((g) => {
                const s = g.byHorizon[h];
                const small = s.n < minN;
                return (
                  <TableRow key={g.key}>
                    <TableCell className="max-w-[260px] whitespace-normal">
                      <div className="font-medium">{label(g.key)}</div>
                      <div className="text-[11px] text-muted-foreground">
                        기록 <span className="num">{g.records}</span> · 종목 <span className="num">{g.symbols}</span> · 거래일 <span className="num">{g.days}</span>
                      </div>
                    </TableCell>
                    <TableCell className={cn("num text-right", small && "text-amber-700 dark:text-amber-400")}>{s.n}</TableCell>
                    <TableCell className="num text-right text-muted-foreground">{s.pending}</TableCell>
                    <TableCell className="num text-right text-muted-foreground">{s.missing}</TableCell>
                    <TableCell className={cn("num text-right", tone(s.meanRet))}>{pctCell(s.meanRet, "%")}</TableCell>
                    <TableCell className={cn("num text-right", tone(s.medianRet))}>{pctCell(s.medianRet, "%")}</TableCell>
                    <TableCell className={cn("num text-right", tone(s.meanExcess))}>{pctCell(s.meanExcess, "%p")}</TableCell>
                    <TableCell className={cn("num text-right", tone(s.medianExcess))}>{pctCell(s.medianExcess, "%p")}</TableCell>
                    <TableCell className="num text-right">{s.n ? `${s.positiveExcess}/${s.n}` : "—"}</TableCell>
                    <TableCell className="whitespace-nowrap text-xs">
                      {g.records === 0 ? (
                        <span className="text-muted-foreground">기록 없음</span>
                      ) : s.n === 0 ? (
                        <span className="text-muted-foreground">{s.pending > 0 ? "미도래 (결측)" : "결측"}</span>
                      ) : small ? (
                        <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400">
                          <AlertTriangle className="size-3" aria-hidden /> 표본 부족
                        </span>
                      ) : null}{" "}
                      <AssumptionTag />
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </Section>
  );
}
