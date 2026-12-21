import { AlertTriangle } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { AssumptionTag, LeadershipBadge } from "@/components/dashboard/signal-badge";
import { fmtNum, fmtPct, fmtPrice } from "@/lib/format";
import {
  BREAKOUT_KO,
  CHART_ASSUMED,
  PATTERN_KO,
  VOLUME_AFTER_KO,
  type BreakoutState,
  type CandleFacts,
  type VolumeDay,
} from "@/lib/chart-facts";
import type { StockAnalysis } from "@/lib/analysis";
import type { StockDetail } from "@/lib/snapshot";

const dateOf = (t: number, currency: string) =>
  new Date(t * 1000).toLocaleDateString("ko-KR", {
    month: "numeric",
    day: "numeric",
    timeZone: currency === "KRW" ? "Asia/Seoul" : "America/New_York",
  });

function Row({ k, v, title }: { k: string; v: React.ReactNode; title?: string }) {
  return (
    <div className="contents">
      <dt className="text-muted-foreground" title={title}>
        {k}
      </dt>
      <dd className="text-right tabular-nums">{v}</dd>
    </div>
  );
}

const breakoutTone: Record<BreakoutState["state"], string> = {
  none: "text-muted-foreground",
  inBox: "text-muted-foreground",
  intradayOnly: "border-chart-4/40 text-chart-4",
  watch: "border-up/40 text-up",
  holding: "border-up/40 text-up",
  failed: "border-down/40 text-down",
  breakdown: "border-down/40 text-down",
};

/** Box / breakout with the three prices every setup card must show (ch08 필수, ch20). */
export function BreakoutCard({ detail }: { detail: StockDetail }) {
  const b = detail.breakout;
  const a = detail.analysis;
  const d = detail.currency === "KRW" ? 0 : 2;
  const p = (x: number | null) => (x != null ? fmtPrice(x, d) : "—");
  const weakContext = a.stage === "hold" || a.decision.flags.some((f) => f.id === "sectorWeak");
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          박스·돌파 상태 <AssumptionTag />
        </CardTitle>
        <CardDescription>
          최근 {CHART_ASSUMED.boxMinDays}~{CHART_ASSUMED.boxMaxDays}거래일 고가·저가 폭 {Math.round(CHART_ASSUMED.boxMaxWidth * 100)}% 이내 구간.
          돌파는 종가로만 판단하며 &lsquo;후보·관찰&rsquo;입니다 (제8·20장).
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline" className={breakoutTone[b.state]}>
            {BREAKOUT_KO[b.state]}
          </Badge>
          {b.breakoutVolumeRatio != null && (
            <span className="text-xs text-muted-foreground">돌파일 거래량 중앙값의 {b.breakoutVolumeRatio.toFixed(1)}배</span>
          )}
        </div>
        <p>{b.text}</p>
        {b.box && (
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1">
            <Row k="확인선 (박스 상단)" v={p(b.confirm)} title="이 가격 위 종가가 나와야 돌파 후보" />
            <Row k="무효화 (박스 하단)" v={p(b.invalidation)} title="돌파 후 상단 아래 종가는 실패 경고, 하단 아래 종가는 가설 무효" />
            <Row k={`위 저항${b.resistance ? ` (${b.resistance.label})` : ""}`} v={p(b.resistance?.price ?? null)} />
            <Row
              k="손익비 (확인선 기준)"
              v={b.rewardRisk != null ? b.rewardRisk.toFixed(2) : "—"}
              title="(위 저항 − 확인선) ÷ (확인선 − 무효화). 진입가가 확인선보다 높을수록 나빠짐"
            />
          </dl>
        )}
        {weakContext && (b.state === "watch" || b.state === "holding" || b.state === "intradayOnly") && (
          <p className="flex gap-1.5 text-xs text-chart-4">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            시장 단계 &lsquo;신규 매수 보류&rsquo; 또는 업종 하위권: 같은 돌파 모양도 실패가 잦은 환경입니다 (제8장).
          </p>
        )}
        <p className="text-xs text-muted-foreground">측정 목표·확률은 표시하지 않습니다. 돌파 실패 뒤 곧바로 재진입하지 않습니다.</p>
      </CardContent>
    </Card>
  );
}

