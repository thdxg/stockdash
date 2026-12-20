"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Assumption } from "@/components/portfolio/assumption";
import { Field, NumInput, ResultMessage } from "@/components/portfolio/form-bits";
import { saveSettingsAction } from "@/app/portfolio-actions";
import type { Settings } from "@/lib/portfolio-types";

export function SettingsForm({ settings: s, saved }: { settings: Settings; saved: boolean }) {
  const [state, action, pending] = useActionState(saveSettingsAction, null);
  return (
    <form action={action} className="space-y-4">
      {!saved && (
        <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
          아직 저장된 설정이 없습니다. 계좌 평가금액을 입력하고 저장해야 수량 계산과 위험 한도가 동작합니다.
        </p>
      )}
      <Card>
        <CardHeader>
          <CardTitle>계좌</CardTitle>
          <CardDescription>
            한국(원화)과 미국(달러) 계좌를 따로 관리합니다. 위험 예산·비중·열린 위험은 각 계좌의 통화로 계산하고, 환율은 합산 표시에만
            씁니다.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <Field label="🇰🇷 계좌 평가금액 (원)">
            <NumInput name="kr.equity" defaultValue={s.accounts.kr.equity} />
          </Field>
          <Field label="🇰🇷 가용 현금 (원)">
            <NumInput name="kr.cash" defaultValue={s.accounts.kr.cash} />
          </Field>
          <Field label="🇺🇸 계좌 평가금액 ($)">
            <NumInput name="us.equity" defaultValue={s.accounts.us.equity} />
          </Field>
          <Field label="🇺🇸 가용 현금 ($)">
            <NumInput name="us.cash" defaultValue={s.accounts.us.cash} />
          </Field>
          <Field label="원/달러 환율 (수동)" hint="합산 평가·통합 손익곡선에만 사용">
            <NumInput name="fxUsdKrw" defaultValue={s.fxUsdKrw} />
          </Field>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            위험 한도 <Assumption />
          </CardTitle>
          <CardDescription>
            책의 예시(거래당 1% 등)는 검증된 최적값이 아니라 교육용 가정입니다. 감당 능력과 변동성에 따라 줄일 수도 있어야 하는
            숫자입니다 (ch03, ch28).
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="거래당 위험 % (계좌 대비)" hint="손절가에 청산될 때 잃는 금액의 목표. 매수 금액이 아님.">
            <NumInput name="riskPerTradePct" defaultValue={s.riskPerTradePct} />
          </Field>
          <Field label="총 열린 위험 한도 %" hint="모든 보유 포지션의 (진입가−손절가)×수량 합계">
            <NumInput name="maxOpenRiskPct" defaultValue={s.maxOpenRiskPct} />
          </Field>
          <Field label="종목 비중 한도 %" hint="포지션 비중(투자금/계좌)은 계좌 위험과 다른 숫자">
            <NumInput name="maxPositionWeightPct" defaultValue={s.maxPositionWeightPct} />
          </Field>
          <Field label="최대 손절 거리 %" hint="이보다 먼 손절은 '위험 거리 과대 — 관망'으로 거절">
            <NumInput name="maxStopDistancePct" defaultValue={s.maxStopDistancePct} />
          </Field>
          <Field label="ATR 비교 배수" hint="진입가 − k×ATR을 비교용으로만 표시 (손절은 구조가 먼저)">
            <NumInput name="atrMultiple" defaultValue={s.atrMultiple} />
          </Field>
          <Field label="통계 최소 표본 수" hint="이보다 적으면 매매일지 통계에 표본 부족 경고">
            <NumInput name="minSampleSize" defaultValue={s.minSampleSize} />
          </Field>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            거래 비용 <Assumption />
          </CardTitle>
          <CardDescription>
            기본값은 예시일 뿐입니다. 본인 증권사 수수료와 현재 세율로 바꾸세요. 모든 값은 거래대금 대비 %, 편도 기준입니다.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-3">
          <Field label="🇰🇷 수수료 % (매수·매도 각각)">
            <NumInput name="kr.commissionPct" defaultValue={s.costs.kr.commissionPct} />
          </Field>
          <Field label="🇰🇷 매도 시 세금 % (증권거래세 등)" hint="세율은 연도·시장별로 다르니 확인 필요">
            <NumInput name="kr.sellTaxPct" defaultValue={s.costs.kr.sellTaxPct} />
          </Field>
          <Field label="🇰🇷 슬리피지 % (편도)">
            <NumInput name="kr.slippagePct" defaultValue={s.costs.kr.slippagePct} />
          </Field>
          <Field label="🇺🇸 수수료 % (편도)">
            <NumInput name="us.commissionPct" defaultValue={s.costs.us.commissionPct} />
          </Field>
          <Field label="🇺🇸 매도 시 비용 % (SEC fee 등)">
            <NumInput name="us.sellTaxPct" defaultValue={s.costs.us.sellTaxPct} />
          </Field>
          <Field label="🇺🇸 슬리피지 % (편도)">
            <NumInput name="us.slippagePct" defaultValue={s.costs.us.slippagePct} />
          </Field>
          <label className="flex items-center gap-2 text-sm sm:col-span-3">
            <input type="checkbox" name="fractionalUs" defaultChecked={s.fractionalUs} className="size-4 accent-primary" />
            미국 소수점 주식 수량 허용 (끄면 정수 주로 내림)
          </label>
        </CardContent>
      </Card>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? "저장 중…" : "설정 저장"}
        </Button>
        <ResultMessage state={state} okText="저장했습니다." />
      </div>
    </form>
  );
}
