import { Suspense } from "react";
import { AlertTriangle } from "lucide-react";
import { getSnapshot } from "@/lib/snapshot";
import { getMarketId } from "@/lib/market-pref";
import { StrongTable } from "@/components/dashboard/strong-section";
import { AsOf, DataError, PageSkeleton, Section } from "@/components/dashboard/states";
import { STRONG_ASSUMED, STRONG_RECORD, STRONG_REQUIRED, STRONG_SIGNALS, STRONG_SIGNAL_KO, STRONG_TIER_KO } from "@/lib/strong/rules";
import { THEMES_AS_OF, THEMES_MAX_AGE_DAYS, THEMES_SOURCE, themesAgeDays } from "@/lib/strong/themes";
import { strongForDisplay } from "@/lib/strong/view";

export const metadata = { title: "강한종목발굴 · StockDash" };

export default function StrongPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Strong />
    </Suspense>
  );
}

const required = STRONG_REQUIRED as readonly string[];

async function Strong() {
  const marketId = await getMarketId();
  if (marketId !== "kr") {
    return <p className="text-sm text-muted-foreground">강한종목발굴은 한국 시장만 지원합니다. 상단에서 한국 시장으로 바꿔 주세요.</p>;
  }
  const snap = await getSnapshot("kr");
  if (snap.stocks.length === 0) return <DataError snap={snap} />;
  const s = await strongForDisplay(snap);
  const candidates = s ? [...s.picks, ...(s.rest ?? [])] : [];
  const foreignKnown = candidates.filter((p) => p.signals.foreign != null).length;
  const themesAge = themesAgeDays();
  return (
    <div className="space-y-4 sm:space-y-5">
      <AsOf snap={snap} />
      {!s ? (
        <p className="text-sm text-muted-foreground">아직 계산된 목록이 없습니다. 시세가 저장된 뒤 다음 분석부터 표시됩니다.</p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            시총 5천억 원 이상 보통주 {s.scanned + s.skipped}종목 중 계산할 수 있는 {s.scanned}종목을 확인했고, {s.passed}종목이 필수 조건을 모두 채웠습니다. 확정 종가
            기준입니다.
            {s.skipped > 0 && ` 시세 부족·미갱신·거래 없음으로 ${s.skipped}종목은 뺐습니다.`}
          </p>
          {(["large", "mid"] as const).map((tier) => (
            <Section
              key={tier}
              title={STRONG_TIER_KO[tier]}
              description={`시총 5조 원 ${tier === "large" ? "이상" : "미만"}, 최대 ${STRONG_ASSUMED.perTier}종목. 충족한 신호가 많은 순, 같으면 당일 더 강한 순`}
            >
              <StrongTable picks={s.picks.filter((p) => p.tier === tier)} />
            </Section>
          ))}
        </>
      )}
      <Section title="뽑는 기준" description={`책 밖 레이어 (${s?.version ?? "미계산"}). 모든 숫자는 가정값·미검증`}>
        <div className="grid gap-4 text-sm sm:grid-cols-2">
          <div>
            <h3 className="font-medium">필수 5개</h3>
            <ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted-foreground">
              {STRONG_REQUIRED.map((k) => (
                <li key={k}>{STRONG_SIGNAL_KO[k].label}</li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className="font-medium">참고 3개</h3>
            <ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted-foreground">
              {STRONG_SIGNALS.filter((k) => !required.includes(k)).map((k) => (
                <li key={k}>
                  {STRONG_SIGNAL_KO[k].label}
                  {k === "foreign" && ` (키움 종목별 투자자 자료, 장 마감 후 1회. 후보 ${candidates.length}종목 중 ${foreignKnown}종목 확인, 나머지는 미확인)`}
                </li>
              ))}
              <li>60거래일 최저 종가 대비 50% 이내면 초기 후보, 넘으면 늦음</li>
            </ul>
          </div>
        </div>
      </Section>
      <Section title="연관 테마 자료" description={`기준일 ${THEMES_AS_OF}`}>
        {themesAge > THEMES_MAX_AGE_DAYS && (
          <p className="mb-2 flex items-center gap-1.5 text-sm text-warning">
            <AlertTriangle className="size-4 shrink-0" aria-hidden />
            기준일이 {themesAge}일 지났습니다. 테마 자료를 갱신해 주세요 (scripts/update-themes.ts).
          </p>
        )}
        <p className="text-sm text-muted-foreground">
          출처: {THEMES_SOURCE}. 종목이 속한 분류이며 오른 이유라는 뜻이 아닙니다. 테마가 없는 종목은 네이버 업종을 적습니다.
        </p>
      </Section>
      <Section title="읽을 때 주의" description={`과거 확인: ${STRONG_RECORD.period}, 이 앱 밖에서 잰 결과`}>
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
          <li>
            임감독이 영상에서 다룬 {STRONG_RECORD.mentioned}종목 중 {STRONG_RECORD.hits}종목이 언급일까지 5거래일 안에 목록에 올랐습니다.
          </li>
          <li>
            다음 날 시가에 샀다면 같은 날 대상 평균보다 5거래일 뒤 {STRONG_RECORD.excess5}%p, 20거래일 뒤 {STRONG_RECORD.excess20}%p였습니다. 평균을 이기지 못한
            규칙입니다.
          </li>
          <li>매수 검토·관망·배제 판정과 따로 계산합니다. 이 목록은 그 판정을 바꾸지 않습니다.</li>
        </ul>
      </Section>
    </div>
  );
}