/** The last confirmed candle as facts and questions (ch04, ch19, ch23). */
export function CandleCard({ c, currency }: { c: CandleFacts | null; currency: string }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          마지막 확정 봉 <AssumptionTag />
        </CardTitle>
        <CardDescription>
          {c ? `${dateOf(c.date, currency)} 확정 일봉. ` : ""}봉 크기는 최근 {CHART_ASSUMED.bodyLookback}봉 대비 상대값, 모양은 질문으로만 씁니다
          (제4장).
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {!c ? (
          <p className="text-muted-foreground">확정 봉이 부족합니다.</p>
        ) : (
          <>
            <div className="flex flex-wrap gap-1.5">
              {c.limit && (
                <Badge variant="outline" className={c.limit === "up" ? "border-up/40 text-up" : "border-down/40 text-down"}>
                  {c.limit === "up" ? "상한가 부근 마감" : "하한가 부근 마감"}
                </Badge>
              )}
              {c.large && (
                <Badge variant="outline" className={c.large === "up" ? "border-up/40 text-up" : "border-down/40 text-down"}>
                  {c.large === "up" ? "장대양봉" : "장대음봉"}
                </Badge>
              )}
              {c.fullGap && (
                <Badge variant="outline">{c.fullGap === "up" ? "완전 갭 상승" : "완전 갭 하락"}</Badge>
              )}
              {c.pattern && <Badge variant="outline">{PATTERN_KO[c.pattern]}</Badge>}
              {c.noTradeDays > 0 && (
                <Badge variant="outline" className="border-down/40 text-down">
                  체결 없음 {c.noTradeDays}일 (거래정지 추정)
                </Badge>
              )}
            </div>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1">
              <Row k="전일 대비" v={fmtPct(c.change)} />
              <Row k="시초가 갭" v={fmtPct(c.openGap)} title="시가 ÷ 전일 종가 − 1. 갭은 메워진다는 법칙이 아님" />
              <Row
                k="완전 갭"
                v={c.fullGap ? (c.fullGap === "up" ? "예 (저가 > 전일 고가)" : "예 (고가 < 전일 저가)") : "아니오"}
              />
              <Row
                k="몸통 / 20봉 평균"
                v={c.bodyMultiple != null ? `${fmtPct(c.bodyPct, 1, false)} / ${c.bodyMultiple.toFixed(1)}배` : fmtPct(c.bodyPct, 1, false)}
                title={`장대봉 = ${CHART_ASSUMED.largeBodyMultiple}배 이상 (가정값)`}
              />
              <Row k="종가 위치 (일중)" v={c.closeLocation != null ? `${Math.round(c.closeLocation * 100)}%` : "—"} />
            </dl>
            {c.questions.length > 0 && (
              <div className="space-y-1 border-t pt-2">
                <div className="text-xs font-medium text-muted-foreground">{c.pattern && PATTERN_KO[c.pattern]}: 확인할 질문 (신호 아님)</div>
                <ol className="list-decimal space-y-0.5 pl-4 text-xs">
                  {c.questions.map((q) => (
                    <li key={q}>{q}</li>
                  ))}
                </ol>
              </div>
            )}
            {c.anomaly && (
              <p className="flex gap-1.5 text-xs text-chart-4">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                {c.anomaly}
              </p>
            )}
            {c.limit && (
              <p className="text-xs text-muted-foreground">
                가격제한폭(±30%) 부근 마감은 다음 날 시가에 원하는 가격으로 체결되지 않을 수 있습니다 (제19장).
              </p>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

/** High-volume days and the price reaction after them (ch07, ch17). */
export function VolumeDaysCard({ days, currency }: { days: VolumeDay[]; currency: string }) {
  const d = currency === "KRW" ? 0 : 2;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          대량거래일 <AssumptionTag />
        </CardTitle>
        <CardDescription>
          최근 {CHART_ASSUMED.bigVolumeLookback}거래일 중 거래량이 직전 20일 중앙값의 {CHART_ASSUMED.bigVolumeMultiple}배 이상인 날. 참여가 늘었다는
          사실이며 매집·분산의 증거가 아닙니다. 그날의 고가·저가를 이후 종가와 비교합니다.
        </CardDescription>
      </CardHeader>
      <CardContent className="text-sm">
        {!days.length ? (
          <p className="text-muted-foreground">해당하는 날이 없습니다.</p>
        ) : (
          <ul className="space-y-1.5">
            {days.map((v) => (
              <li key={v.t} className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="tabular-nums">
                  {dateOf(v.t, currency)} · {v.ratio.toFixed(1)}배 · {fmtPct(v.change)}
                  <span className="text-xs text-muted-foreground">
                    {" "}
                    (종가 위치 {v.closeLocation != null ? `${Math.round(v.closeLocation * 100)}%` : "—"}, 범위 {fmtPrice(v.low, d)}–{fmtPrice(v.high, d)})
                  </span>
                </span>
                <span
                  className={
                    v.after === "above" ? "text-xs text-up" : v.after === "below" ? "text-xs text-down" : "text-xs text-muted-foreground"
                  }
                >
                  {VOLUME_AFTER_KO[v.after]}
                </span>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

/** Evidence pointing the other way, kept apart from the supporting facts (ch26 필수). */
export function ConflictsCard({ a }: { a: StockAnalysis }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>충돌 요인 (반대 증거)</CardTitle>
        <CardDescription>
          점수가 높아도 사라지지 않는 반대 방향의 관찰입니다. 판정을 대신하지 않으며, 손절·수량을 정하기 전에 확인합니다 (제26·30장).
        </CardDescription>
      </CardHeader>
      <CardContent className="text-sm">
        {a.conflicts.length ? (
          <ul className="space-y-1.5">
            {a.conflicts.map((c) => (
              <li key={c} className="flex gap-2">
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-chart-4" aria-hidden /> {c}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">눈에 띄는 충돌 요인 없음 (없다고 해서 상승을 뜻하지는 않음)</p>
        )}
      </CardContent>
    </Card>
  );
}

/** Leadership, 52-week position, ADX, Bollinger: descriptions, never inputs to the decision (ch14, ch15, ch16, ch22). */
export function StrengthCard({ detail }: { detail: StockDetail }) {
  const a = detail.analysis;
  const s = detail.strength;
  const bb = s.bollinger;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          주도성·추세 강도 <AssumptionTag />
        </CardTitle>
        <CardDescription>설명용 지표입니다. 같은 가격에서 나온 값이라 판정·점수에 더하지 않습니다 (제15·16장).</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <LeadershipBadge id={a.leadership.id} detail={a.leadership.detail} />
          <span className="text-xs text-muted-foreground">{a.leadership.detail}</span>
        </div>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1">
          <Row k="52주 종가 범위 위치" v={s.range52 != null ? `${Math.round(s.range52 * 100)}%` : "—"} title="0% = 52주 최저 종가, 100% = 최고 종가" />
          <Row
            k="ADX (14) · +DI / −DI"
            v={s.adx ? `${fmtNum(s.adx.adx, 0)} · ${fmtNum(s.adx.plusDI, 0)} / ${fmtNum(s.adx.minusDI, 0)}` : "—"}
            title="ADX는 추세의 세기일 뿐 방향이 아님. 방향은 +DI와 −DI, 그리고 가격 위치로 읽음"
          />
          <Row
            k="볼린저 (20, 2) %B"
            v={bb ? fmtNum(bb.percentB * 100, 0) + "%" : "—"}
            title="밴드 안 종가 위치. 상단 = 과매수·하단 = 지지가 아님 (변동성 도구)"
          />
          <Row
            k="밴드폭 (120일 중 순위)"
            v={bb ? `${fmtPct(bb.bandwidth, 1, false)}${bb.bandwidthRank != null ? ` (${Math.round(bb.bandwidthRank * 100)}%)` : ""}` : "—"}
            title="순위 0%에 가까우면 최근 120일 중 가장 좁음(변동성 수축). 방향을 알려 주지 않음"
          />
        </dl>
      </CardContent>
    </Card>
  );
}
