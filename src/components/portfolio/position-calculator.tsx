"use client";

/**
 * Position size calculator (ch03 / ch16 / ch26).
 *
 * Usage (e.g. on the stock page):
 *   <PositionCalculator symbol="005930.KS" name="삼성전자" price={71200} currency="KRW"
 *     atr={1450} suggestedStops={[{ label: "직전 스윙 저점", price: 68500 }, { label: "SMA20", price: 69800 }]} />
 *
 * Settings: pass `settings` (from `getCalculatorSettings(symbol)` in
 * src/app/portfolio-actions.ts) when you already have them on the server. If the
 * prop is omitted, the component calls that server action itself on mount.
 * When it returns null (DB not configured, or login required and absent) the
 * calculator still works with manual inputs (계좌 금액, 위험 %) and the book's
 * example defaults labeled 가정값; only "계획으로 저장" needs access.
 *
 * Order of decisions: structural stop first, quantity second. ATR and the
 * ATR-multiple stop are shown for comparison only.
 */

import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import { AlertTriangle, Ban, Calculator, Save } from "lucide-react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Assumption } from "@/components/portfolio/assumption";
import { fmtMoney, fmtP, fmtPx, fmtQty } from "@/components/portfolio/fmt";
import { type CalculatorSettings, createPlanFromCalculator, getCalculatorSettings } from "@/app/portfolio-actions";
import { chaseCheck, gapScenarios, positionSize } from "@/lib/risk";
import { ACCOUNT_LABEL, DEFAULT_ACCOUNT, DEFAULT_SETTINGS, marketOf } from "@/lib/portfolio-types";
import { applyBudget } from "@/lib/risk-budget/bundle";
import { budgetQtyCap, budgetWarnings } from "@/lib/risk-budget/rules";
import { BudgetBox } from "@/components/portfolio/budget-box";

export type PositionCalculatorProps = {
  symbol: string;
  name?: string;
  /** Current / reference price; the default entry. */
  price: number;
  currency: string;
  /** Wilder ATR(14) in price units, for comparison and the noise warning. */
  atr?: number | null;
  /** Structural stop candidates (swing low, breakout level, SMA20/60…). */
  suggestedStops?: { label: string; price: number }[];
  /** Median daily trading value of the last 20 sessions (price × volume): order size vs liquidity (ch07, ch14). */
  tradingValue20?: number | null;
  /** Optional: settings already loaded on the server. Omit to fetch via server action. */
  settings?: CalculatorSettings | null;
  className?: string;
};

const parse = (s: string) => {
  const n = Number(s.replace(/,/g, ""));
  return s.trim() === "" || !Number.isFinite(n) ? null : n;
};

/** Order value above this share of the 20-day median trading value → market-impact warning (가정값, ch14). */
const IMPACT_WARN_PCT = 1;
/** "불리" slippage scenario = this multiple of the default slippage (가정값, ch28 비용 시나리오). */
const ADVERSE_SLIP_MULT = 3;

export function PositionCalculator({ symbol, name, price, currency, atr, suggestedStops = [], settings, className, tradingValue20 }: PositionCalculatorProps) {
  const [loaded, setLoaded] = useState<CalculatorSettings | null | undefined>(settings);
  useEffect(() => {
    if (settings !== undefined) return;
    let alive = true;
    getCalculatorSettings(symbol)
      .then((s) => alive && setLoaded(s))
      .catch(() => alive && setLoaded(null));
    return () => {
      alive = false;
    };
  }, [settings, symbol]);
  const s = settings !== undefined ? settings : loaded;

  // Show the form once settings resolved (or immediately when passed in).
  if (s === undefined) {
    return (
      <Card className={className}>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Calculator className="size-4" /> 포지션 계산기
          </CardTitle>
          <CardDescription>설정을 불러오는 중…</CardDescription>
        </CardHeader>
      </Card>
    );
  }
  return (
    <CalculatorBody
      key={s ? "with-settings" : "manual"}
      symbol={symbol}
      name={name}
      price={price}
      currency={currency}
      atr={atr ?? null}
      suggestedStops={suggestedStops}
      tradingValue20={tradingValue20 ?? null}
      settings={s}
      className={className}
    />
  );
}

function CalculatorBody({
  symbol,
  name,
  price,
  currency,
  atr,
  suggestedStops,
  settings,
  className,
  tradingValue20,
}: Omit<PositionCalculatorProps, "settings" | "atr"> & { atr: number | null; settings: CalculatorSettings | null; suggestedStops: { label: string; price: number }[] }) {
  const market = marketOf(symbol);
  const costs = settings?.costs ?? DEFAULT_SETTINGS.costs[market];
  const digits = currency === "KRW" ? 0 : 2;
  const round = (x: number) => (digits === 0 ? String(Math.round(x)) : x.toFixed(2));

  const account = settings?.account ?? DEFAULT_ACCOUNT;
  const baseRules = DEFAULT_SETTINGS.accounts[account].rules;
  // Risk budget (outside the book): 일반-시스템 starts from the per-trade risk × the budget multiple.
  const applied = applyBudget(settings?.budget, symbol, account, {
    riskPerTradePct: settings?.riskPerTradePct ?? baseRules.riskPerTradePct,
    maxOpenRiskPct: settings?.maxOpenRiskPct ?? baseRules.maxOpenRiskPct,
  });
  const [equity, setEquity] = useState(settings?.equity ? String(settings.equity) : "");
  const [riskPct, setRiskPct] = useState(
    String(applied?.mode === "enforce" ? applied.limits.riskPerTradePct : (settings?.riskPerTradePct ?? baseRules.riskPerTradePct)),
  );
  const [cash, setCash] = useState(settings?.cash ? String(settings.cash) : "");
  const [maxWeight, setMaxWeight] = useState(String(settings?.maxPositionWeightPct ?? DEFAULT_SETTINGS.accounts[DEFAULT_ACCOUNT].rules.maxPositionWeightPct));
  const [entry, setEntry] = useState(round(price));
  const [plannedEntry, setPlannedEntry] = useState("");
  const firstStop = suggestedStops.find((x) => x.price < price);
  const [stop, setStop] = useState(firstStop ? round(firstStop.price) : "");
  const [stopReason, setStopReason] = useState(firstStop?.label ?? "");
  const [target, setTarget] = useState("");
  const [includeCosts, setIncludeCosts] = useState(true);
  const [customSlip, setCustomSlip] = useState("");
  const [saving, startSaving] = useTransition();
  const [saved, setSaved] = useState<{ ok: boolean; msg: string; id?: string } | null>(null);

  const e = parse(entry) ?? 0;
  const st = parse(stop) ?? NaN;
  // Round-trip cost per share as a conservative buffer: buy (commission+slippage) + sell (commission+slippage+tax).
  const costPerShare = includeCosts ? (e * (2 * costs.commissionPct + 2 * costs.slippagePct + costs.sellTaxPct)) / 100 : 0;
  const base = {
    equity: parse(equity) ?? 0,
    riskPct: parse(riskPct) ?? 0,
    stop: st,
    cash: parse(cash),
    maxWeightPct: parse(maxWeight),
    maxStopDistancePct: settings?.maxStopDistancePct ?? DEFAULT_SETTINGS.accounts[DEFAULT_ACCOUNT].rules.maxStopDistancePct,
    costPerShare,
    fractional: settings?.fractional ?? false,
    atr,
    atrMultiple: settings?.atrMultiple ?? DEFAULT_SETTINGS.atrMultiple,
    target: parse(target),
  };
  const r = positionSize({ ...base, entry: e });
  // Slippage scenarios (ch28): the same stop with no, default and adverse slippage on both legs.
  const slipCost = (slip: number) => (e * (2 * costs.commissionPct + 2 * slip + costs.sellTaxPct)) / 100;
  const cs = parse(customSlip);
  const slipRows = [
    { label: "슬리피지 0", slip: 0 },
    { label: `기본 ${costs.slippagePct}%`, slip: costs.slippagePct },
    { label: `불리 ${+(costs.slippagePct * ADVERSE_SLIP_MULT).toFixed(3)}%`, slip: costs.slippagePct * ADVERSE_SLIP_MULT },
    ...(cs != null && cs >= 0 ? [{ label: `직접 ${cs}%`, slip: cs }] : []),
  ].map((x) => {
    const res = positionSize({ ...base, entry: e, costPerShare: slipCost(x.slip) });
    const g = base.target != null ? base.target - e - slipCost(x.slip) : null;
    const l = res.perShareRisk;
    return { ...x, qty: res.refusal ? 0 : res.qty, loss: res.plannedLoss, rr: g != null && l > 0 ? g / l : null };
  });
  // Break-even win rate p* = L / (G + L) = 1 / (1 + R) (ch28): what the plan needs before it pays.
  const breakEven = r.rr != null && r.rr > 0 ? 1 / (1 + r.rr) : null;
  const impactPct = tradingValue20 && r.positionValue > 0 ? (r.positionValue / tradingValue20) * 100 : null;
  const pe = parse(plannedEntry);
  const chase = pe && pe > 0 && e > pe ? chaseCheck({ ...base, costPerShare: 0 }, pe, e) : null;
  const gaps = r.qty > 0 ? gapScenarios(e, st, r.qty, atr) : [];
  const eq = parse(equity) ?? 0;
  const budgetWarn =
    applied && !r.refusal && r.qty > 0
      ? budgetWarnings({ equity: eq, plannedLoss: r.plannedLoss, positionValue: r.positionValue, usage: applied.usage, limits: applied.limits, levelLabel: applied.index.budget.label })
      : [];
  const qtyCap =
    applied && !r.refusal && r.perShareRisk > 0
      ? budgetQtyCap({ equity: eq, entry: e, perShareRisk: r.perShareRisk, usage: applied.usage, limits: applied.limits, fractional: base.fractional })
      : null;
  const money = (n: number | null | undefined) => fmtMoney(n, currency);

  function save() {
    setSaved(null);
    startSaving(async () => {
      const res = await createPlanFromCalculator({
        symbol,
        name,
        entry: e,
        stop: st,
        stopReason,
        target: parse(target),
        qty: r.qty,
        account: settings?.account,
      });
      setSaved(
        res.ok
          ? { ok: true, msg: "매매계획 초안으로 저장했습니다.", id: res.data.id }
          : { ok: false, msg: res.code === "unauthorized" ? "저장하려면 로그인하세요." : res.error },
      );
    });
  }

  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Calculator className="size-4" /> 포지션 계산기 <span className="text-xs font-normal text-muted-foreground">{name ?? symbol}</span>
        </CardTitle>
        <CardDescription>
          손절가를 차트 구조로 먼저 정하고, 수량은 그다음에 위험 예산으로 역산합니다. 계좌: {ACCOUNT_LABEL[account]}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {!settings && (
          <p className="rounded-md bg-muted px-2.5 py-1.5 text-xs text-muted-foreground">
            저장된 설정을 불러오지 못해 직접 입력 모드입니다. <Link href="/settings" className="underline">설정</Link>에서 계좌와 한도를 저장하면 자동으로 채워집니다.
          </p>
        )}

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Num label={`계좌 평가금액 (${currency})`} value={equity} onChange={setEquity} />
          <Num
            label={
              <>
                거래당 위험 % <Assumption />
                {applied?.mode === "enforce" && applied.limits.riskMult !== 1 && <span className="text-[10px]">(예산 {applied.limits.riskMult}배)</span>}
              </>
            }
            value={riskPct}
            onChange={setRiskPct}
          />
          <Num label="가용 현금" value={cash} onChange={setCash} placeholder="제한 없음" />
          <Num label={<>종목 비중 한도 % <Assumption /></>} value={maxWeight} onChange={setMaxWeight} />
        </div>

        <div className="space-y-2">
          <p className="text-xs font-medium">① 구조적 손절가</p>
          {suggestedStops.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {suggestedStops.map((c) => {
                const dist = e > 0 ? ((e - c.price) / e) * 100 : null;
                const active = parse(stop) === Number(round(c.price));
                return (
                  <button
                    key={c.label}
                    type="button"
                    onClick={() => {
                      setStop(round(c.price));
                      setStopReason(c.label);
                    }}
                    className={cn(
                      "rounded-md border px-2 py-1 text-xs tabular-nums transition-colors hover:bg-muted",
                      active && "border-primary bg-primary/5",
                      c.price >= e && "opacity-50",
                    )}
                  >
                    {c.label} {fmtPx(c.price, currency)} <span className="text-muted-foreground">({dist != null ? fmtP(-dist) : "—"})</span>
                  </button>
                );
              })}
            </div>
          )}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Num label="진입가 (실행)" value={entry} onChange={setEntry} />
            <Num label="손절가" value={stop} onChange={setStop} />
            <div className="col-span-2 space-y-1.5">
              <Label className="text-xs text-muted-foreground">손절 근거 (무효화 조건)</Label>
              <Input value={stopReason} onChange={(ev) => setStopReason(ev.target.value)} placeholder="예: 직전 스윙 저점 이탈" />
            </div>
            <Num label="첫 저항·목표가" value={target} onChange={setTarget} placeholder="선택" />
            <Num label="계획 진입가 (추격 비교)" value={plannedEntry} onChange={setPlannedEntry} placeholder="선택" />
            <label className="col-span-2 flex items-center gap-2 self-end pb-1.5 text-xs">
              <input type="checkbox" checked={includeCosts} onChange={(ev) => setIncludeCosts(ev.target.checked)} className="size-4 accent-primary" />
              왕복 비용 {fmtPx(costPerShare, currency)}/주를 주당 위험에 포함 <Assumption />
            </label>
          </div>
        </div>

        {r.refusal ? (
          <div className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
            <Ban className="mt-0.5 size-4 shrink-0" />
            <div>
              <p className="font-medium">매매하지 않음</p>
              <p>{r.refusal}</p>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-xs font-medium">② 수량 = 세 기준 중 최솟값</p>
            <div className="grid grid-cols-3 gap-2 text-center">
              <QtyBox label="위험 기준" qty={r.qtyByRisk} sub={`${money(r.riskBudget)} ÷ ${fmtPx(r.perShareRisk, currency)}`} active={r.binding === "risk"} />
              <QtyBox label="현금 기준" qty={r.qtyByCash} sub={r.qtyByCash == null ? "제한 없음" : "⌊현금 ÷ 진입가⌋"} active={r.binding === "cash"} />
              <QtyBox label="비중 한도" qty={r.qtyByWeight} sub={r.qtyByWeight == null ? "제한 없음" : `계좌 × ${maxWeight}%`} active={r.binding === "weight"} />
            </div>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm sm:grid-cols-3">
              <Stat k="최종 수량" v={<b className="text-base">{fmtQty(r.qty)}주</b>} />
              <Stat k="매수 금액" v={money(r.positionValue)} />
              <Stat k="포지션 비중" v={fmtP(r.weightPct)} />
              <Stat k="계획 손실 (1R)" v={money(r.plannedLoss)} />
              <Stat k="계좌 위험" v={fmtP(r.accountRiskPct, 2)} />
              <Stat k="손절 거리" v={fmtP(r.stopDistancePct)} />
              <Stat k="손익비 (가격)" v={r.rr != null ? `${r.rr.toFixed(2)} : 1` : "목표 미입력"} />
              <Stat
                k={<>손익분기 승률 p* <span className="text-[10px]">L÷(G+L)</span></>}
                v={breakEven != null ? fmtP(breakEven * 100, 0) : "목표 미입력"}
              />
              <Stat
                k={<>주문금액 ÷ 20일 거래대금 <Assumption /></>}
                v={impactPct != null ? <span className={impactPct >= IMPACT_WARN_PCT ? "text-down" : undefined}>{fmtP(impactPct, 2)}</span> : "—"}
              />
              <Stat k="손절 거리 / ATR(14)" v={r.stopInAtr != null ? `${r.stopInAtr.toFixed(2)} ATR` : "—"} />
              <Stat
                k={<>진입가 − {base.atrMultiple}×ATR <span className="text-[10px]">(비교용)</span></>}
                v={r.atrStop != null ? fmtPx(r.atrStop, currency) : "—"}
              />
            </dl>
            {impactPct != null && impactPct >= IMPACT_WARN_PCT && (
              <p className="flex gap-1.5 text-xs text-amber-700 dark:text-amber-400">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" /> 주문금액이 하루 거래대금(20일 중앙값)의 {fmtP(impactPct, 1)}입니다 (참고 기준{" "}
                {IMPACT_WARN_PCT}%, 가정값). 내 주문이 가격을 움직이거나 손절 때 원하는 가격에 못 나올 수 있습니다 — 수량을 줄이거나 나눠서 체결하세요.
              </p>
            )}
            <div className="rounded-md border p-2.5 text-xs">
              <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                <p className="font-medium">
                  슬리피지 시나리오 (매수·매도 양쪽, 수수료·세금 포함) <Assumption />
                </p>
                <label className="flex items-center gap-1 text-muted-foreground">
                  직접 입력 %
                  <Input inputMode="decimal" value={customSlip} onChange={(ev) => setCustomSlip(ev.target.value)} className="h-7 w-16 tabular-nums" placeholder="—" />
                </label>
              </div>
              <table className="w-full tabular-nums">
                <thead className="text-muted-foreground">
                  <tr>
                    <th className="text-left font-normal">시나리오</th>
                    <th className="text-right font-normal">수량</th>
                    <th className="text-right font-normal">계획 손실</th>
                    <th className="text-right font-normal">손익비</th>
                  </tr>
                </thead>
                <tbody>
                  {slipRows.map((x) => (
                    <tr key={x.label}>
                      <td>{x.label}</td>
                      <td className="text-right">{fmtQty(x.qty)}주</td>
                      <td className="text-right">{money(x.loss)}</td>
                      <td className="text-right">{x.rr != null ? `${x.rr.toFixed(2)} : 1` : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-1 text-muted-foreground">비용이 커질수록 같은 위험 예산에서 수량이 줄고 손익비가 나빠집니다. 유동성이 낮을수록 불리 시나리오를 기준으로 보세요.</p>
            </div>
            {gaps.length > 0 && (
              <div className="rounded-md bg-muted/60 p-2.5 text-xs">
                <p className="mb-1 font-medium">갭 시나리오 — 손절가보다 불리하게 체결되면</p>
                <ul className="space-y-0.5 tabular-nums">
                  {gaps.map((g) => (
                    <li key={g.label}>
                      {g.label} ({fmtPx(g.exit, currency)}) 청산 시 손실 <span className="text-down">{money(g.loss)}</span> (계획 {money(r.plannedLoss)})
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        <BudgetBox
          applied={applied}
          bundle={settings?.budget}
          account={account}
          currency={currency}
          equity={eq}
          warnings={budgetWarn}
          qtyCap={qtyCap}
        />

        {chase && (
          <div className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 text-sm">
            <p className="flex items-center gap-1.5 font-medium">
              <AlertTriangle className="size-4 text-amber-600" /> 추격 경고 — 진입가가 계획보다 높아졌습니다
            </p>
            <p className="mt-1 tabular-nums">
              손익비 {chase.planned.rr?.toFixed(2) ?? "—"} → <b>{chase.current.rr?.toFixed(2) ?? "—"}</b> : 1, 수량 {fmtQty(chase.planned.qty)} →{" "}
              <b>{fmtQty(chase.current.qty)}</b>주 (같은 손절·목표). 목표가를 올려 손익비를 억지로 맞추지 마세요.
            </p>
          </div>
        )}

        {r.warnings.length > 0 && (
          <ul className="space-y-1 text-sm text-amber-700 dark:text-amber-400">
            {r.warnings.map((w) => (
              <li key={w} className="flex gap-1.5">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {w}
              </li>
            ))}
          </ul>
        )}

        <ul className="space-y-0.5 text-[11px] text-muted-foreground">
          <li>· 계획 손실은 손실 상한이 아닙니다 (갭·하한가·거래정지·미체결).</li>
          <li>· 손익비는 확률·기대수익이 아닙니다. 상위 단계(시장·업종·종목)가 부정적이면 수량 계산과 무관하게 매수하지 않습니다.</li>
          <li>· ATR은 비교용입니다. 손절을 넓히면 수량을 반드시 다시 계산하세요.</li>
        </ul>

        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" variant="outline" size="sm" onClick={save} disabled={saving || !!r.refusal || r.qty <= 0}>
            <Save /> {saving ? "저장 중…" : "매매계획으로 저장"}
          </Button>
          {saved && (
            <span className={cn("text-xs", saved.ok ? "text-emerald-600" : "text-destructive")}>
              {saved.msg}{" "}
              {saved.ok && (
                <Link className="underline" href="/plans">
                  매매계획 열기
                </Link>
              )}
            </span>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function Num({ label, value, onChange, placeholder }: { label: React.ReactNode; value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <div className="space-y-1.5">
      <Label className="text-xs text-muted-foreground">{label}</Label>
      <Input inputMode="decimal" value={value} placeholder={placeholder} onChange={(ev) => onChange(ev.target.value)} className="tabular-nums" />
    </div>
  );
}

function QtyBox({ label, qty, sub, active }: { label: string; qty: number | null; sub: string; active: boolean }) {
  return (
    <div className={cn("rounded-lg border p-2", active && "border-primary bg-primary/5")}>
      <p className="text-[11px] text-muted-foreground">{label}</p>
      <p className={cn("text-lg num", active ? "font-bold" : "font-medium")}>{qty == null ? "—" : fmtQty(qty)}</p>
      <p className="truncate text-[10px] text-muted-foreground tabular-nums">{sub}</p>
    </div>
  );
}

function Stat({ k, v }: { k: React.ReactNode; v: React.ReactNode }) {
  return (
    <div className="flex flex-col">
      <dt className="text-[11px] text-muted-foreground">{k}</dt>
      <dd className="tabular-nums">{v}</dd>
    </div>
  );
}
